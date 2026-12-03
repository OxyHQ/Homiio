/**
 * What the task definitions carry, and what retires the rest.
 *
 * Terraform stops declaring a variable and production keeps it: every release
 * renders from `services[0].taskDefinition`, the revision that is LIVE, so a
 * variable is carried forward by each deploy until a deploy is told to take it
 * off. `TASK_CONFIGURATION_REMOVALS_JSON` is that instruction, and the script's
 * length cap is the half of the mechanism that fails at runtime — so the cap and
 * the lists are asserted TOGETHER here, one mechanism split across two files.
 *
 * The minimal-environment cleanup retired every non-secret from both task
 * definitions: the image bakes `NODE_ENV` and `LOG_FILE`, `config.ts` derives
 * the origins and the port, and the worker's `LISTING_*` posture is the
 * production profile of `listing-providers` and `config.ts`. What a task
 * definition still names is exactly the set pinned below.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const REPOSITORY_ROOT = join(__dirname, '..', '..', '..', '..');
const workflow = readFileSync(join(REPOSITORY_ROOT, '.github/workflows/deploy-aws.yml'), 'utf8');
const script = readFileSync(join(REPOSITORY_ROOT, '.github/scripts/deploy-ecs-image.sh'), 'utf8');

/** Every `TASK_CONFIGURATION_REMOVALS_JSON` list declared in the workflow. */
function removalLists(): string[][] {
  const lists: string[][] = [];
  const pattern = /TASK_CONFIGURATION_REMOVALS_JSON:\s*'(\[[^']*\])'/g;
  for (const match of workflow.matchAll(pattern)) lists.push(JSON.parse(match[1]));
  return lists;
}

/**
 * The `length <= N` bound the script applies to the removals array.
 *
 * Located by walking BACK from the here-string that feeds the guard, because
 * `length <= N` appears three times in the file — once per validated variable —
 * and anchoring on the first match reads the override maps' bound instead. The
 * first draft of this helper did exactly that and the test failed, which is the
 * only reason it is written this way.
 */
function removalCap(): number {
  const fedFrom = script.indexOf('<<<"$TASK_CONFIGURATION_REMOVALS_JSON"');
  if (fedFrom === -1) throw new Error('no guard reads TASK_CONFIGURATION_REMOVALS_JSON');
  const guard = script.slice(0, fedFrom);
  const bounds = [...guard.matchAll(/length <= (\d+)/g)];
  if (bounds.length === 0) throw new Error('the removals guard no longer declares a length bound');
  return Number(bounds[bounds.length - 1][1]);
}

/** The worker lane is the one that carried the listing variables. */
function workerRemovals(): string[] {
  const lists = removalLists();
  const worker = lists.find((list) => list.some((name) => name.startsWith('LISTING_')));
  if (!worker) throw new Error('no lane removes the LISTING_* variables');
  return worker;
}

/** The API lane: the one that retires the Oxy service credential. */
function apiRemovals(): string[] {
  const lists = removalLists();
  const api = lists.find((list) => list.includes('JWT_SECRET'));
  if (!api) throw new Error('no lane removes JWT_SECRET');
  return api;
}

describe('the task definitions are cleaned of every non-secret', () => {
  it('removes every LISTING_* variable revision 350 of the worker carried', () => {
    // The 37 names read off the live worker task definition on 2026-12-03.
    // Named one by one: the removal list is literal, and a prefix test would
    // pass against a list that had lost half of them.
    const markets = [
      'AE',
      'AR',
      'AU',
      'BE',
      'CA',
      'CL',
      'CO',
      'DE',
      'EC',
      'ES',
      'FR',
      'GB',
      'IE',
      'IT',
      'MX',
      'NL',
      'PE',
      'PL',
      'PT',
      'RO',
      'US',
    ].map((market) => `LISTING_${market}_CITIES`);
    const flags = [
      'LISTING_BROWSER_BLOCK_ASSETS',
      'LISTING_BROWSER_ENABLED',
      'LISTING_BROWSER_HEADED',
      'LISTING_BROWSER_TIMEOUT_MS',
      'LISTING_DISCOVER_INTERVAL_HOURS',
      'LISTING_DISCOVER_ON_BOOT',
      'LISTING_ES_MAX_PAGES',
      'LISTING_FOTOCASA_MAX_PAGES',
      'LISTING_FOTOCASA_TRANSACTION_TYPES',
      'LISTING_GB_MAX_PAGES',
      'LISTING_HTTP_USE_PROXY',
      'LISTING_MEDIA_PROXY_FALLBACK',
      'LISTING_PROXY_GEO',
      'LISTING_PROXY_PER_MARKET_GEO',
      'LISTING_PROXY_STICKY',
      'LISTING_US_MAX_PAGES',
    ];
    const expected = [...markets, ...flags];
    expect(expected).toHaveLength(37);

    const removals = workerRemovals();
    for (const name of expected) expect(removals).toContain(name);
  });

  it('removes what the image, ECS or config.ts now supplies from BOTH lanes', () => {
    const supplied = [
      'NODE_ENV',
      'LOG_FILE',
      'AWS_REGION',
      'FRONTEND_URL',
      'OXY_ECOSYSTEM_ACTIVITY_ENABLED',
    ];
    for (const name of supplied) {
      expect(workerRemovals()).toContain(name);
      expect(apiRemovals()).toContain(name);
    }
    // API only: the port and the Oxy origin are defaults of the API profile,
    // and the two JWT secrets are read by nothing.
    for (const name of ['PORT', 'OXY_API_URL', 'JWT_SECRET', 'JWT_REFRESH_SECRET']) {
      expect(apiRemovals()).toContain(name);
    }
  });

  it('keeps removing the credential names it already removed', () => {
    // Dropping one of the Oxy/Alia names would leave a credential variable on a
    // task definition that has no business carrying it, and nothing else would
    // notice.
    const removals = workerRemovals();
    for (const name of [
      'ALIA_API_URL',
      'OXY_API_URL',
      'OXY_SERVICE_API_KEY',
      'OXY_SERVICE_API_SECRET',
      'SINDI_OXY_SERVICE_API_KEY',
      'SINDI_OXY_SERVICE_API_SECRET',
      'OXY_INFERENCE_ROUTING_PROFILE',
      'OXY_INFERENCE_ROUTING_PROFILE_ID',
      'SINDI_ALIA_AGENT_ID',
    ]) {
      expect(removals).toContain(name);
    }
  });

  it('never removes a variable the code still needs a task to supply', () => {
    // The secrets and the queue endpoint are the whole of what a task carries.
    const stillSupplied = [
      'DATABASE_URL',
      'HOMIIO_TEAM_CHAT_KEY',
      'OXY_FILES_WEBHOOK_SECRET',
      'LISTING_RESIDENTIAL_PROXY_URL',
      'REDIS_URL',
    ];
    for (const list of removalLists()) {
      for (const name of stillSupplied) expect(list).not.toContain(name);
    }
  });

  it('fits the bound the script enforces, which is the half that fails at runtime', () => {
    // THE POINT OF THIS FILE. The list lives in YAML, the bound lives in a
    // shell script, and nothing but a real deploy puts them in the same room.
    // Over the bound, the script exits 1 with
    // `TASK_CONFIGURATION_REMOVALS_JSON must be an array of unique environment
    // variable names` — a message that names neither the length nor the cap.
    for (const list of removalLists()) {
      expect(list.length).toBeLessThanOrEqual(removalCap());
    }
  });

  it('declares no name twice, which the script also refuses', () => {
    for (const list of removalLists()) {
      expect(new Set(list).size).toBe(list.length);
    }
  });

  it('never removes a variable the same lane overrides', () => {
    // The script refuses this combination outright. Cheaper to catch here than
    // in the middle of a production rollout.
    const overridden = [...workflow.matchAll(/^\s*([A-Z][A-Z0-9_]*):\s*"?\$\{\{/gm)].map(
      (m) => m[1],
    );
    for (const list of removalLists()) {
      for (const name of list) expect(overridden).not.toContain(name);
    }
  });
});
