-- oxy:deploy-phase=pre
-- The reputation writes owed to CrowdSource (docs/reputation.md), and the author
-- a delivered moderation case was bound to. Additive: a new empty table and a
-- nullable column. (0041's snapshot lost the index 0040 created; 0042's snapshot
-- records it again and this file creates nothing for it.)
CREATE TABLE "reputation_outbox" (
	"id" text PRIMARY KEY NOT NULL,
	"dedupe_key" text NOT NULL,
	"kind" text NOT NULL,
	"rule_id" text NOT NULL,
	"oxy_user_id" text NOT NULL,
	"actor_oxy_user_id" text,
	"evidence_kind" text NOT NULL,
	"evidence_reference" text NOT NULL,
	"evidence_digest" text,
	"case_id" text,
	"decision_id" text,
	"decision_revision" bigint,
	"restores_id" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" bigint DEFAULT 0 NOT NULL,
	"available_at" timestamp with time zone NOT NULL,
	"lease_owner" text,
	"lease_until" timestamp with time zone,
	"last_error" text,
	"occurred_at" timestamp with time zone NOT NULL,
	"settled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT date_trunc('milliseconds', now()) NOT NULL,
	CONSTRAINT "reputation_outbox_kind_check" CHECK ("reputation_outbox"."kind" in ('award', 'restoration')),
	CONSTRAINT "reputation_outbox_status_check" CHECK ("reputation_outbox"."status" in ('pending', 'processing', 'delivered', 'rejected', 'cancelled')),
	CONSTRAINT "reputation_outbox_evidence_kind_check" CHECK ("reputation_outbox"."evidence_kind" in ('signed_event', 'jury_decision')),
	CONSTRAINT "reputation_outbox_self_actor_check" CHECK ("reputation_outbox"."actor_oxy_user_id" is null or "reputation_outbox"."actor_oxy_user_id" <> "reputation_outbox"."oxy_user_id"),
	CONSTRAINT "reputation_outbox_lease_pair_check" CHECK (("reputation_outbox"."lease_owner" is null) = ("reputation_outbox"."lease_until" is null))
);
--> statement-breakpoint
ALTER TABLE "moderation_reports" ADD COLUMN "subject_author_oxy_user_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "reputation_outbox_dedupe_key" ON "reputation_outbox" USING btree ("dedupe_key");--> statement-breakpoint
CREATE INDEX "reputation_outbox_due_idx" ON "reputation_outbox" USING btree ("status","available_at","created_at");--> statement-breakpoint
CREATE INDEX "reputation_outbox_lease_idx" ON "reputation_outbox" USING btree ("status","lease_until");--> statement-breakpoint
CREATE INDEX "reputation_outbox_case_idx" ON "reputation_outbox" USING btree ("case_id") WHERE "reputation_outbox"."case_id" is not null;--> statement-breakpoint
CREATE INDEX "reputation_outbox_settled_at_idx" ON "reputation_outbox" USING btree ("settled_at");
