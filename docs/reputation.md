# Reputation: what Homiio reports to CrowdSource

CrowdSource is the one reputation system. Its catalog, prices, caps, juries and legal gates are described in [CrowdSource's reputation docs](https://github.com/OxyHQ/CrowdSource/tree/main/docs/reputation). This page says what Homiio sends. Homiio sends the generic action and its evidence, never a value, and reads no reputation.

Reputation is switched off at CrowdSource, so writes answer `503` and queue. Homiio never switches it on. Everything that talks to CrowdSource is behind the existing `CROWDSOURCE_ENABLED`; where that is off, reports queue and nothing is sent or bound.

## Identity binding

`services/reputation/identityBinding.ts`. With a person's first authenticated request, Homiio calls `reputation.bindIdentity` with their own session token, in the background. Service tokens, services acting for somebody, a person operating another account and the MCP lanes never bind. The token stays in process memory: it is never stored or logged. A deduction is only accepted for an action that came after the binding.

## Awards

| Homiio action | Rule | Evidence |
| --- | --- | --- |
| A lease becomes active because every party signed | `agreement_formalized` for each side, naming the other | `signed_event`, with the digest of the signed terms |
| An address review is published | `content_published` | `signed_event` |
| A home-exchange review is published | `content_published` | `signed_event` |

Both sides of a lease report; CrowdSource applies its own pair cap. A lease is not reported when one account is on both sides, or when its signatures cover different terms.

Not reported:

- `agreement_fulfilled` and `agreement_fulfilled_clean`: Homiio has no event that completes or expires a lease, or records a move-out.
- Home-exchange confirmation and completion: there are no signed terms, and completion is one party's own word.
- Reservations (purchases) and anything about eviction cases.

Nothing before this was deployed is backfilled.

## Deductions

`services/reputation/deductions.ts`. A `final` decision that finds a violation attributed to the author of a reported listing or review queues, by the worst severity: `low` or `medium` as `content_breach_minor`, `high` as `content_breach_serious`, `critical` as `content_breach_very_serious`. The author is the one the delivered case envelope bound (`moderation_reports.subject_author_oxy_user_id`), so deleting the content later changes nothing; listings with no Oxy author have none.

A later revision withdraws an unsent deduction. When a later `final` revision no longer supports one that may have been recorded, it is given back with `reputation.restore`. `CROWDSOURCE_ENFORCEMENT_MODE` does not apply: it governs what Homiio does to its own content.

## Delivery

`reputation_outbox`, written in the transaction of the action it describes and drained by `services/reputation/dispatcher.ts`.

- A rule the catalog in force does not serve is held and not sent.
- `400`, `409`, `413` and `422` settle a row as `rejected` and are logged; so does a `404` on a restoration.
- Anything else keeps the row, with no attempt ceiling, on Homiio's own backoff. `429` and `503` also pause the whole queue.
- Unsent rows are never swept. Settled rows are swept after 400 days.

## Privacy and open points

The `sourceEventId` and evidence reference CrowdSource receives are random ids that only Homiio can resolve, so it is not told which review (which may be pseudonymous, [ADR 0003](./adr/0003-privacy-verification-publication.md) §5.2) or lease an award is for. The time a report arrives can still be compared with public timestamps.

To decide before scoring is activated:

- **Retroactivity.** A report carries no date, so a row held for months is priced by the catalog in force when it is delivered, while catalog v5 is announced as never retroactive. Every row keeps `occurred_at`; no cut-off is applied.
- **Account deletion.** Homiio has no account-deletion path, so queued rows are not erased when an Oxy account is deleted.
