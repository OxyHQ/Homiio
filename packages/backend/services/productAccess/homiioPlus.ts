/**
 * Whether Oxy's product-access ledger (oxy ADR 0033) grants an account Homiio
 * Plus, which is how an Oxy One plan includes it (`OXY_ONE_APP_SUBSCRIPTIONS`).
 *
 * Homiio reads this as itself, acting for the account on what its entry in
 * oxy's first-party registry declares (`oxy:product-access` read, ADR 0066):
 * no session, scope or consent. The answer is the ledger's, never a client's.
 *
 * It is one of TWO sources of Plus. The other is Homiio's own Stripe
 * subscription (`billing.plusActive`); an account is entitled when either
 * grants (`domain/entitlements.ts`).
 *
 * Fails CLOSED: any error, a malformed answer or an answer about another
 * account or product is "not granted", never "granted". A paid capability is
 * never opened by an outage.
 */

import { subjectProductGrantSnapshotSchema } from '@oxy.so/contracts';
import type { ActingFor } from '@oxy.so/core/server';

import { logger } from '../../middlewares/logging';
import { oxyService } from '../oxy';
import { ledgerReadOverride } from './ledgerSeam';

export { setLedgerReadForTests } from './ledgerSeam';

/** The ledger product and capability Oxy One grants Homiio Plus through. */
export const HOMIIO_PRODUCT_ID = 'homiio';
export const HOMIIO_PLUS_CAPABILITY_KEY = 'plus';

/** A grant is re-read after this long, so a purchase or lapse shows within a minute. */
export const PLUS_GRANTED_TTL_MS = 60_000;
/** A refusal or failure is remembered more briefly than a grant, and never longer. */
export const PLUS_DENIED_TTL_MS = 15_000;
const MAX_CACHED_ACCOUNTS = 5_000;

interface CachedAnswer {
  readonly granted: boolean;
  readonly expiresAt: number;
}

const answers = new Map<string, CachedAnswer>();
const inFlight = new Map<string, Promise<boolean>>();

async function readLedger(actingFor: ActingFor, path: string): Promise<unknown> {
  const override = ledgerReadOverride();
  if (override) return override(actingFor, path);
  return oxyService.actingFor(actingFor).request<unknown>('GET', path);
}

async function fetchGranted(actingFor: ActingFor): Promise<boolean> {
  const { accountId } = actingFor;
  const path = `/v1/products/${HOMIIO_PRODUCT_ID}/access/${encodeURIComponent(accountId)}/service-grants`;
  const { access } = subjectProductGrantSnapshotSchema.parse(await readLedger(actingFor, path));
  if (access.subjectAccountId !== accountId || access.productId !== HOMIIO_PRODUCT_ID) {
    throw new Error('Homiio Plus entitlement attribution differs');
  }
  return access.capabilities.some(
    ({ key, grantIds }) => key === HOMIIO_PLUS_CAPABILITY_KEY && grantIds.length > 0,
  );
}

function remember(key: string, granted: boolean, now: number): void {
  if (answers.size >= MAX_CACHED_ACCOUNTS) {
    // Maps iterate in insertion order: drop the oldest entry.
    const oldest = answers.keys().next().value;
    if (oldest !== undefined) answers.delete(oldest);
  }
  answers.delete(key);
  answers.set(key, {
    granted,
    expiresAt: now + (granted ? PLUS_GRANTED_TTL_MS : PLUS_DENIED_TTL_MS),
  });
}

/**
 * Whether the ledger grants this account Homiio Plus right now. Never throws:
 * a failed read is `false`, logged, and remembered for the short denied TTL so
 * an outage (or a deployment that has not declared the receiver yet) does not
 * turn every request into an Oxy call.
 */
export async function hasLedgerHomiioPlus(actingFor: ActingFor): Promise<boolean> {
  const { accountId } = actingFor;
  // The requester is part of the key: Oxy may answer differently for an
  // account an operator acts on than for its owner.
  const key = `${accountId}\u0000${actingFor.requesterAccountId ?? ''}`;
  const cached = answers.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.granted;

  const pending = inFlight.get(key);
  if (pending) return pending;

  const read = fetchGranted(actingFor)
    .catch((error: unknown) => {
      logger.warn('Homiio Plus ledger read failed; treating as not granted', {
        error: error instanceof Error ? error.message : String(error),
      });
      return false;
    })
    .then((granted) => {
      remember(key, granted, Date.now());
      return granted;
    })
    .finally(() => {
      inFlight.delete(key);
    });
  inFlight.set(key, read);
  return read;
}

/** Forget what was cached: tests only. */
export function resetLedgerPlusCacheForTests(): void {
  answers.clear();
  inFlight.clear();
}
