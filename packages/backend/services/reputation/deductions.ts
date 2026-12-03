/**
 * What a jury decision about Homiio content means for its author's reputation.
 *
 * A deduction needs a FINAL decision that found a violation and attributed it to
 * the author. Which jury is large enough, and whether the person was bound to
 * Homiio before the action, are CrowdSource's checks; they are not repeated here.
 *
 * `CROWDSOURCE_ENFORCEMENT_MODE` does not gate this: that switch decides what
 * Homiio does to its own listings and reviews.
 */

import type { Decision } from '@crowdsource.you/contracts';
import type { ModerationReportRow } from '../../db/moderation/moderationReportRepository';
import type { DatabaseOrTransaction } from '../../db/postgres';
import {
  cancelPendingReputationOutbox,
  enqueueReputationOutbox,
  lockReputationOutboxByCase,
} from '../../db/reputation/reputationOutboxRepository';

const RULE_BY_SEVERITY = {
  low: 'content_breach_minor',
  medium: 'content_breach_minor',
  high: 'content_breach_serious',
  critical: 'content_breach_very_serious',
} as const;

type Severity = keyof typeof RULE_BY_SEVERITY;

const SEVERITY_ORDER: readonly Severity[] = ['critical', 'high', 'medium', 'low'];

/** The rule the decision supports against the author, if it supports one. */
function breachRule(decision: Decision) {
  if (decision.outcome !== 'violation') return undefined;
  const confirmed = new Set<string>(
    decision.findings
      .filter((finding) => finding.attribution === 'author')
      .map((finding) => finding.severity),
  );
  const worst = SEVERITY_ORDER.find((severity) => confirmed.has(severity));
  return worst && RULE_BY_SEVERITY[worst];
}

/**
 * Queue what this revision changes: a new deduction, or giving an earlier one
 * back. `reports` are the case's reports, locked by the same transaction.
 */
export async function queueDecisionReputation(
  input: {
    readonly decision: Decision;
    readonly caseId: string;
    readonly reports: readonly ModerationReportRow[];
  },
  tx: DatabaseOrTransaction,
): Promise<void> {
  const { decision, caseId, reports } = input;
  // Only a published answer moves anything; a provisional one may still change.
  if (decision.status !== 'final' && decision.status !== 'corrected') return;

  const rows = await lockReputationOutboxByCase(caseId, tx);
  if (rows.some((row) => (row.decisionRevision ?? 0) > decision.revision)) return;

  const ruleId = breachRule(decision);
  const author = reports.find((report) => report.subjectAuthorOxyUserId)?.subjectAuthorOxyUserId;
  const earlier = rows.filter(
    (row) => row.kind === 'award' && (row.decisionRevision ?? 0) < decision.revision,
  );

  // An unsent deduction of an older revision is withdrawn either way.
  await cancelPendingReputationOutbox(
    earlier.map((row) => row.id),
    `superseded by revision ${decision.revision}`,
    tx,
  );

  if (ruleId && author) {
    // CrowdSource replaces the older revision's effect when this one lands, and
    // refuses a deduction from anything but a `final` decision.
    if (decision.status !== 'final') return;
    await enqueueReputationOutbox(
      {
        dedupeKey: `breach:${decision.id}:${author}`,
        kind: 'award',
        ruleId,
        oxyUserId: author,
        evidenceKind: 'jury_decision',
        evidenceReference: decision.id,
        caseId,
        decisionId: decision.id,
        decisionRevision: decision.revision,
        occurredAt: new Date(decision.publishedAt),
      },
      tx,
    );
    return;
  }

  // Overturned: give back whatever may have reached CrowdSource.
  for (const row of earlier) {
    const mayBeRecorded =
      row.status === 'delivered' || row.status === 'processing' || row.attempts > 0;
    if (!mayBeRecorded) continue;
    await enqueueReputationOutbox(
      {
        dedupeKey: `restore:${row.id}`,
        kind: 'restoration',
        ruleId: row.ruleId,
        oxyUserId: row.oxyUserId,
        evidenceKind: 'jury_decision',
        evidenceReference: decision.id,
        caseId,
        decisionId: decision.id,
        decisionRevision: decision.revision,
        restoresId: row.id,
        occurredAt: new Date(decision.publishedAt),
      },
      tx,
    );
  }
}
