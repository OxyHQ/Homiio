/**
 * The only reader and writer of `reputation_outbox`.
 *
 * Enqueues take the CALLER's transaction, so a report commits with the domain
 * write it describes or not at all. Claims are `FOR UPDATE SKIP LOCKED` with an
 * owned lease, so several tasks drain one queue.
 */

import { randomUUID } from 'node:crypto';
import { and, asc, eq, inArray, lte, or, sql } from 'drizzle-orm';
import { requireTransaction } from '../moderation/transactionGuard';
import { type DatabaseOrTransaction, getDb } from '../postgres';
import { reputationOutbox } from '../schema/reputation';

export type ReputationOutboxRow = typeof reputationOutbox.$inferSelect;

export interface ReputationOutboxInput {
  readonly dedupeKey: string;
  readonly kind: ReputationOutboxRow['kind'];
  readonly ruleId: string;
  readonly oxyUserId: string;
  readonly actorOxyUserId?: string;
  readonly evidenceKind: ReputationOutboxRow['evidenceKind'];
  /** Defaults to the row's own id: an opaque pointer into Homiio's record. */
  readonly evidenceReference?: string;
  readonly evidenceDigest?: string;
  readonly caseId?: string;
  readonly decisionId?: string;
  readonly decisionRevision?: number;
  readonly restoresId?: string;
  readonly occurredAt: Date;
}

/** Queue one write. A repeat of the same event is a no-op. */
export async function enqueueReputationOutbox(
  input: ReputationOutboxInput,
  db: DatabaseOrTransaction,
): Promise<void> {
  const tx = requireTransaction(db, `enqueueReputationOutbox(${input.ruleId})`);
  const id = randomUUID();
  await tx
    .insert(reputationOutbox)
    .values({
      ...input,
      id,
      evidenceReference: input.evidenceReference ?? id,
      availableAt: new Date(),
    })
    .onConflictDoNothing({ target: reputationOutbox.dedupeKey });
}

/** Every row of one CrowdSource case, locked for the caller's transaction. */
export async function lockReputationOutboxByCase(
  caseId: string,
  db: DatabaseOrTransaction,
): Promise<ReputationOutboxRow[]> {
  const tx = requireTransaction(db, `lockReputationOutboxByCase(${caseId})`);
  return tx
    .select()
    .from(reputationOutbox)
    .where(eq(reputationOutbox.caseId, caseId))
    .for('update');
}

/** Withdraw rows nobody is sending right now. */
export async function cancelPendingReputationOutbox(
  ids: readonly string[],
  reason: string,
  db: DatabaseOrTransaction,
): Promise<void> {
  if (ids.length === 0) return;
  await db
    .update(reputationOutbox)
    .set({ status: 'cancelled', lastError: reason, settledAt: new Date() })
    .where(and(inArray(reputationOutbox.id, [...ids]), eq(reputationOutbox.status, 'pending')));
}

export async function findReputationOutboxById(
  id: string,
  db: DatabaseOrTransaction = getDb(),
): Promise<ReputationOutboxRow | undefined> {
  const [row] = await db.select().from(reputationOutbox).where(eq(reputationOutbox.id, id));
  return row;
}

/** Take the oldest due row, or one whose lease died with its task. */
export async function claimReputationOutbox(
  input: { readonly leaseOwner: string; readonly leaseMs: number; readonly now?: Date },
  db: DatabaseOrTransaction = getDb(),
): Promise<ReputationOutboxRow | undefined> {
  const now = input.now ?? new Date();
  const due = or(
    and(eq(reputationOutbox.status, 'pending'), lte(reputationOutbox.availableAt, now)),
    and(eq(reputationOutbox.status, 'processing'), lte(reputationOutbox.leaseUntil, now)),
  );
  const [row] = await db
    .update(reputationOutbox)
    .set({
      status: 'processing',
      leaseOwner: input.leaseOwner,
      leaseUntil: new Date(now.getTime() + input.leaseMs),
    })
    .where(
      sql`${reputationOutbox.id} = (
        select ${reputationOutbox.id} from ${reputationOutbox}
        where ${due}
        order by ${asc(reputationOutbox.availableAt)}
        limit 1
        for update skip locked
      )`,
    )
    .returning();
  return row;
}

/** What became of a claimed row. */
export type ReputationOutboxOutcome =
  | { readonly status: 'delivered' }
  | { readonly status: 'rejected' | 'cancelled'; readonly reason: string }
  | { readonly status: 'pending'; readonly availableAt: Date; readonly reason: string };

/** Record the outcome, only while this worker still owns the lease. */
export async function releaseReputationOutbox(
  input: {
    readonly id: string;
    readonly leaseOwner: string;
    readonly outcome: ReputationOutboxOutcome;
    /** Whether a write left for CrowdSource while the row was held. */
    readonly sent: boolean;
  },
  db: DatabaseOrTransaction = getDb(),
): Promise<void> {
  const { outcome } = input;
  await db
    .update(reputationOutbox)
    .set({
      status: outcome.status,
      leaseOwner: null,
      leaseUntil: null,
      lastError: outcome.status === 'delivered' ? null : outcome.reason.slice(0, 2_000),
      ...(outcome.status === 'pending'
        ? { availableAt: outcome.availableAt }
        : { settledAt: new Date() }),
      ...(input.sent ? { attempts: sql`${reputationOutbox.attempts} + 1` } : {}),
    })
    .where(
      and(eq(reputationOutbox.id, input.id), eq(reputationOutbox.leaseOwner, input.leaseOwner)),
    );
}
