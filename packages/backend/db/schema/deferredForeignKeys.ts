/**
 * Id-Shaped Columns That Carry No Foreign Key
 *
 * Two lists and one predicate. Between them and the real `.references()`
 * constraints, EVERY id-shaped column in this schema is classified — which is
 * what lets `__tests__/db/foreignKeys.test.ts` fail on a NEW one that nobody
 * decided about, rather than letting it ship unconstrained and be discovered as
 * an orphan row three batches later.
 *
 * `DEFERRED_FOREIGN_KEYS` is the TEMPORARY list: a constraint that is DECIDED
 * but not yet expressible, because the parent table has not landed. Homiio's
 * migration arrives in batches, so this list will be non-empty for most of it —
 * `properties.address_id` is decided today and cannot be written until
 * `properties` exists. The test turns each entry into a gate: the moment the
 * parent appears in the barrel, the run goes red naming every column that must
 * now reference it. An empty ledger is the finish line.
 *
 * `ID_COLUMNS_WITHOUT_FOREIGN_KEY` is the PERMANENT counterpart, and
 * {@link isOxyAccountColumn} is a predicate standing in for what would otherwise
 * be several hundred identical entries.
 *
 * ## The fact that shapes this file: there is no `users` table, and there never will be
 *
 * Oxy owns identity. Homiio reaches it over HTTP (`@oxy.so/core/server`
 * resolves the session), so **every `oxy_user_id` in this schema is a foreign
 * SERVICE's primary key** and can carry no foreign key. That is not a gap to
 * close later: a shadow `users` table would be a cache that can disagree with
 * Oxy, and validating on write would put an HTTP round trip in front of every
 * insert.
 *
 * `AGENTS.md` states the ownership rule in the same terms — property, room and
 * lease writes resolve the owner from the session `oxyUserId` and never accept
 * one from the client — so the absence of a constraint here is the same decision
 * seen from the database side, not a weaker version of it.
 */

import { getTableColumns, getTableName } from 'drizzle-orm';
import type { PgColumn, PgTable, UpdateDeleteAction } from 'drizzle-orm/pg-core';
import { sqlColumnName } from '../casing';
import { addressExternalRefs, addressMaterializations } from './addressMaterialization';
import { addressMergeRelationMoves } from './addressMerges';
import { billing, billingProcessedSessions } from './billing';
import { reputationOutbox } from './reputation';
import { housingAlerts, housingDomainEvents } from './watches';
import { images } from './images';
import { fileReferenceChanges, oxyFileEvents } from './oxyFiles';
import { leasePaymentSchedule } from './leases';
import {
  moderationEnforcements,
  moderationEvents,
  moderationOutbox,
  moderationReports,
} from './moderation';
import { properties } from './properties';

/** A foreign key that is decided but not yet expressible. */
export interface DeferredForeignKey {
  readonly table: PgTable;
  readonly column: PgColumn;
  /** SQL name of the parent table, e.g. `properties`. */
  readonly parentTable: string;
  /** Column on the parent, e.g. `id`. */
  readonly parentColumn: string;
  /** Decided per relation — never left to default. */
  readonly onDelete: UpdateDeleteAction;
  /** Why that `ON DELETE`, in one line. */
  readonly reason: string;
}

/** An id-shaped column that will never carry a foreign key. */
export interface IdColumnWithoutForeignKey {
  readonly table: PgTable;
  readonly column: PgColumn;
  readonly reason: string;
}

/**
 * EMPTY — the finish line, reached in migration 0003.
 *
 * Migration 0000's six tables formed a CLOSED sub-graph, so nothing was
 * deferred. Migration 0001 opened the ledger with two entries, both on
 * `properties`: `agency_id` and `sourced_by_partner_id` were DECIDED but not
 * expressible, because `agencies` and `partners` did not exist yet. Migration
 * 0003 brought both parents and turned both entries into real `.references(…)`
 * constraints with the `ON DELETE SET NULL` recorded here — which is exactly
 * what `foreignKeys.test.ts`'s overdue check exists to force.
 *
 * It is empty rather than deleted because the mechanism outlives this migration:
 * the next table that lands ahead of its parent belongs here, and a reader
 * needs to find the shape rather than reinvent it. An entry whose parent HAS
 * landed fails the gate by name.
 */
export const DEFERRED_FOREIGN_KEYS: readonly DeferredForeignKey[] = [];

/**
 * The SQL names of columns holding an OXY ACCOUNT id.
 *
 * A column named by any of these is a reference into Oxy's user table, reached
 * over HTTP, and can never carry a local constraint. A predicate rather than
 * several hundred individual entries because the reason is identical for every
 * one of them, and repeating it would bury the entries that have a reason of
 * their own.
 *
 * Through migration 0002 this set was populated IN ADVANCE, from the names the
 * columns were expected to have — none of those names existed yet, because the
 * geo tables and `images` have no owner. Migrations 0003-0007 land every
 * remaining table, so it is now a MEASURED set rather than a predicted one, and
 * six predicted names turned out never to exist:
 *
 * | Predicted | What the schema actually has |
 * |---|---|
 * | `sender_oxy_user_id` | `RoommateRequest` names `from`/`to`, not sender/recipient |
 * | `user_oxy_user_id` | nothing; `Notification` uses `recipient_oxy_user_id` |
 * | `participant_oxy_user_id` | `Conversation` has ONE owner and no participants array |
 * | `organizer_oxy_user_id` | `EvictionCase` names its organizer `oxy_user_id` |
 * | `author_oxy_user_id` | `EvictionComment` names its author `oxy_user_id` |
 * | `partner_oxy_user_id` | `partners` names its own account `oxy_user_id` |
 *
 * They are REMOVED rather than left in place. A name in an allow-list that
 * matches nothing is indistinguishable from one that matches something, so a
 * stale entry makes the set impossible to review — and this set is the only
 * thing standing between an account column and shipping unclassified.
 *
 * `__tests__/db/foreignKeys.test.ts` asserts the predicate against a probe
 * column, so it cannot be silently broken by a change to the matching itself.
 *
 * Every name is the SQL spelling.
 */
export const OXY_ACCOUNT_COLUMN_NAMES: ReadonlySet<string> = new Set([
  // The owner of a property, lease co-tenancy, review, saved item, profile,
  // eviction case or comment, partner, billing record … — the
  // single most common column in the schema, and the one `AGENTS.md` forbids
  // accepting from a client.
  'oxy_user_id',
  // Durable team-change intents name Oxy accounts, not local rows.
  'target_account_ids',
  // Canonical company account owned by Oxy; agencies retain housing-domain references.
  'oxy_account_id',
  // `RoommateRelationship` stores its pair SORTED, so neither side has a role
  // to be named after. Listed individually because the names do not end in
  // `oxy_user_id` and no pattern would catch them.
  'oxy_user1_id',
  'oxy_user2_id',
  // `RoommateRequest`'s two sides.
  'from_oxy_user_id',
  'to_oxy_user_id',
  // `ViewingRequest` and `ExchangeRequest` name their two sides.
  'requester_oxy_user_id',
  'owner_oxy_user_id',
  'host_oxy_user_id',
  // `Reservation`'s guest half; its host is `host_oxy_user_id` above.
  'guest_oxy_user_id',
  // `Notification`'s recipient.
  'recipient_oxy_user_id',
  // `ListingReport`, `EvictionReport`, `ModerationReport`.
  'reporter_oxy_user_id',
  // `Lease` names both parties; `TenantApplication` names the applicant and the
  // landlord.
  'landlord_oxy_user_id',
  'tenant_oxy_user_id',
  'applicant_oxy_user_id',
  // `ExchangeReview`'s two sides.
  'reviewer_oxy_user_id',
  'subject_oxy_user_id',
  // The guest-points ledger's two sides (#518 §7.5). `account` is whose ledger
  // the row belongs to and `counterparty` is the other person — and they are
  // not synonyms for `requester`/`host` on the exchange request, because the
  // SAME stay produces one row on each side with the two names swapped. Folding
  // either into an existing role name would make one of the two rows lie about
  // whose balance it moves.
  'account_oxy_user_id',
  'counterparty_oxy_user_id',
  // `Lease.documents[].uploadedBy` and `Lease.terminationNotice.givenBy`.
  'uploaded_by_oxy_user_id',
  'termination_notice_given_by_oxy_user_id',
  // Who SIGNED a lease (#518 §7.4). A role, and deliberately not folded into
  // `tenant_oxy_user_id` or `landlord_oxy_user_id`: a co-tenant signs too, and
  // the lease's co-tenant set is replaced wholesale by an amendment — so the
  // signer is the one party reference that has to survive somebody being
  // removed from the contract they already signed.
  'signer_oxy_user_id',
  // Who raised a repair request. A ROLE, not a synonym for the tenancy's
  // tenant: a co-tenant can report, so folding it into `tenant_oxy_user_id`
  // would attribute their report to somebody else on the lease.
  'reported_by_oxy_user_id',
  // The rent ledger's two sides (#518 §7.2). Neither is a synonym for a party
  // on the lease: a co-tenant can declare a payment, and the confirmer is
  // whichever account actually pressed the button — which is the fact a
  // dispute turns on.
  'created_by_oxy_user_id',
  'confirmed_by_oxy_user_id',
  // Who judged an application's document (#518 §7.4). Always the landlord named
  // on the application today, and stored anyway rather than inferred: the
  // landlord on the row can change hands, and "who actually said this payslip
  // was acceptable" is the fact an argument about a tenancy turns on.
  'verified_by_oxy_user_id',
  // The eviction board's four named roles (#358). Each one is a role and not a
  // synonym for the case owner, which is why none of them can be folded into
  // `oxy_user_id`:
  //  - the timeline's ACTOR, nullable because a system event has none and stays
  //    anonymous (ADR 0003 §5.8);
  //  - an access audit row's actor, which is frequently NOT the organiser —
  //    a refused read is written against whoever tried;
  //  - the two sides of an exact-location grant;
  //  - the two sides of a supporter vouch.
  'actor_oxy_user_id',
  'added_by_oxy_user_id',
  'grantee_oxy_user_id',
  'granted_by_oxy_user_id',
  'voucher_oxy_user_id',
  'vouched_oxy_user_id',
  // `address_candidates` records WHO observed a place (#360). Nullable, because
  // the ingestion worker submits candidates with no human behind them, and that
  // absence is a different fact from any account id rather than a missing one.
  'submitted_by_oxy_user_id',
  // Whoever UNDID a merge (#360). A separate role from `actor_oxy_user_id` on
  // the same row rather than a synonym: the person who reverses a merge is
  // routinely not the person who made it, and collapsing the two would erase
  // exactly the fact an audit of a disputed merge is looking for.
  'reverted_by_oxy_user_id',
  // Whoever PROPOSED a correction to a place's identity (ADR 0001 §8.1). A third
  // role beside the two above and deliberately not merged with `actor`: a
  // proposal is a claim anybody signed in may make, while an actor is somebody
  // who applied one, and the whole point of the split is that the two are never
  // the same act.
  'proposed_by_oxy_user_id',
  // The author a delivered moderation case was bound to.
  'subject_author_oxy_user_id',
]);

/**
 * True when `column` holds an Oxy account id.
 *
 * Uses {@link sqlColumnName}, NEVER `column.name`: the latter is the TypeScript
 * PROPERTY name (`oxyUserId`), so a set of snake_case names compared against it
 * would match NOTHING — and this predicate would answer `false` for every column
 * while looking perfectly correct, letting every account column through the gate
 * unclassified. That is the exact vacuous-check shape `db/casing.ts` documents,
 * and it is why the test exercises this function against a probe column whose
 * property name and SQL name differ.
 */
export function isOxyAccountColumn(column: PgColumn): boolean {
  return OXY_ACCOUNT_COLUMN_NAMES.has(sqlColumnName(column));
}

/**
 * Every id-shaped column that is NOT an Oxy account id and still carries no
 * foreign key. Each has its own reason; none of them is "we forgot".
 */
export const ID_COLUMNS_WITHOUT_FOREIGN_KEY: readonly IdColumnWithoutForeignKey[] = [
  {
    table: reputationOutbox,
    column: reputationOutbox.ruleId,
    reason: "A key of CrowdSource's catalog, which lives in that service's code.",
  },
  {
    table: reputationOutbox,
    column: reputationOutbox.caseId,
    reason: "The CrowdSource case behind a deduction. A foreign service's key.",
  },
  {
    table: reputationOutbox,
    column: reputationOutbox.decisionId,
    reason: "The CrowdSource decision behind a deduction. A foreign service's key.",
  },
  {
    table: reputationOutbox,
    column: reputationOutbox.restoresId,
    reason:
      'The id CrowdSource knows the deduction being given back by. It must survive ' +
      'the sweep of that row, so it is a value and not a reference.',
  },
  {
    table: images,
    column: images.entityId,
    reason:
      'Polymorphic by `entity_type` across five nouns — a `properties.id`, ' +
      '`cities.id`, `regions.id`, `countries.id` or `profiles.id`. A single ' +
      'column cannot reference five tables, so this is permanent rather than ' +
      'deferred: it does not become expressible when the missing tables land. ' +
      'Every read is ' +
      'already scoped by the `(entity_type, entity_id)` PAIR rather than by the ' +
      'id alone — which is the index this table carries and the reason a ' +
      'dangling id costs nothing beyond returning no rows.',
  },
  {
    table: properties,
    column: properties.externalContactAgencySourceId,
    reason:
      'Stable advertiser identifier owned by the source portal, scoped by properties.source. ' +
      'It is provenance for the Oxy external organization mapping, not a local agency ' +
      'row ID; no foreign key can span that provider or the canonical identity service.',
  },
  {
    table: properties,
    column: properties.sourceId,
    reason:
      "Not an id INTO anything — it is the PORTAL's own identifier for the " +
      "ad (Idealista's listing number, Otodom's slug id), and the only " +
      'reason it ends in `_id` is that the wire names it `sourceId`. It is half ' +
      'of the `(source, source_id)` dedup key and references no table here or ' +
      'anywhere else. Listed rather than renamed because the name is what ' +
      'every provider plugin and the whole ingest path already call it.',
  },
  {
    table: properties,
    column: properties.moderationRestrictedByDecisionId,
    reason:
      "A CrowdSource decision-revision id — a foreign SERVICE's primary key, " +
      'the same class as `oxy_user_id` but from a different service, so the ' +
      '`isOxyAccountColumn` predicate does not (and must not) cover it. ' +
      'Audit-only: nothing joins on it, and CrowdSource is switched off in ' +
      'production entirely (`CROWDSOURCE_ENABLED` is absent from both SSM and ' +
      'the live task definition), so every row holds NULL today.',
  },
  {
    table: moderationReports,
    column: moderationReports.reportedId,
    reason:
      'Polymorphic by `reported_type` across three nouns — a `properties.id`, ' +
      '`reviews.id` or `eviction_cases.id` — so a single column cannot ' +
      'reference it, the same permanent case as `images.entity_id`. A SECOND ' +
      'reason makes it permanent even if the polymorphism went away: this row ' +
      'must OUTLIVE the object it names. `listing_reports` and ' +
      '`eviction_reports` both CASCADE away with their subject, and this is the ' +
      'table that keeps what was delivered to CrowdSource and decided about a ' +
      'listing after the expiry sweep reaped the ad.',
  },
  {
    table: moderationReports,
    column: moderationReports.crowdSourceReportId,
    reason:
      "CrowdSource's own id for the report it accepted — a foreign SERVICE's " +
      'primary key, the same class as `oxy_user_id` but from a different ' +
      'service, which is why `isOxyAccountColumn` does not (and must not) ' +
      'cover it.',
  },
  {
    table: moderationReports,
    column: moderationReports.crowdSourceCaseId,
    reason:
      'The CrowdSource case this report was filed into or merged with. A ' +
      "foreign service's key, and one Homiio does not control: CrowdSource " +
      'decides when two reports become one case.',
  },
  {
    table: moderationReports,
    column: moderationReports.decisionId,
    reason:
      'A CACHE of a published CrowdSource decision, overwritten by a later ' +
      "revision and never edited in place. A foreign service's key, and " +
      'deliberately not a reference to `moderation_enforcements` either — that ' +
      'table records what HOMIIO did, which is a different fact with a ' +
      'different lifecycle.',
  },
  {
    table: moderationOutbox,
    column: moderationOutbox.eventId,
    reason:
      'The inbound webhook event, and the ONE id-shaped column in this schema ' +
      'left unconstrained by REFUSAL rather than by impossibility. ' +
      '`moderation_events` is under its own expiry sweep with the same 90-day ' +
      'retention as this table, and two independent sweeps have no ordering ' +
      'between them: CASCADE would let the event sweep delete unprocessed ' +
      'decision work, RESTRICT would make the event sweep fail on its first ' +
      "batch. Either way one table's housekeeping would decide the other's " +
      'correctness. The pairing survives without a constraint because ' +
      "`decisionApplyEventId` derives this row's own primary key from it.",
  },
  {
    table: moderationOutbox,
    column: moderationOutbox.caseId,
    reason: "The CrowdSource case a decision belongs to — a foreign service's key.",
  },
  {
    table: moderationEvents,
    column: moderationEvents.caseId,
    reason:
      'The CrowdSource case, as the delivered event names it. A foreign ' +
      "service's key, and this table is a DEDUPE store plus an audit trail — " +
      'it deliberately records what ARRIVED rather than what Homiio could ' +
      'resolve.',
  },
  {
    table: moderationEnforcements,
    column: moderationEnforcements.decisionId,
    reason:
      "The CrowdSource decision this action answered. A foreign service's key, " +
      'and two thirds of the idempotency key `UNIQUE(decision_id, ' +
      'decision_revision, action)` — which is why it must not become a Homiio ' +
      'primary key either: an id from a service whose key space Homiio does not ' +
      'own cannot be one.',
  },
  {
    table: moderationEnforcements,
    column: moderationEnforcements.caseId,
    reason: "The CrowdSource case — a foreign service's key.",
  },
  {
    table: moderationEnforcements,
    column: moderationEnforcements.subjectId,
    reason:
      "Polymorphic by `subject_type` across Homiio's own nouns (`property`, " +
      '`review`), so one column cannot reference it — and, like ' +
      '`moderation_reports.reported_id`, the row is the durable record of what ' +
      'was done and must outlive the object it names.',
  },
  {
    table: billing,
    column: billing.plusStripeSubscriptionId,
    reason:
      "Stripe's subscription id. A foreign service's key, and one whose key " +
      'SPACE differs between test and live mode — which is why it is a plain ' +
      'indexed column and must never become part of a Homiio key.',
  },
  {
    table: billing,
    column: billing.founderStripeSubscriptionId,
    reason:
      "Stripe's id for the Founder supporter subscription — the same foreign " +
      'key space as `billing.plus_stripe_subscription_id`, for the second ' +
      'subscription an account can hold.',
  },
  {
    table: billingProcessedSessions,
    column: billingProcessedSessions.sessionId,
    reason:
      "Stripe's Checkout session id — a foreign service's key, same class as " +
      "`billing.plus_stripe_subscription_id`. It is half of this table's " +
      'unique key rather than a reference into anything: the row exists to ' +
      'record that a session was already credited, so its value is meaningful ' +
      'even after Stripe has forgotten the session.',
  },
  {
    table: leasePaymentSchedule,
    column: leasePaymentSchedule.transactionId,
    reason:
      "The payment processor's own reference for a recorded rent payment. A " +
      "foreign service's key, written by `recordPayment` from whatever the " +
      'processor returned, and never resolved against anything in this schema.',
  },
  {
    table: housingDomainEvents,
    column: housingDomainEvents.subjectId,
    reason:
      'Polymorphic by `subject_type` across four nouns — a `properties.id`, ' +
      '`addresses.id`, `eviction_cases.id` or `reviews.id` — so a single ' +
      'column cannot reference it, the same permanent case as ' +
      '`images.entity_id`. A SECOND reason makes it permanent even if the ' +
      'polymorphism went away: this row must OUTLIVE its subject. The whole ' +
      'point of a `listing_removed` event is that the listing is gone, and a ' +
      'cascade would delete the record of the thing having happened at the ' +
      'exact moment it happened.',
  },
  {
    table: housingAlerts,
    column: housingAlerts.subjectId,
    reason:
      'The same polymorphic subject as `housing_domain_events.subject_id`, ' +
      'copied onto the alert on purpose rather than reached through the event. ' +
      'The event EXPIRES on its own 90-day retention (`db/expiry.ts`) and the ' +
      'alert does not, so an alert that could only name its subject through ' +
      '`event_id` would become a history entry saying "something changed" the ' +
      'day the sweep ran. It is also what the cooldown unique index is keyed ' +
      'on, which a nullable reference through another table could not be.',
  },
  {
    table: addressExternalRefs,
    column: addressExternalRefs.externalId,
    reason:
      "A PROVIDER's own id for a place — a portal's building id, an OSM ref, " +
      'a cadastral value — so there is nothing in this schema for it to ' +
      'reference, the same class as `properties.source_id`. It is half of this ' +
      'table\'s unique key rather than a pointer: the row exists to say "that ' +
      'provider calls this place X", and ADR 0001 §3.4 is explicit that an ' +
      'external identifier is an ATTRIBUTE and never identity, so a constraint ' +
      'here would be asserting the opposite of the decision.',
  },
  {
    table: addressMergeRelationMoves,
    column: addressMergeRelationMoves.relationRowId,
    reason:
      'The primary key of a row in whichever relation the merge touched — a ' +
      '`properties.id` today, a `reviews.id`, an `addresses.id`, a ' +
      '`housing_domain_events.id` — so it is polymorphic across EVERY table ' +
      'that can point at an address, and the set is derived rather than fixed ' +
      '(`db/addresses/addressRelations.ts`). One column cannot reference all of ' +
      'them, the same permanent case as `images.entity_id`. `relation_table` ' +
      'beside it names which one, and the revert validates both against the ' +
      'registry before replaying anything.',
  },
  {
    table: addressMaterializations,
    column: addressMaterializations.candidateId,
    reason:
      'The `address_candidates` row this materialization consumed, referenced ' +
      'by value because the two are under INDEPENDENT expiry regimes and two ' +
      'sweeps have no ordering between them — the same refusal, for the same ' +
      'reason, as `moderation_outbox.event_id`. CASCADE would let the candidate ' +
      'sweep delete the audit trail a merge depends on; RESTRICT would make the ' +
      'candidate sweep fail against every materialized candidate, i.e. all the ' +
      'successful ones. Nothing is lost by the absence: every fact an audit ' +
      'reads is copied onto this row by value at materialization time.',
  },
  {
    table: addressMaterializations,
    column: addressMaterializations.durableActionRef,
    reason:
      'Polymorphic by `durable_action` across a listing, a review, an eviction ' +
      'case and a correction, so one column cannot reference it — the ' +
      'permanent case `images.entity_id` and `housing_domain_events.subject_id` ' +
      'already carry. It must also OUTLIVE its subject: a listing is ' +
      'hard-deleted by the expiry sweep, and the record that materializing a ' +
      'place was authorised by that listing is exactly what a later merge audit ' +
      'needs after the advertisement is gone.',
  },
  {
    table: images,
    column: images.oxyFileId,
    reason:
      "An Oxy Files id — a foreign SERVICE's key (ADR 0043), the same class as " +
      '`oxy_user_id` but a file rather than an account. Oxy owns the file and ' +
      'tells Homiio when it is trashed, blocked or deleted (file events), which ' +
      'is what a foreign key would otherwise have enforced.',
  },
  {
    table: fileReferenceChanges,
    column: fileReferenceChanges.oxyFileId,
    reason:
      'The Oxy file of a pending reference change. Deliberately no key into ' +
      '`images`: the pair must survive the images row whose deletion created ' +
      'it, or the removal it exists to deliver would be lost with it.',
  },
  {
    table: fileReferenceChanges,
    column: fileReferenceChanges.entityId,
    reason:
      'Polymorphic by `entity_type` (a `properties.id`, `cities.id`, ' +
      '`regions.id` or `eviction_cases.id`), and it must OUTLIVE the entity: ' +
      'a listing deleted by the expiry sweep is exactly the change whose ' +
      'removal this row carries to Oxy.',
  },
  {
    table: oxyFileEvents,
    column: oxyFileEvents.oxyFileId,
    reason:
      "The Oxy file an applied event was about — Oxy's key, and the event " +
      'outlives any images row it touched (the row may be deleted by the event).',
  },
];

/**
 * Every `*_id`-shaped column in a table, by SQL name.
 *
 * Deliberately matches on the SQL name (via {@link sqlColumnName}) rather than
 * the property name, for the reason spelled out on {@link isOxyAccountColumn} —
 * `endsWith('_id')` against `coverImageId` is `false`, so the property-name
 * version of this function would return an empty list for every table and the
 * gate built on it would pass over nothing.
 */
export function idShapedColumns(table: PgTable): PgColumn[] {
  return Object.values(getTableColumns(table)).filter((column) => {
    const name = sqlColumnName(column);
    return name === 'id' ? false : name.endsWith('_id') || name.endsWith('_ids');
  });
}

/** A stable `table.column` label, for a test failure message. */
export function columnLabel(column: PgColumn): string {
  return `${getTableName(column.table)}.${sqlColumnName(column)}`;
}
