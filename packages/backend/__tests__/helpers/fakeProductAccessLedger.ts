/**
 * An in-memory Oxy product-access ledger for the test suite: the
 * `service-grants` answer `services/productAccess/homiioPlus.ts` reads, shaped
 * as Oxy's contract (`subjectProductGrantSnapshotSchema`) so the real parsing
 * and attribution checks run against it.
 *
 * Installed for every suite by `__tests__/jest.setup.ts` (nobody holds Plus, no
 * test can reach a real Oxy); a test that needs a member imports
 * {@link fakeProductAccessLedger}.
 */

import type { ActingFor } from '@oxy.so/core/server';

import { setLedgerReadForTests } from '../../services/productAccess/ledgerSeam';

const PATH = /^\/v1\/products\/([^/]+)\/access\/([^/]+)\/service-grants$/;

class FakeProductAccessLedger {
  /** `${productId}:${capability}` -> accounts holding it. */
  private readonly held = new Map<string, Set<string>>();
  private failure: Error | null = null;
  private wrongAccount = false;
  readonly reads: Array<{ actingFor: ActingFor; path: string }> = [];

  reset(): void {
    this.held.clear();
    this.failure = null;
    this.wrongAccount = false;
    this.reads.length = 0;
  }

  grant(accountId: string, productId = 'homiio', capability = 'plus'): void {
    const key = `${productId}:${capability}`;
    this.held.set(key, (this.held.get(key) ?? new Set()).add(accountId));
  }

  revoke(accountId: string, productId = 'homiio', capability = 'plus'): void {
    this.held.get(`${productId}:${capability}`)?.delete(accountId);
  }

  /** Make every read throw, as an outage or a refused receiver would. */
  failWith(error: Error | null): void {
    this.failure = error;
  }

  /** Answer about another account than the one asked: a misattributed reply. */
  answerForAnotherAccount(on: boolean): void {
    this.wrongAccount = on;
  }

  readonly read = async (actingFor: ActingFor, path: string): Promise<unknown> => {
    this.reads.push({ actingFor, path });
    if (this.failure) throw this.failure;
    const match = PATH.exec(path);
    if (!match) throw new Error(`unexpected ledger path ${path}`);
    const productId = decodeURIComponent(match[1] ?? '');
    const accountId = decodeURIComponent(match[2] ?? '');
    const now = Date.now();
    const start = new Date(now - 86_400_000).toISOString();
    const end = new Date(now + 30 * 86_400_000).toISOString();
    const capabilities: Array<{ key: string; grantIds: string[] }> = [];
    const grants: unknown[] = [];
    for (const [heldKey, accounts] of this.held) {
      const [heldProduct, key] = heldKey.split(':') as [string, string];
      if (heldProduct !== productId || !accounts.has(accountId)) continue;
      const id = `grant-${heldKey.replace(':', '-')}`;
      capabilities.push({ key, grantIds: [id] });
      grants.push({
        schemaVersion: 1,
        id,
        sourceSegmentId: 'segment-1',
        beneficiaryAccountId: accountId,
        offerId: 'oxy_one_go_monthly',
        offerVersion: 1,
        origin: 'bundle',
        benefit: { kind: 'capability', productId, key },
        period: { start, end },
        revokedAt: null,
      });
    }
    return {
      schemaVersion: 1,
      access: {
        schemaVersion: 1,
        subjectAccountId: this.wrongAccount ? '0'.repeat(24) : accountId,
        productId,
        evaluatedAt: new Date(now).toISOString(),
        capabilities,
        quotas: [],
        conflicts: [],
      },
      grants,
    };
  };

  install(): void {
    setLedgerReadForTests(this.read);
  }
}

export const fakeProductAccessLedger = new FakeProductAccessLedger();
