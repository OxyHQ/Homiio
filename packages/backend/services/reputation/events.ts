/**
 * Which things that happen in Homiio are reputation events.
 *
 * Each function takes the transaction of the action itself and only queues; the
 * dispatcher sends. What is deliberately absent: `docs/reputation.md`.
 */

import type { HydratedLease } from '../../db/leases/leaseSerializer';
import type { DatabaseOrTransaction } from '../../db/postgres';
import { enqueueReputationOutbox } from '../../db/reputation/reputationOutboxRepository';

/**
 * A lease every party signed: `agreement_formalized`, for each side, naming the
 * other. Not reported when one account holds both sides, or when the signatures
 * cover different terms — neither is evidence that two people agreed.
 */
export async function queueLeaseFormalized(
  hydrated: HydratedLease,
  tx: DatabaseOrTransaction,
): Promise<void> {
  const { lease, coTenants, signatures = [] } = hydrated;
  const landlord = lease.landlordOxyUserId;
  const tenants = new Set([
    lease.tenantOxyUserId,
    ...coTenants
      .filter((coTenant) => coTenant.role !== 'guarantor')
      .map((coTenant) => coTenant.oxyUserId),
  ]);
  if (tenants.has(landlord)) return;

  const required = new Set([
    landlord,
    lease.tenantOxyUserId,
    ...coTenants.map((coTenant) => coTenant.oxyUserId),
  ]);
  const signed = signatures.filter((signature) => required.has(signature.signerOxyUserId));
  const terms = new Set(signed.map((signature) => signature.termsSha256));
  const [termsSha256] = terms;
  if (signed.length < required.size || terms.size !== 1 || !termsSha256) return;

  const sides: ReadonlyArray<readonly [string, string]> = [
    [landlord, lease.tenantOxyUserId],
    ...[...tenants].map((tenant) => [tenant, landlord] as const),
  ];
  const occurredAt = new Date();
  for (const [oxyUserId, actorOxyUserId] of sides) {
    await enqueueReputationOutbox(
      {
        dedupeKey: `agreement_formalized:lease:${lease.id}:${oxyUserId}`,
        kind: 'award',
        ruleId: 'agreement_formalized',
        oxyUserId,
        actorOxyUserId,
        evidenceKind: 'signed_event',
        evidenceDigest: `sha256:${termsSha256}`,
        occurredAt,
      },
      tx,
    );
  }
}

/** A review that was published: `content_published`, with no actor. */
export async function queueContentPublished(
  content: {
    readonly type: 'review' | 'exchange_review';
    readonly id: string;
    readonly authorOxyUserId: string;
    readonly publishedAt: Date;
  },
  tx: DatabaseOrTransaction,
): Promise<void> {
  await enqueueReputationOutbox(
    {
      dedupeKey: `content_published:${content.type}:${content.id}`,
      kind: 'award',
      ruleId: 'content_published',
      oxyUserId: content.authorOxyUserId,
      evidenceKind: 'signed_event',
      occurredAt: content.publishedAt,
    },
    tx,
  );
}
