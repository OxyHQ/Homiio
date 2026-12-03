/**
 * Sending what `reputation_outbox` holds.
 *
 * A row stays pending, with no attempt ceiling, until CrowdSource records it or
 * says this exact payload never can be: reputation is switched off for a long
 * time (503), and a rule of a later catalog version is held until it is served.
 * `CROWDSOURCE_ENABLED` gates this loop, never the queueing.
 */

import { randomUUID } from 'node:crypto';
import {
  type CrowdSource,
  CrowdSourceReputationInputError,
  isCrowdSourceApiError,
} from '@crowdsource.you/core';
import config from '../../config';
import {
  claimReputationOutbox,
  findReputationOutboxById,
  type ReputationOutboxOutcome,
  type ReputationOutboxRow,
  releaseReputationOutbox,
} from '../../db/reputation/reputationOutboxRepository';
import { describeErrorForLog } from '../../middlewares/errorHandler';
import { logger } from '../../middlewares/logging';
import { getCrowdSourceClient } from '../moderation/crowdSourceClient';
import { backoffMs } from './backoff';

type Reputation = Pick<CrowdSource['reputation'], 'rules' | 'report' | 'restore'>;

const ROW_BACKOFF = { baseMs: 60_000, maxMs: 6 * 60 * 60_000 };
const SERVICE_BACKOFF = { baseMs: 60_000, maxMs: 60 * 60_000 };
const LEASE_MS = 2 * 60_000;
const RULES_TTL_MS = 5 * 60_000;
const UNSERVED_RULE_WAIT_MS = 60 * 60_000;
const WAIT_FOR_DEDUCTION_MS = 60_000;

/** The statuses that say this payload will be refused however often it is sent. */
const PERMANENT_STATUSES: ReadonlySet<number> = new Set([400, 409, 413, 422]);

function isPermanent(error: unknown, kind: ReputationOutboxRow['kind']): boolean {
  if (error instanceof CrowdSourceReputationInputError) return true;
  if (!isCrowdSourceApiError(error)) return false;
  // A restoration of a deduction that was never recorded has nothing to restore.
  return PERMANENT_STATUSES.has(error.status) || (kind === 'restoration' && error.status === 404);
}

/** 429 and 503 are about the service, not the row: stop sending for a while. */
function isServiceWide(error: unknown): boolean {
  return isCrowdSourceApiError(error) && (error.status === 429 || error.status === 503);
}

export function createReputationDispatcher(input: {
  readonly reputation: () => Reputation;
  readonly now?: () => Date;
}) {
  const now = input.now ?? (() => new Date());
  const leaseOwner = `reputation-${randomUUID()}`;
  let served: { readonly ruleIds: ReadonlySet<string>; readonly until: number } | undefined;
  let pausedUntil = 0;
  let serviceFailures = 0;

  function pause(): void {
    serviceFailures += 1;
    pausedUntil = now().getTime() + backoffMs(serviceFailures, SERVICE_BACKOFF);
  }

  async function servedRules(): Promise<ReadonlySet<string>> {
    if (served && served.until > now().getTime()) return served.ruleIds;
    const catalog = await input.reputation().rules();
    served = {
      ruleIds: new Set(catalog.rules.map((rule) => rule.ruleId)),
      until: now().getTime() + RULES_TTL_MS,
    };
    return served.ruleIds;
  }

  const later = (delayMs: number, reason: string): ReputationOutboxOutcome => ({
    status: 'pending',
    availableAt: new Date(now().getTime() + delayMs),
    reason,
  });

  async function deliver(
    row: ReputationOutboxRow,
  ): Promise<{ outcome: ReputationOutboxOutcome; sent: boolean; error?: unknown }> {
    let sent = false;
    try {
      if (row.kind === 'restoration') {
        const original = row.restoresId && (await findReputationOutboxById(row.restoresId));
        if (original && (original.status === 'pending' || original.status === 'processing')) {
          return { outcome: later(WAIT_FOR_DEDUCTION_MS, 'waiting for the deduction'), sent };
        }
        sent = true;
        await input.reputation().restore({
          sourceEventId: row.restoresId ?? '',
          reason: 'decision_overturned',
        });
      } else {
        if (!(await servedRules()).has(row.ruleId)) {
          return { outcome: later(UNSERVED_RULE_WAIT_MS, 'rule not served yet'), sent };
        }
        sent = true;
        await input.reputation().report({
          userId: row.oxyUserId,
          ruleId: row.ruleId,
          sourceEventId: row.id,
          evidence: {
            kind: row.evidenceKind,
            reference: row.evidenceReference,
            ...(row.evidenceDigest === null ? {} : { digest: row.evidenceDigest }),
          },
          ...(row.actorOxyUserId === null ? {} : { actorId: row.actorOxyUserId }),
          ...(row.decisionId === null ? {} : { decisionId: row.decisionId }),
          ...(row.caseId === null ? {} : { caseId: row.caseId }),
        });
      }
      return { outcome: { status: 'delivered' }, sent };
    } catch (error: unknown) {
      const reason = error instanceof Error ? error.message : String(error);
      return {
        // Only an answer about the write itself can settle it for good.
        outcome:
          sent && isPermanent(error, row.kind)
            ? { status: 'rejected', reason }
            : later(backoffMs(row.attempts + 1, ROW_BACKOFF), reason),
        sent,
        error,
      };
    }
  }

  return {
    /** Deliver up to `batchSize` due rows; returns how many were recorded. */
    async dispatch(batchSize: number, signal?: AbortSignal): Promise<number> {
      let delivered = 0;
      for (let handled = 0; handled < batchSize; handled += 1) {
        if (signal?.aborted || pausedUntil > now().getTime()) break;
        const row = await claimReputationOutbox({ leaseOwner, leaseMs: LEASE_MS, now: now() });
        if (!row) break;
        const { outcome, sent, error } = await deliver(row);
        await releaseReputationOutbox({ id: row.id, leaseOwner, outcome, sent });

        if (outcome.status === 'delivered') {
          delivered += 1;
          serviceFailures = 0;
        } else if (outcome.status === 'rejected') {
          logger.error('[Reputation] write refused for good', {
            id: row.id,
            ruleId: row.ruleId,
            error: describeErrorForLog(error),
          });
        } else if (isServiceWide(error) || (error !== undefined && !sent)) {
          // `!sent` with an error: the catalog itself could not be read.
          pause();
          break;
        }
      }
      return delivered;
    },
  };
}

export function createReputationDispatchLoop(
  dispatcher = createReputationDispatcher({
    reputation: () => getCrowdSourceClient().reputation,
  }),
) {
  let timer: ReturnType<typeof setInterval> | undefined;
  let inFlight: Promise<void> | undefined;
  let abort: AbortController | undefined;

  function tick(): void {
    if (inFlight) return;
    inFlight = dispatcher
      .dispatch(config.crowdSource.outboxBatchSize, abort?.signal)
      .then((delivered) => {
        if (delivered > 0) logger.info('[Reputation] batch delivered', { delivered });
      })
      .catch((error: unknown) => {
        logger.error('[Reputation] dispatch failed', { error: describeErrorForLog(error) });
      })
      .finally(() => {
        inFlight = undefined;
      });
  }

  return {
    start(): void {
      if (timer || !config.crowdSource.enabled) return;
      abort = new AbortController();
      timer = setInterval(tick, config.crowdSource.outboxPollIntervalMs);
      timer.unref?.();
      tick();
    },
    async stop(): Promise<void> {
      abort?.abort();
      if (timer) clearInterval(timer);
      timer = undefined;
      await inFlight;
    },
  };
}

export const reputationDispatchLoop = createReputationDispatchLoop();
