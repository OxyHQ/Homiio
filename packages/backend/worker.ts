/**
 * Listing-ingestion worker entrypoint.
 *
 * A separate process from the API (the API NEVER scrapes). It owns the provider
 * plugins from `@homiio/listing-providers`, pulls jobs off the BullMQ queues on
 * the existing `REDIS_URL`, and drives the fetch → normalize → ingest pipeline
 * through the backend {@link IngestionService}. Runs in the same repo/image as
 * the API with a different command (`bun run worker`).
 *
 * Redis is env-gated: with `REDIS_URL` set it runs on BullMQ; without it, it
 * falls back to an inline in-process pass (useful for local dev / a Redis-less
 * environment) so the pipeline is still exercisable.
 */

import 'dotenv/config';
import { startDeployedActivity } from './utils/ecosystemActivity';
import { workloadCredentials } from './services/oxy';

import { Queue, Worker, UnrecoverableError, type Job, type Queue as BullQueue } from 'bullmq';
import {
  createDefaultRegistry,
  createListingFetchRuntimeFromEnv,
  marketProxyCountry,
  proxyPerMarketGeoFromEnv,
  withProxyCountry,
  BluegroundPartnerListingError,
  ListingValidationError,
  NonHousingListingError,
  checkResidentialProxy,
  describeProxyFailure,
  httpUseProxyFromEnv,
  fotocasaCitiesFromEnv,
  habitacliaCitiesFromEnv,
  proxyCheckIntervalMinutesFromEnv,
  residentialProxyFromEnv,
  idealistaCitiesFromEnv,
  pisosCitiesFromEnv,
  type ExternalListingRef,
  type FetchRuntime,
  type ProxyCheckFailure,
  type ListingFetchRuntimeHandle,
  type ProviderRegistry,
} from '@homiio/listing-providers';
import type { ListingMarket, ProviderId } from '@homiio/shared-types';
import config from './config';
import { connectPostgres, closePostgres } from './db/postgres';
import { Logger } from './utils/logger';
import { expireExternalProperty } from './db/properties/propertyWrites';
import { IngestionService, IngestionValidationError } from './services/ingestion/IngestionService';
import { ProviderBackoff } from './services/ingestion/providerBackoff';
import { discoverScopeLimit } from './services/ingestion/discoverScope';
import {
  countsAsLiveIngest,
  ingestMarketToken,
  LISTING_INGEST_OK_MARKER,
  LISTING_PROXY_UNUSABLE_MARKER,
} from './services/ingestion/ingestHealthMarkers';
import {
  listingQueueOptions,
  QUEUE_NAMES,
  discoverJobId,
  discoverPriorityFor,
  fetchJobId,
  fetchPriorityFor,
  parseRedisConnection,
  type DiscoverJobData,
  type FetchJobData,
} from './services/ingestion/queues';
import {
  backOffWorkerOnRedisErrors,
  summariseQueueErrors,
} from './services/ingestion/redisErrorBackoff';

const logger = new Logger('ListingWorker');

/**
 * Fetch-worker concurrency. The HTTP tier fetches through the residential proxy
 * WITHOUT a sticky session (fetchHttp passes no sessionId), so Evomi rotates the
 * exit IP per request — a higher fan-out no longer trips a single IP's rate
 * limit. Tune via LISTING_FETCH_CONCURRENCY.
 */
const FETCH_CONCURRENCY = parseInt(process.env.LISTING_FETCH_CONCURRENCY || '12', 10);

/**
 * Discover-worker concurrency. With ~15 providers and per-city scopes for the
 * browser-heavy ES portals, a single concurrent discover let a handful of
 * per-city scopes (pisos/fotocasa/habitaclia) monopolise the queue for hours
 * while market-wide providers (DE/ML/otodom/…) never got a turn. Run a few in
 * parallel; the Playwright pool still caps its own concurrency, so browser
 * scopes serialise there while HTTP-first scopes proceed.
 */
/**
 * Discover-worker concurrency (`LISTING_DISCOVER_CONCURRENCY`).
 *
 * RAISED FROM 3 TO 6. The old value dates from when every Spanish portal walked
 * its pages through a warmed Playwright session and the browser pool was the
 * real constraint. Habitaclia and Fotocasa now read their whole result set from
 * JSON embedded in the search page over plain HTTP, so most scopes no longer
 * touch a browser at all and three slots simply leave the queue idle.
 *
 * It matters because rotation is the scarce resource: 224 scopes on a 6-hour
 * schedule cannot complete a pass if each slot is held for tens of minutes, and
 * the scopes at the back never run. The browser pool still caps its own
 * concurrency, so browser-bound scopes serialise there regardless of this.
 */
const DISCOVER_CONCURRENCY = parseInt(process.env.LISTING_DISCOVER_CONCURRENCY || '6', 10);

/** Discover jobs may hold a browser session across many cities — match worker lockDuration. */
const DISCOVER_LOCK_MS = 600_000;

const registry: ProviderRegistry = createDefaultRegistry();

/**
 * Rests providers that keep coming back empty, so an always-blocked portal does
 * not spend residential bandwidth every cycle forever. Replaces the 44
 * per-provider enable flags with something that corrects itself.
 */
const providerBackoff = new ProviderBackoff();
const ingestionService = new IngestionService();

/**
 * Shared fetch runtime (HTTP + optional browser/managed escalation tiers),
 * assembled from env in {@link main} before any job runs. The browser tier is
 * gated on `LISTING_BROWSER_ENABLED` + an installed Playwright; the managed tier
 * on `LISTING_MANAGED_FETCH_URL`. Absent tiers are skipped by the shared ladder.
 */
let runtimeHandle: ListingFetchRuntimeHandle;
let runtime: FetchRuntime;

/**
 * Per-market residential-proxy geo (`LISTING_PROXY_PER_MARKET_GEO`), read once in
 * {@link main}. When on, each job's fetch/discover traffic exits from its own
 * market's country; when off (default), all traffic uses the global
 * `LISTING_PROXY_GEO` exactly as before.
 */
let proxyPerMarketGeo = false;

/**
 * Scope the shared runtime to a market's residential-proxy exit country. A no-op
 * (returns the shared runtime) when the flag is off or the market has no clean
 * country mapping — the proxy then falls back to the global geo.
 */
function runtimeForMarket(market: ListingMarket | undefined): FetchRuntime {
  if (!proxyPerMarketGeo) return runtime;
  return withProxyCountry(runtime, marketProxyCountry(market));
}

/** Soft-remove a previously ingested external listing that must no longer publish. */
async function expireExternalListing(
  source: string,
  sourceId: string,
  reason: string,
): Promise<void> {
  const expired = await expireExternalProperty(source, sourceId);
  if (expired) {
    logger.info('Expired external listing after skip', { source, sourceId, reason });
  }
}

/**
 * Record that the LIVE pipeline produced a home, for the CloudWatch metric
 * filter behind the `homiio-no-listings-ingested` alarm.
 *
 * Seeded providers are skipped on purpose — see {@link LISTING_INGEST_OK_MARKER}.
 * The message must stay on ONE line: the log group is shared, every line is its
 * own CloudWatch event, and a filter can only match within a single event.
 */
function emitIngestHeartbeat(provider: string, market: ListingMarket | undefined): void {
  if (!countsAsLiveIngest(provider)) return;
  logger.info(`${LISTING_INGEST_OK_MARKER} ${ingestMarketToken(market)} provider=${provider}`);
}

/**
 * Whether any live fetch tier actually routes listing traffic through the proxy.
 *
 * **A CONFIGURED PROXY URL IS NOT THE SAME AS A PROXY IN USE**, and conflating
 * the two would page a responder about a credential nothing depends on. The
 * HTTP tier uses it only under `LISTING_HTTP_USE_PROXY`; the browser tier only
 * when it is enabled AND Playwright actually loaded — which is why this asks
 * the CONSTRUCTED runtime rather than re-reading the env var that requests it.
 * `LISTING_MEDIA_PROXY_FALLBACK` keeps the URL around for an optional media
 * path that is not on the ingest critical path at all.
 *
 * Production has both tiers on, so this changes nothing there. It matters for
 * every environment that does not, and for the general rule that an alert
 * nobody can act on is how a channel stops being read.
 */
function listingTrafficUsesProxy(): boolean {
  return httpUseProxyFromEnv() || Boolean(runtime?.fetchViaBrowser);
}

/**
 * Ask the residential proxy whether it will carry traffic, and say so loudly
 * when it will not.
 *
 * Deliberately does NOT exit the process. A hard exit on a failed check turns a
 * transient network blip at boot into a self-inflicted crashloop, and it would
 * also stop the worker from recovering by itself the moment the balance is
 * topped up — which is exactly how this incident ended, with no redeploy needed
 * beyond forcing the queues to re-run. Being loud is the alarm's job; the
 * marker below is what makes it loud.
 *
 * `network` failures are logged as warnings and never alarm: the proxy being
 * briefly unreachable is ordinary, and paging on it would train everyone to
 * ignore the channel that has to work on the day the balance runs out.
 */
async function checkProxyAndReport(): Promise<void> {
  const proxy = residentialProxyFromEnv();
  if (!proxy) return;
  if (!listingTrafficUsesProxy()) return;

  const result = await checkResidentialProxy(proxy);
  if (result.ok) {
    logger.info('Residential proxy check passed');
    return;
  }

  if (result.reason === 'network') {
    logger.warn('Residential proxy check failed (transient)', {
      reason: result.reason,
      detail: result.detail,
    });
    return;
  }

  logger.error(
    `${LISTING_PROXY_UNUSABLE_MARKER} reason=${result.reason} status=${result.proxyStatus ?? 'none'}`,
    {
      reason: result.reason,
      proxyStatus: result.proxyStatus,
      detail: result.detail,
      remedy: remedyFor(result),
    },
  );
}

/**
 * What the responder should actually do, per failure kind.
 *
 * Each branch names ONE action. An alert that prescribes the wrong one is worse
 * than an alert that prescribes none: `refused` covers every status that is
 * neither 402 nor 407, and telling someone to rotate a perfectly good credential
 * because the provider returned 403 costs a rotation and buys nothing.
 */
function remedyFor(result: { reason: ProxyCheckFailure; proxyStatus?: number }): string {
  switch (result.reason) {
    case 'billing':
      return 'The residential proxy account is out of balance. Top it up; the worker recovers on its own.';
    case 'auth':
      return 'The residential proxy rejected our credentials. Rotate /oxy/homiio/LISTING_RESIDENTIAL_PROXY_URL.';
    default:
      return `The residential proxy refused the tunnel with status ${result.proxyStatus ?? 'unknown'}. Check the proxy account and the provider's status page before rotating anything.`;
  }
}

/**
 * Run {@link checkProxyAndReport} now and on a timer, returning a stopper.
 *
 * The timer is `unref`ed so it never holds the process open during shutdown.
 */
function startProxyChecks(): () => void {
  void checkProxyAndReport();

  const minutes = proxyCheckIntervalMinutesFromEnv();
  if (minutes <= 0) return () => {};

  const timer = setInterval(() => void checkProxyAndReport(), minutes * 60_000);
  timer.unref();
  return () => clearInterval(timer);
}

/** Fetch + normalize a single listing ref and ingest the result. */
async function processFetchRef(ref: ExternalListingRef, jobMarket?: ListingMarket): Promise<void> {
  if (!registry.has(ref.provider)) {
    // A queued job for a provider that is no longer registered (disabled via env,
    // renamed, or removed) can never succeed. Fail it permanently instead of
    // burning all 3 attempts + exponential backoff — that churn produced
    // thousands of pointless "No provider registered" retries in prod.
    throw new UnrecoverableError(`No provider registered for id "${ref.provider}"`);
  }
  const provider = registry.get(ref.provider);
  // Prefer the market the ref was discovered under; else a single-market
  // provider implies its one market (multi-market → undefined → global geo).
  const market = jobMarket ?? (provider.markets.length === 1 ? provider.markets[0] : undefined);
  try {
    const raw = await provider.fetch(ref, { runtime: runtimeForMarket(market) });
    const listing = provider.normalize(raw);
    await ingestionService.ingest(listing);
    emitIngestHeartbeat(ref.provider, market);
  } catch (error) {
    if (error instanceof BluegroundPartnerListingError) {
      logger.info('Skipped Blueground partner listing', {
        sourceId: error.sourceId,
        reason: error.reason,
      });
      await expireExternalListing(ref.provider, ref.sourceId, error.reason);
      return;
    }
    if (error instanceof NonHousingListingError) {
      logger.info('Skipped non-housing listing', {
        provider: error.provider,
        sourceId: error.sourceId,
        reason: error.reason,
      });
      return;
    }
    if (error instanceof ListingValidationError) {
      logger.info('Skipped listing (validation)', {
        source: error.source,
        sourceId: error.sourceId,
        reason: error.reason,
      });
      await expireExternalListing(error.source, error.sourceId, error.reason);
      return;
    }
    if (error instanceof IngestionValidationError) {
      logger.info('Skipped listing (ingest validation)', {
        provider: ref.provider,
        sourceId: ref.sourceId,
        reason: error.message,
      });
      return;
    }
    throw error;
  }
}

/** Enumerate a discover job's refs (BullMQ path enqueues; inline path ingests). */
/**
 * Enumerate a scope's refs, under a WALL-CLOCK BUDGET.
 *
 * **ONE SLOW CITY USED TO COST EVERY OTHER SCOPE ITS TURN.** Discovery runs 224
 * scopes on a 6-hour schedule at three at a time, and a deep city walk — up to
 * `LISTING_ES_MAX_PAGES` pages of 1-2 MB each — can hold a slot for the better
 * part of an hour. Measured on 2026-09-21: 17 discover jobs started in 14
 * hours, 5 on the live task with only 2 finishing. A full rotation at that pace
 * takes days, so the scopes at the back of the list never ran at all:
 * rightmove, onthemarket and blueground were enabled, registered, healthy, and
 * had produced ZERO listings in twelve hours. Not failing — never reached.
 *
 * The budget makes rotation a property of the system rather than a hope. A
 * scope yields whatever it found when its time is up and frees the slot; the
 * pages it did not reach are picked up on a later cycle, because discovery is
 * resumable by nature — it re-walks from page 1 and the fetch queue dedupes by
 * `(provider, sourceId)`.
 *
 * Partial results are KEPT, never discarded. A timed-out scope that found 300
 * homes contributed 300 homes; throwing them away to signal "incomplete" would
 * trade real inventory for tidiness.
 */
async function collectDiscoverRefs(data: DiscoverJobData): Promise<{
  refs: ExternalListingRef[];
  timedOut: boolean;
}> {
  if (!registry.has(data.provider)) {
    throw new UnrecoverableError(`No provider registered for id "${data.provider}"`);
  }
  const provider = registry.get(data.provider);
  const refs: ExternalListingRef[] = [];

  const budgetMs = discoverJobBudgetMs();
  const controller = new AbortController();
  const deadline = budgetMs > 0 ? setTimeout(() => controller.abort(), budgetMs) : undefined;
  deadline?.unref();

  try {
    for await (const ref of provider.discover({
      provider: data.provider,
      market: data.market,
      city: data.city,
      bbox: data.bbox,
      limit: data.limit,
      runtime: runtimeForMarket(data.market),
      signal: controller.signal,
    })) {
      refs.push(ref);
      // Providers thread the signal into their own fetches, but a provider that
      // ignores it must not be able to run forever either — so the loop checks
      // between refs as well.
      if (controller.signal.aborted) break;
    }
  } catch (error) {
    // An abort surfaces as a fetch rejection inside the provider. That is the
    // budget working, not a failure, and the refs gathered so far still count.
    if (!controller.signal.aborted) throw error;
  } finally {
    if (deadline) clearTimeout(deadline);
  }

  return { refs, timedOut: controller.signal.aborted };
}

/**
 * How long one discover scope may run (`LISTING_DISCOVER_JOB_BUDGET_MS`,
 * default 5 minutes, `0` disables).
 *
 * Five minutes is well under the 10-minute BullMQ lock, so a budgeted job
 * always finishes before its lock could expire and be re-delivered to another
 * worker — which would duplicate the whole walk.
 */
function discoverJobBudgetMs(): number {
  const raw = process.env.LISTING_DISCOVER_JOB_BUDGET_MS?.trim();
  if (!raw) return 300_000;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 0) return 300_000;
  return Math.min(parsed, DISCOVER_LOCK_MS - 60_000);
}

/** Providers whose discover pass warms a browser session per city — one job per city. */
function discoverCitiesForProvider(providerId: string): string[] | undefined {
  if (providerId === 'fotocasa') return fotocasaCitiesFromEnv();
  if (providerId === 'habitaclia') return habitacliaCitiesFromEnv();
  if (providerId === 'idealista') return idealistaCitiesFromEnv();
  if (providerId === 'pisos') return pisosCitiesFromEnv();
  return undefined;
}

/**
 * A discover scope plus its round-robin `rank` — the scope's per-provider index
 * (city index for browser-heavy ES portals, else 0). {@link discoverPriorityFor}
 * turns rank into a priority so every provider's city-0 runs before any
 * provider's city-1.
 */
interface BootDiscoverScope {
  data: DiscoverJobData;
  rank: number;
}

/** The discover scopes to enqueue on boot: one per (provider, market), or per-city for browser-heavy portals. */
function bootDiscoverJobs(): BootDiscoverScope[] {
  // One scope list per provider (per-city for browser-heavy portals, else market-wide).
  const perProvider = registry.all().map((provider) =>
    provider.markets.flatMap((market) => {
      const perCity = discoverCitiesForProvider(provider.id);
      if (perCity) {
        return perCity.map((city) => ({ provider: provider.id, market, city }));
      }
      return [{ provider: provider.id, market }];
    }),
  );
  // Round-robin interleave: scope[0] of every provider, then scope[1], … A single
  // high-scope portal (fotocasa/habitaclia = ~68 cities each) can no longer
  // monopolise the queue head — every provider gets a discover turn in the first
  // round, and consecutive jobs hit different portals (gentler on each rate limit).
  // `i` is each scope's per-provider rank, which discoverPriorityFor uses so the
  // FIFO interleave is also enforced by BullMQ priority (survives jobId dedup and
  // recurring re-enqueue, which a plain FIFO order does not).
  const interleaved: BootDiscoverScope[] = [];
  const limit = discoverScopeLimit();
  const maxLen = perProvider.reduce((max, list) => Math.max(max, list.length), 0);
  for (let i = 0; i < maxLen; i += 1) {
    for (const list of perProvider) {
      const scope = list[i];
      if (scope) interleaved.push({ data: { ...scope, limit }, rank: i });
    }
  }
  return interleaved;
}

/** Run the whole pipeline inline (no Redis): discover → fetch → ingest. */
async function runInlinePass(): Promise<void> {
  logger.info('Running inline discovery pass (no REDIS_URL configured)');
  for (const { data } of bootDiscoverJobs()) {
    const { refs } = await collectDiscoverRefs(data);
    for (const ref of refs) {
      try {
        await processFetchRef(ref, data.market);
      } catch (error) {
        logger.error('Inline ingest failed for ref', {
          ref,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }
}

/** Log queue depth so deploys show whether discover/fetch are backed up. */
async function logQueueCounts(
  discoverQueue: BullQueue<DiscoverJobData>,
  fetchQueue: BullQueue<FetchJobData>,
): Promise<void> {
  const [discoverCounts, fetchCounts] = await Promise.all([
    discoverQueue.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed'),
    fetchQueue.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed'),
  ]);
  logger.info('Listing queue counts', {
    discover: discoverCounts,
    fetch: fetchCounts,
  });
}

/**
 * A redeployed ECS task can leave a discover job "active" in Valkey when the
 * prior worker died mid-pass. Those ghost locks consume discover slots until
 * stall recovery — clear them on boot.
 */
async function removeDiscoverJobOrForceFail(
  job: Job<DiscoverJobData>,
  reason: string,
): Promise<boolean> {
  try {
    await job.remove();
    logger.warn('Removed discover job', {
      jobId: job.id,
      provider: job.data.provider,
      city: job.data.city,
      reason,
    });
    return true;
  } catch (removeError) {
    try {
      await job.moveToFailed(new Error(reason), '0', true);
      logger.warn('Force-failed locked discover job', {
        jobId: job.id,
        provider: job.data.provider,
        city: job.data.city,
        reason,
      });
      return true;
    } catch (failError) {
      logger.warn('Could not remove or fail discover job', {
        jobId: job.id,
        provider: job.data.provider,
        city: job.data.city,
        removeError: removeError instanceof Error ? removeError.message : String(removeError),
        failError: failError instanceof Error ? failError.message : String(failError),
      });
      return false;
    }
  }
}

/** Drop pre per-city discover scopes that can block the queue for hours. */
async function purgeLegacyMarketWideDiscoverJobs(
  discoverQueue: BullQueue<DiscoverJobData>,
  provider: ProviderId,
): Promise<void> {
  const legacyScope: DiscoverJobData = { provider, market: 'ES' };
  const legacyId = discoverJobId(legacyScope);
  const legacyRepeatKey = `repeat-${legacyId}`;

  try {
    const removed = await discoverQueue.removeRepeatableByKey(legacyRepeatKey);
    if (removed) {
      logger.warn('Removed legacy repeat scheduler', { provider, legacyRepeatKey });
    }
  } catch (error) {
    logger.warn('Could not remove legacy repeat scheduler', {
      provider,
      legacyRepeatKey,
      error: error instanceof Error ? error.message : String(error),
    });
  }

  const legacyJob = await discoverQueue.getJob(legacyId);
  if (legacyJob) {
    await removeDiscoverJobOrForceFail(legacyJob, `legacy market-wide ${provider} discover`);
  }

  const activeJobs = await discoverQueue.getJobs(['active'], 0, 50);
  for (const job of activeJobs) {
    if (job.data.provider !== provider || job.data.city) continue;
    await removeDiscoverJobOrForceFail(job, `superseded active ${provider} discover scope`);
  }

  const candidates = await discoverQueue.getJobs(['waiting', 'delayed'], 0, 200);
  for (const job of candidates) {
    if (job.data.provider !== provider || job.data.city) continue;
    await removeDiscoverJobOrForceFail(job, `superseded ${provider} discover scope`);
  }
}

/** Drop pre per-city discover scopes that can block the queue for hours. */
async function purgeLegacyPerCityDiscoverJobs(
  discoverQueue: BullQueue<DiscoverJobData>,
): Promise<void> {
  await purgeLegacyMarketWideDiscoverJobs(discoverQueue, 'fotocasa');
  for (const provider of [
    'habitaclia',
    'idealista',
    'pisos',
  ] as const satisfies readonly ProviderId[]) {
    await purgeLegacyMarketWideDiscoverJobs(discoverQueue, provider);
  }
}

async function releaseStaleActiveDiscoverJobs(
  discoverQueue: BullQueue<DiscoverJobData>,
): Promise<number> {
  const activeJobs = await discoverQueue.getJobs(['active'], 0, 50);
  const staleBefore = Date.now() - DISCOVER_LOCK_MS;
  let released = 0;
  for (const job of activeJobs) {
    const processedOn = job.processedOn ?? 0;
    if (processedOn > staleBefore) continue;
    const removed = await removeDiscoverJobOrForceFail(job, 'stale active discover after redeploy');
    if (removed) released += 1;
  }
  if (released > 0) {
    logger.warn('Released stale active discover jobs after redeploy', { released });
  }
  return released;
}

/** Wire the BullMQ queues + workers and return a graceful-shutdown closer. */
async function startBullMq(): Promise<() => Promise<void>> {
  const connection = parseRedisConnection(config.redis.url);
  const prefix = config.listingWorker.queuePrefix;

  // `defaultJobOptions` is what stops the queues growing forever — see
  // LISTING_JOB_RETENTION. Without it BullMQ keeps every finished job.
  const queueOptions = listingQueueOptions(connection, prefix);
  const fetchQueue = new Queue<FetchJobData>(QUEUE_NAMES.fetch, queueOptions);
  const discoverQueue = new Queue<DiscoverJobData>(QUEUE_NAMES.discover, queueOptions);

  // Purge ghost/scoped jobs before the discover worker can claim them.
  await purgeLegacyPerCityDiscoverJobs(discoverQueue);
  await releaseStaleActiveDiscoverJobs(discoverQueue);

  const discoverWorker = new Worker<DiscoverJobData>(
    QUEUE_NAMES.discover,
    async (job: Job<DiscoverJobData>) => {
      // A provider that has proved it cannot work right now is rested rather
      // than asked again — every attempt spends metered residential bandwidth,
      // and several portals are hard-blocked today. Skipping is LOGGED, because
      // a provider that quietly stopped being tried is the defect this whole
      // week has been about. See services/ingestion/providerBackoff.
      const restingUntil = providerBackoff.restingUntil(job.data.provider);
      if (restingUntil !== undefined) {
        logger.info('Discover job skipped; provider is resting', {
          provider: job.data.provider,
          market: job.data.market,
          city: job.data.city,
          retryAfter: new Date(restingUntil).toISOString(),
        });
        return;
      }

      logger.info('Discover job started', {
        provider: job.data.provider,
        market: job.data.market,
        city: job.data.city,
      });
      const { refs, timedOut } = await collectDiscoverRefs(job.data);

      if (refs.length === 0 && !timedOut) {
        // Empty counts the same as failed: a hard-blocked portal usually answers
        // 200 with a challenge page, so from the outside the two are one thing.
        //
        // A TIMED-OUT SCOPE IS NOT A FAILING PROVIDER, which is why `timedOut`
        // is excluded. The budget stops a scope that is merely deep, and a deep
        // city that ran out of clock says nothing about whether the portal will
        // answer. Resting a provider for being slow would take working
        // inventory offline for an hour at a time.
        const restsUntil = providerBackoff.recordFailure(job.data.provider);
        if (restsUntil !== undefined) {
          logger.warn('Provider rested after repeated empty discovery', {
            provider: job.data.provider,
            market: job.data.market,
            retryAfter: new Date(restsUntil).toISOString(),
          });
        }
      } else if (refs.length > 0) {
        providerBackoff.recordSuccess(job.data.provider);
      }
      // `rank` is the ref's 0-based position in THIS discover batch. It restarts
      // at 0 every pass, so every provider's rank-0 job shares the lowest
      // priority in its tier and BullMQ interleaves providers round-robin rather
      // than draining one provider's whole backlog first. See fetchPriorityFor.
      for (const [rank, ref] of refs.entries()) {
        const jobId = fetchJobId(ref);
        const existingFetch = await fetchQueue.getJob(jobId);
        if (existingFetch) {
          const state = await existingFetch.getState();
          if (state === 'completed' || state === 'failed') {
            await existingFetch.remove();
          }
        }
        await fetchQueue.add(
          QUEUE_NAMES.fetch,
          { ref, market: job.data.market },
          {
            jobId,
            priority: fetchPriorityFor(ref.provider, rank),
            attempts: 3,
            backoff: { type: 'exponential', delay: 60_000 },
          },
        );
      }
      logger.info('Discover job enqueued fetch jobs', {
        provider: job.data.provider,
        market: job.data.market,
        city: job.data.city,
        count: refs.length,
        // Reported so a scope that is permanently too big to finish is VISIBLE
        // rather than merely slow. A market whose every scope times out is
        // under-collected, and nothing else in the pipeline would say so.
        timedOut: timedOut || undefined,
      });
    },
    { connection, prefix, concurrency: DISCOVER_CONCURRENCY, lockDuration: DISCOVER_LOCK_MS },
  );

  const fetchWorker = new Worker<FetchJobData>(
    QUEUE_NAMES.fetch,
    async (job: Job<FetchJobData>) => {
      await processFetchRef(job.data.ref, job.data.market);
    },
    { connection, prefix, concurrency: FETCH_CONCURRENCY },
  );

  // A Redis that refuses commands (a full `noeviction` node) must not turn
  // BullMQ's fetch loop into a tight retry printing a stack per attempt —
  // see services/ingestion/redisErrorBackoff.
  const stopBackoffs = [discoverWorker, fetchWorker].map((worker) =>
    backOffWorkerOnRedisErrors(worker, { logger }),
  );
  for (const queue of [discoverQueue, fetchQueue]) summariseQueueErrors(queue, { logger });

  for (const worker of [discoverWorker, fetchWorker]) {
    worker.on('failed', (job, error) => {
      // `error.message` ALONE IS NOT ENOUGH, and that is the whole reason the
      // 2026-09-20 outage took two months to notice. Node reports a refused
      // proxy CONNECT as a bare `TypeError: fetch failed` and buries the real
      // status three `cause` levels down, so 19,497 failed jobs all logged the
      // same four words — indistinguishable from a portal being down.
      // `describeProxyFailure` flattens the chain and lifts the status out.
      const { proxyStatus, chain } = describeProxyFailure(error);
      logger.error('Listing job failed', {
        queue: worker.name,
        jobId: job?.id,
        error: error.message,
        proxyStatus,
        cause: chain.length > 1 ? chain.slice(1).join(' <- ') : undefined,
      });
    });
  }

  async function enqueueBootDiscovery(): Promise<void> {
    await logQueueCounts(discoverQueue, fetchQueue);
    for (const { data, rank } of bootDiscoverJobs()) {
      const jobId = discoverJobId(data);
      // Boot uses deterministic ids for dedup. Remove only a prior completed/failed
      // job so a redeploy actually re-runs discover (otherwise BullMQ keeps the
      // stale failure from an older image, e.g. pre-HTML-scrape Blueground).
      //
      // Do NOT remove a job still `waiting`/`delayed`: with ~290 per-city scopes,
      // discover concurrency 1, and frequent redeploys, removing + re-adding every
      // boot reshuffles the queue so a short-lived worker only ever drains the
      // front — later scopes (e.g. habitaclia) starve indefinitely. Leaving
      // pending jobs in place (the `add` is a no-op on an existing id) lets the
      // worker advance through the backlog across restarts instead of resetting it.
      const existing = await discoverQueue.getJob(jobId);
      if (existing) {
        const state = await existing.getState();
        if (state === 'completed' || state === 'failed') {
          await existing.remove();
        }
      }
      // Round-robin priority so every provider's city-0 outranks any provider's
      // city-1 — the ES per-city flood no longer starves the market-wide
      // providers' 2-3 scopes. (New enqueues only; the stale priority-0 backlog
      // is purged post-deploy.)
      await discoverQueue.add(QUEUE_NAMES.discover, data, {
        jobId,
        priority: discoverPriorityFor(data.provider, rank),
      });
    }
    logger.info('Enqueued boot discovery jobs');
  }

  if (config.listingWorker.discoverOnBoot) {
    enqueueBootDiscovery().catch((error) => {
      logger.error('Failed to enqueue boot discovery', {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }

  const discoverIntervalHours = config.listingWorker.discoverIntervalHours;
  if (discoverIntervalHours > 0) {
    const intervalMs = discoverIntervalHours * 60 * 60 * 1000;
    const recurringScopes = bootDiscoverJobs();
    void (async () => {
      for (const { data, rank } of recurringScopes) {
        await discoverQueue.add(QUEUE_NAMES.discover, data, {
          priority: discoverPriorityFor(data.provider, rank),
          repeat: { key: `repeat-${discoverJobId(data)}`, every: intervalMs },
        });
      }
      logger.info('Scheduled recurring discovery jobs', {
        intervalHours: discoverIntervalHours,
        scopes: recurringScopes.length,
      });
    })().catch((error) => {
      logger.error('Failed to schedule recurring discovery', {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }

  return async () => {
    for (const stop of stopBackoffs) stop();
    await Promise.all([discoverWorker.close(), fetchWorker.close()]);
    await Promise.all([discoverQueue.close(), fetchQueue.close()]);
  };
}

async function main(): Promise<void> {
  let activityReady = false;
  const activity = startDeployedActivity({
    service: 'homiio-worker',
    ready: () => activityReady,
    workloadCredentials,
  });
  // The ingest path resolves geo and addresses through Postgres, so the worker
  // needs a pool for the same reason the API does — see `server.ts`.
  await connectPostgres();
  runtimeHandle = await createListingFetchRuntimeFromEnv({
    onLog: (message) => logger.warn(message),
  });
  runtime = runtimeHandle.runtime;
  activityReady = true;
  proxyPerMarketGeo = proxyPerMarketGeoFromEnv();
  logger.info('Listing worker connected to database', {
    providers: registry.ids(),
    redis: config.listingWorker.redisConfigured,
    browserTier: Boolean(runtime.fetchViaBrowser),
    managedTier: Boolean(runtime.fetchViaManaged),
    perMarketProxyGeo: proxyPerMarketGeo,
  });

  // Before any job runs: is the thing every job depends on actually alive?
  // Nothing asked this question for two months. See `checkProxyAndReport`.
  const stopProxyChecks = startProxyChecks();

  let closer: (() => Promise<void>) | undefined;

  if (config.listingWorker.redisConfigured) {
    closer = await startBullMq();
    logger.info('Listing worker started on BullMQ', { queues: Object.values(QUEUE_NAMES) });
  } else if (config.listingWorker.discoverOnBoot) {
    await runInlinePass();
    logger.info('Inline pass complete; no Redis configured, exiting');
    stopProxyChecks();
    activityReady = false;
    await activity.stop();
    await runtimeHandle.shutdown();
    await closePostgres();
    return;
  } else {
    logger.warn(
      'No REDIS_URL and discoverOnBoot=false — worker idle. Set REDIS_URL to enable queues.',
    );
  }

  const shutdown = async (signal: string): Promise<void> => {
    logger.info(`Received ${signal}, shutting down listing worker`);
    stopProxyChecks();
    activityReady = false;
    if (closer) await closer();
    await activity.stop();
    await runtimeHandle.shutdown();
    await closePostgres();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((error) => {
  logger.error('Listing worker failed to start', {
    error: error instanceof Error ? error.message : String(error),
  });
  process.exit(1);
});
