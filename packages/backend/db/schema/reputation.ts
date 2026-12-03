/**
 * `reputation_outbox` — the reputation writes Homiio owes CrowdSource.
 *
 * What is reported, what is not and how it is delivered: `docs/reputation.md`.
 *
 * `id` is the `sourceEventId` CrowdSource knows a row by. It is a RANDOM uuid,
 * never a uuid v7 and never derived from the object: a time-ordered or derivable
 * id would let CrowdSource tell which (possibly pseudonymous) review or which
 * lease an award was for. `dedupe_key` holds that link and never leaves Homiio.
 *
 * There is no points column, because an application never says what an action
 * is worth.
 */

import { sql } from 'drizzle-orm';
import { bigint, check, index, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { createdAt, inList, timestamptz, updatedAt } from '@oxy.so/db';

export const REPUTATION_OUTBOX_KINDS = ['award', 'restoration'] as const;
export const REPUTATION_OUTBOX_STATUSES = [
  'pending',
  'processing',
  'delivered',
  'rejected',
  'cancelled',
] as const;
export const REPUTATION_OUTBOX_EVIDENCE_KINDS = ['signed_event', 'jury_decision'] as const;

export const reputationOutbox = pgTable(
  'reputation_outbox',
  {
    id: text().primaryKey().notNull(),
    /** One row per real event; a repeated enqueue writes nothing. */
    dedupeKey: text().notNull(),
    kind: text({ enum: REPUTATION_OUTBOX_KINDS }).notNull(),
    /** A key of CrowdSource's catalog. Open: the catalog is theirs. */
    ruleId: text().notNull(),
    /** Who the action is about. */
    oxyUserId: text().notNull(),
    /** The other side of the action, never the same account. */
    actorOxyUserId: text(),
    evidenceKind: text({ enum: REPUTATION_OUTBOX_EVIDENCE_KINDS }).notNull(),
    evidenceReference: text().notNull(),
    evidenceDigest: text(),
    /** The jury decision behind a deduction. */
    caseId: text(),
    decisionId: text(),
    decisionRevision: bigint({ mode: 'number' }),
    /** On a restoration: the `id` of the deduction it gives back. */
    restoresId: text(),

    status: text({ enum: REPUTATION_OUTBOX_STATUSES }).notNull().default('pending'),
    /** Writes actually sent to CrowdSource; holding a row costs none. */
    attempts: bigint({ mode: 'number' }).notNull().default(0),
    availableAt: timestamptz().notNull(),
    leaseOwner: text(),
    leaseUntil: timestamptz(),
    lastError: text(),
    /** When the action happened in Homiio. */
    occurredAt: timestamptz().notNull(),
    /** Set once nothing is owed any more. A pending row is never swept. */
    settledAt: timestamptz(),

    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex('reputation_outbox_dedupe_key').on(table.dedupeKey),
    index('reputation_outbox_due_idx').on(table.status, table.availableAt, table.createdAt),
    index('reputation_outbox_lease_idx').on(table.status, table.leaseUntil),
    index('reputation_outbox_case_idx').on(table.caseId).where(sql`${table.caseId} is not null`),
    /** The expiry sweep's range scan. Registered in `db/expiry.ts`. */
    index('reputation_outbox_settled_at_idx').on(table.settledAt),
    check(
      'reputation_outbox_kind_check',
      sql`${table.kind} in (${sql.raw(inList(REPUTATION_OUTBOX_KINDS))})`,
    ),
    check(
      'reputation_outbox_status_check',
      sql`${table.status} in (${sql.raw(inList(REPUTATION_OUTBOX_STATUSES))})`,
    ),
    check(
      'reputation_outbox_evidence_kind_check',
      sql`${table.evidenceKind} in (${sql.raw(inList(REPUTATION_OUTBOX_EVIDENCE_KINDS))})`,
    ),
    check(
      'reputation_outbox_self_actor_check',
      sql`${table.actorOxyUserId} is null or ${table.actorOxyUserId} <> ${table.oxyUserId}`,
    ),
    check(
      'reputation_outbox_lease_pair_check',
      sql`(${table.leaseOwner} is null) = (${table.leaseUntil} is null)`,
    ),
  ],
);
