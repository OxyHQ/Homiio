/**
 * Homiio+ entitlements: what the person's plan unlocks, and spending a file
 * credit.
 *
 * Two callers share these: the `/api/profiles/me/entitlements` routes the app
 * reads, and the `sindi.files` feature gate (`readFileEntitlement` /
 * `consumeFileCredit` tools) Alia checks before it reads a file the person
 * attached. Before the gate existed, the app only ever READ the credit count to
 * lock its file picker and no path spent one, so a non-subscriber with one
 * credit could review documents forever. The gate's consume is the spend.
 */

import type { ActingFor } from '@oxy.so/core/server';

import {
  consumeFileCredit as consumeFileCreditRow,
  ensureBilling,
  readEntitlements,
} from '../db/billing/billingRepository';
import { AppError } from '../middlewares/errorHandler';
import { hasLedgerHomiioPlus } from '../services/productAccess/homiioPlus';

/**
 * Where an account's Homiio Plus comes from. Plus is granted by EITHER source:
 * Oxy's product-access ledger (an Oxy One plan includes it) or Homiio's own
 * Stripe subscription. Neither replaces the other, so an existing Stripe
 * subscriber keeps Plus and an Oxy One member needs no Stripe row.
 */
export type PlusSource = 'stripe' | 'oxy_one';

/**
 * Which source grants Plus, or `null`. The Stripe row is local, so it is
 * consulted first and a subscriber costs no Oxy call; the ledger is read only
 * for an account the row does not already entitle. A ledger failure counts as
 * "not granted" (`hasLedgerHomiioPlus` fails closed), so an outage never opens
 * a paid capability.
 */
async function resolvePlusSource(
  stripePlus: boolean,
  actingFor: ActingFor,
): Promise<PlusSource | null> {
  if (stripePlus) return 'stripe';
  return (await hasLedgerHomiioPlus(actingFor)) ? 'oxy_one' : null;
}

/**
 * What the entitlements route answers; a person who never paid has the zeroed
 * shape. `plusActive` is true when either Plus source grants it; the rest of
 * the shape is the Stripe row's, unchanged (`plusSince`, `plusCanceledAt` and
 * `plusStripeSubscriptionId` describe the Stripe subscription only), because
 * the wire shape is a contract with shipped app builds.
 */
export async function readAccountEntitlements(oxyUserId: string, actingFor?: ActingFor) {
  // Deliberately NOT created on read: an entitlements GET that mints a billing
  // row would put a write on every page load.
  const row = (await readEntitlements(oxyUserId)) ?? {
    plusActive: false,
    fileCredits: 0,
    founderSupporter: false,
    processedSessions: [],
  };
  const plusSource = await resolvePlusSource(
    row.plusActive === true,
    actingFor ?? { accountId: oxyUserId },
  );
  return { ...row, plusActive: plusSource !== null };
}

export interface FileEntitlement {
  /** Whether the person may use files right now. */
  readonly available: boolean;
  readonly plusActive: boolean;
  readonly fileCredits: number;
  /** Whether using a file spends a credit (false with Homiio+). */
  readonly consumesCredit: boolean;
}

export async function readFileEntitlement(
  oxyUserId: string,
  actingFor?: ActingFor,
): Promise<FileEntitlement> {
  const entitlements = await readAccountEntitlements(oxyUserId, actingFor);
  const plusActive = entitlements.plusActive === true;
  const fileCredits = Number(entitlements.fileCredits ?? 0);
  return {
    available: plusActive || fileCredits > 0,
    plusActive,
    fileCredits,
    consumesCredit: !plusActive,
  };
}

export interface FileCreditSpend {
  readonly consumed: boolean;
  readonly remaining: number | 'unlimited';
}

/**
 * Spend one file credit, or confirm Homiio+ makes it free.
 *
 * ONE guarded statement decides it (`consumeFileCreditRow` carries the
 * `file_credits > 0` predicate into the UPDATE), so two concurrent spends
 * cannot both take the last credit. Out of credits is the route's 402.
 */
export async function consumeFileCredit(
  oxyUserId: string,
  actingFor?: ActingFor,
): Promise<FileCreditSpend> {
  // An Oxy One member's files are free exactly as a Stripe subscriber's are:
  // checked before a credit can be touched, and a ledger failure falls through
  // to spending one (never to a free use).
  const row = await readEntitlements(oxyUserId);
  const plus = await resolvePlusSource(
    row?.plusActive === true,
    actingFor ?? { accountId: oxyUserId },
  );
  if (plus) return { consumed: false, remaining: 'unlimited' };
  // Created on first spend rather than on read: this is a write either way.
  await ensureBilling(oxyUserId);
  const result = await consumeFileCreditRow(oxyUserId);
  if (!result.consumed && result.remaining !== 'unlimited') {
    throw new AppError('No file credits', 402, 'NO_CREDITS');
  }
  return { consumed: result.consumed, remaining: result.remaining };
}
