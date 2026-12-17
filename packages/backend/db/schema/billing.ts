/**
 * `billing` and `billing_processed_sessions` — the Homiio Plus subscription
 * record.
 *
 * Ported from `models/schemas/BillingSchema.ts`. Empty in production.
 *
 * Singular table name, deliberately, and the one exception to
 * `CONVENTIONS.md`'s "plural" rule: `billing` is a mass noun, `billings` is not
 * a word anybody uses. The child table is plural because its rows are countable.
 */

import { bigint, boolean, check, index, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { createdAt, generatedId, timestamptz, updatedAt } from '@oxy.so/db';

export const billing = pgTable(
  'billing',
  {
    id: generatedId(),

    /** The Oxy account this record belongs to. One record per account. */
    oxyUserId: text().notNull(),

    plusActive: boolean().notNull().default(false),
    plusSince: timestamptz(),
    plusCanceledAt: timestamptz(),
    /**
     * Stripe's subscription id.
     *
     * A foreign SERVICE's primary key, and a plain indexed column rather than
     * anything structural — Stripe's key space differs between test and live
     * mode, so it must never become part of a Homiio key.
     *
     * NOT `_id`-suffixed, so it is outside `idShapedColumns`' reach; it is named
     * in `ID_COLUMNS_WITHOUT_FOREIGN_KEY` anyway, because a reader looking for
     * "which columns hold somebody else's id" should find it in one place.
     */
    plusStripeSubscriptionId: text(),

    /**
     * Remaining one-off file credits for a non-subscriber.
     *
     * `bigint({ mode: 'number' })`: application-generated, incremented and
     * decremented by whole units in `addFileCredit` / `consumeFileCredit`, never
     * portal-supplied. Same exception as `partners.points`.
     */
    fileCredits: bigint({ mode: 'number' }).notNull().default(0),
    lastPaymentAt: timestamptz(),

    founderSupporter: boolean().notNull().default(false),
    founderSince: timestamptz(),
    /**
     * Stripe's id for the Founder supporter subscription (25 € a month).
     *
     * What lets a cancellation, a deleted subscription or a failed renewal turn
     * `founder_supporter` off: the webhook names the subscription, never the
     * account. Same class of column as `plus_stripe_subscription_id`, and kept
     * apart from it because one account may hold both subscriptions at once.
     */
    founderStripeSubscriptionId: text(),

    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    /**
     * One billing row per Oxy account. A preceding read ("Billing record already
     * exists") would be the window a concurrent second checkout arrives in; the
     * index is what actually closes it, which is why there is only the index.
     */
    uniqueIndex('billing_oxy_user_id_key').on(table.oxyUserId),
    // `findActiveSubscriptions` filters on this alone.
    index('billing_plus_active_idx').on(table.plusActive).where(sql`${table.plusActive}`),
    /**
     * `findByStripeSubscriptionId` is the webhook's lookup, and it is a
     * one-row-or-none query on a value Stripe guarantees unique. Partial, so the
     * index holds only the subscribers rather than a NULL for every free account.
     */
    uniqueIndex('billing_plus_stripe_subscription_id_key')
      .on(table.plusStripeSubscriptionId)
      .where(sql`${table.plusStripeSubscriptionId} is not null`),
    // The Founder half of the same webhook lookup.
    uniqueIndex('billing_founder_stripe_subscription_id_key')
      .on(table.founderStripeSubscriptionId)
      .where(sql`${table.founderStripeSubscriptionId} is not null`),
    /**
     * A negative balance is unreachable through the application, so this rejects
     * nothing that exists. It is expressed because `consumeFileCredit` is
     * `UPDATE … SET file_credits = file_credits - 1`, which has no such guard
     * unless the database carries it.
     */
    check('billing_file_credits_non_negative_check', sql`${table.fileCredits} >= 0`),
  ],
);

/**
 * `processedSessions[]` — the Stripe Checkout session ids already credited.
 *
 * A child table rather than the `text[]` `preferences.preferred_amenities` gets,
 * and the difference is what the set is FOR: this one is queried BY ELEMENT
 * (`isSessionProcessed`) and appended to on every payment, and it is the entire
 * idempotency mechanism for crediting a checkout. As an array, "have I already
 * credited this session?" is a read-modify-write of the whole profile document
 * with a race in the middle — which is exactly how a webhook redelivery double-
 * credits an account.
 *
 * As a row with `UNIQUE(billing_id, session_id)`, the second credit attempt
 * fails on the insert. That is the same shape the moderation tables use for the
 * same reason, and it is strictly stronger than a preceding read.
 */
export const billingProcessedSessions = pgTable(
  'billing_processed_sessions',
  {
    id: generatedId(),
    billingId: text()
      .notNull()
      .references(() => billing.id, { onDelete: 'cascade' }),
    /** Stripe's Checkout session id. A foreign service's key; see `plus_stripe_subscription_id`. */
    sessionId: text().notNull(),
    processedAt: createdAt(),
  },
  (table) => [uniqueIndex('billing_processed_sessions_key').on(table.billingId, table.sessionId)],
);
