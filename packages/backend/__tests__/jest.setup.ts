/**
 * Global Jest setup for the backend test suite.
 *
 * Publishes the environment `config` captures at module load, and opens the
 * Postgres pool — the store every suite here reads.
 *
 */

// Neither module loads `config` or the SDK at runtime (the seam and the fake
// import only types), so importing them here cannot freeze the environment
// below — the reason `db/postgres` is required lazily further down.
import { setLinkedDownloadForTests, setOxyFilesForTests } from '../services/files/oxyFilesSeam';
import { fakeOxyFiles } from './helpers/fakeOxyFiles';
import { fakeProductAccessLedger } from './helpers/fakeProductAccessLedger';

/**
 * The CrowdSource webhook route refuses to mount without a secret — an
 * unconfigured deployment 404s there, which is indistinguishable from not having
 * the feature, which is what it is.
 *
 * `config` reads the environment ONCE at module load, so a test's own
 * `beforeEach` sets this far too late: by then the route has already decided not
 * to exist. Declaring it here is the only point early enough.
 *
 * `CROWDSOURCE_ENABLED` is deliberately left unset. Tests exercise intake,
 * delivery and enforcement by calling them directly; the background dispatcher
 * and the reconciliation sweep must stay switched off, or every suite would race
 * a poller draining the collections it is asserting on.
 */
process.env.CROWDSOURCE_WEBHOOK_SECRET =
  process.env.CROWDSOURCE_WEBHOOK_SECRET || 'test-webhook-secret-at-least-16-chars';
/**
 * The rotation secret, set for the same reason: `config` captures it once at
 * module load, so a test cannot introduce it later. Without this the route omits
 * `previousSecret` entirely and the rotation path — the one that runs for the
 * first time during a rotation somebody scheduled — would never be exercised.
 */
process.env.CROWDSOURCE_WEBHOOK_SECRET_PREVIOUS =
  process.env.CROWDSOURCE_WEBHOOK_SECRET_PREVIOUS || 'test-previous-secret-at-least-16-chars';

/**
 * Oxy file events are verified against this secret (`config` reads it once at
 * module load, so it is set here for the reason the CrowdSource secret is).
 */
process.env.OXY_FILES_WEBHOOK_SECRET =
  process.env.OXY_FILES_WEBHOOK_SECRET || 'whsec_test-oxy-files-secret';

beforeAll(async () => {
  // Oxy Files, in memory, for every suite: no test may reach a real Oxy, and
  // a suite that stores a photo needs somewhere for it to go.
  fakeOxyFiles.reset();
  setOxyFilesForTests(fakeOxyFiles.api());
  setLinkedDownloadForTests((url) => fakeOxyFiles.download(url));

  // Oxy's product-access ledger, in memory: nobody holds Homiio Plus through
  // Oxy One unless a test grants it.
  fakeProductAccessLedger.reset();
  fakeProductAccessLedger.install();

  // Postgres, for every suite rather than only the `__tests__/db` ones:
  // from batch 1 on, request-path code (geo, addresses, cities, neighborhoods)
  // reads it through `getDb()`, which THROWS when no pool has been published. A
  // suite that forgot to connect would fail with "PostgreSQL is not connected"
  // rather than with whatever it was actually asserting.
  //
  // Idempotent — `connectPostgres()` returns the existing handle — so the
  // `__tests__/db` files that connect for themselves are unaffected.
  // `jest.setupWorkerDatabase.cjs` has already pointed `DATABASE_URL` at this
  // worker's own throwaway database.
  //
  // **Imported HERE, not at the top of the file.** `db/postgres` imports
  // `config`, and `config` reads `process.env` ONCE at module load — so a
  // top-level import would evaluate it BEFORE the assignments above and freeze
  // an environment without the CrowdSource secrets. The symptom is not a
  // Postgres failure at all: the webhook route decides it is unconfigured and
  // 404s. Measured — a top-level import turned 8 unrelated suites red.
  // biome-ignore lint/style/noCommonJs: lazy require so config reads process.env after the assignments above
  const { connectPostgres } = require('../db/postgres') as typeof import('../db/postgres');
  await connectPostgres();
});

// There is deliberately no root `afterAll` here.
//
// The Postgres pool must NOT be closed from one: a root `afterAll` declared in a
// setup file runs BEFORE the test file's own, so closing it would pull the pool
// out from under any suite that cleans its fixtures up in an `afterAll` — which
// the `__tests__/db` files do. Those files close it themselves; the pool is per
// worker process and dies with it, and `jest.globalTeardown.ts` drops the
// databases either way.
