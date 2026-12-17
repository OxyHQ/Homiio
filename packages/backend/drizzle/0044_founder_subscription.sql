-- oxy:deploy-phase=pre
-- The Founder supporter subscription's Stripe id, so a cancellation, a deleted
-- subscription or a failed renewal can turn `founder_supporter` off. Additive:
-- a nullable column and a partial unique index on `billing`, which is empty in
-- production (Stripe is not configured there) and not a hot table.
ALTER TABLE "billing" ADD COLUMN "founder_stripe_subscription_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "billing_founder_stripe_subscription_id_key" ON "billing" USING btree ("founder_stripe_subscription_id") WHERE "billing"."founder_stripe_subscription_id" is not null;
