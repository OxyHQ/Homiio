/**
 * The test seam of `homiioPlus.ts`, in a module with no runtime imports so the
 * suite's setup can install a stand-in without loading `services/oxy.ts` (and
 * the SDK) into suites that mock `@oxy.so/core/server` themselves. Same shape
 * as `files/oxyFilesSeam.ts`.
 */

import type { ActingFor } from '@oxy.so/core/server';

/** One GET on Oxy's product-access ledger, as Homiio acting for an account. */
export type LedgerRead = (actingFor: ActingFor, path: string) => Promise<unknown>;

let override: LedgerRead | null = null;

/** The installed stand-in, if any. */
export function ledgerReadOverride(): LedgerRead | null {
  return override;
}

/** Replace the ledger read: tests only. `null` restores the real one. */
export function setLedgerReadForTests(read: LedgerRead | null): void {
  override = read;
}
