/**
 * What a decision does to its author's reputation, against the REAL Postgres:
 * the author the delivered envelope named, the severity's rule, and what a later
 * revision withdraws or gives back.
 */

import { eq } from 'drizzle-orm';
import { uuidv7 } from '@oxy.so/db';
import type { Decision } from '@crowdsource.you/contracts';
import { decisionFixture } from '@crowdsource.you/core/testing';
import { ModerationReportedType } from '@homiio/shared-types';

import { getDb } from '../../db/postgres';
import {
  moderationEnforcements,
  moderationOutbox,
  moderationReports,
  reputationOutbox,
} from '../../db/schema';
import * as crowdSourceClient from '../../services/moderation/crowdSourceClient';
import { applyDecisionOutboxEvent } from '../../services/moderation/ModerationDecisionWorker';
import { deliverReportOutboxEvent } from '../../services/moderation/ModerationDeliveryWorker';
import {
  createModerationReport,
  withReportIntakeTransaction,
} from '../../services/moderation/ReportIntakeService';
import { resetGeoTables, seedListingWithGeo } from '../helpers/postgresGeoFixtures';

const AUTHOR = 'oxy-rep-listing-author';

/** A listing reported and delivered, so the report carries what the envelope bound. */
async function deliveredCase(): Promise<string> {
  const caseId = `case_${uuidv7()}`;
  const { propertyId } = await seedListingWithGeo({
    countryCode: 'RD',
    overrides: { oxyUserId: AUTHOR, status: 'published' },
  });
  const { report } = await withReportIntakeTransaction((tx) =>
    createModerationReport(
      {
        reportedType: ModerationReportedType.PROPERTY,
        reportedId: propertyId,
        reporter: `oxy-${uuidv7()}`,
        reason: 'scam',
      },
      tx,
    ),
  );
  const spy = jest.spyOn(crowdSourceClient, 'getCrowdSourceClient').mockReturnValue({
    reports: {
      create: async () => ({ reportId: 'rpt_1', caseId, status: 'received', merged: false }),
    },
  } as unknown as ReturnType<typeof crowdSourceClient.getCrowdSourceClient>);
  await deliverReportOutboxEvent({
    id: 'evt',
    kind: 'report.submit',
    payload: { reportId: report.id },
    attempts: 1,
    availableAt: new Date(),
    expiresAt: new Date(Date.now() + 60_000),
    createdAt: new Date(),
  });
  spy.mockRestore();
  return caseId;
}

async function apply(decision: Decision): Promise<void> {
  await applyDecisionOutboxEvent({
    id: `evt_${decision.id}`,
    kind: 'decision.apply',
    payload: { caseId: decision.caseId, decision },
    attempts: 1,
    availableAt: new Date(),
    expiresAt: new Date(Date.now() + 60_000),
    createdAt: new Date(),
  });
}

function violation(caseId: string, severity: string, revision = 1): Decision {
  const base = decisionFixture({
    id: `dec_${revision}_${caseId}`,
    caseId,
    revision,
    ...(revision === 1 ? {} : { supersedesDecisionId: `dec_${revision - 1}_${caseId}` }),
  });
  return {
    ...base,
    findings: base.findings.map((finding) => ({ ...finding, severity })),
  } as Decision;
}

const cleared = (caseId: string, revision: number) =>
  decisionFixture({
    id: `dec_${revision}_${caseId}`,
    caseId,
    revision,
    outcome: 'no_violation',
    supersedesDecisionId: `dec_${revision - 1}_${caseId}`,
  });

const queued = () => getDb().select().from(reputationOutbox).orderBy(reputationOutbox.createdAt);

async function reset(): Promise<void> {
  const db = getDb();
  await db.delete(reputationOutbox);
  await db.delete(moderationOutbox);
  await db.delete(moderationReports);
  await db.delete(moderationEnforcements);
  await resetGeoTables();
}

beforeEach(reset);
afterAll(reset);

describe('a deduction', () => {
  it('remembers the author the case envelope named', async () => {
    const caseId = await deliveredCase();
    const [report] = await getDb()
      .select()
      .from(moderationReports)
      .where(eq(moderationReports.crowdSourceCaseId, caseId));
    expect(report.subjectAuthorOxyUserId).toBe(AUTHOR);
  });

  it.each([
    ['low', 'content_breach_minor'],
    ['medium', 'content_breach_minor'],
    ['high', 'content_breach_serious'],
    ['critical', 'content_breach_very_serious'],
  ])('queues a %s violation as %s, once', async (severity, ruleId) => {
    const caseId = await deliveredCase();
    const decision = violation(caseId, severity);
    await apply(decision);
    await apply(decision);

    const rows = await queued();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: 'award',
      ruleId,
      oxyUserId: AUTHOR,
      actorOxyUserId: null,
      evidenceKind: 'jury_decision',
      evidenceReference: decision.id,
      decisionId: decision.id,
      caseId,
    });
  });

  it('queues nothing for a provisional or unattributed decision', async () => {
    const caseId = await deliveredCase();
    const base = violation(caseId, 'high');
    await apply({ ...base, status: 'provisional' });
    await apply({
      ...base,
      id: 'dec_unattributed',
      findings: base.findings.map((finding) => ({ ...finding, attribution: undefined })),
    } as Decision);
    expect(await queued()).toHaveLength(0);
  });

  it('withdraws an unsent deduction when it is overturned, sending nothing', async () => {
    const caseId = await deliveredCase();
    await apply(violation(caseId, 'high'));
    await apply(cleared(caseId, 2));
    const rows = await queued();
    expect(rows.map((row) => [row.kind, row.status])).toEqual([['award', 'cancelled']]);
  });

  it('gives back a deduction that was delivered, naming its id', async () => {
    const caseId = await deliveredCase();
    await apply(violation(caseId, 'high'));
    const [sent] = await queued();
    await getDb()
      .update(reputationOutbox)
      .set({ status: 'delivered', attempts: 1, settledAt: new Date() });

    await apply(cleared(caseId, 2));
    await apply(cleared(caseId, 2));

    const restorations = (await queued()).filter((row) => row.kind === 'restoration');
    expect(restorations).toHaveLength(1);
    expect(restorations[0]).toMatchObject({ restoresId: sent.id, oxyUserId: AUTHOR });
  });

  it('ignores a revision older than one already applied', async () => {
    const caseId = await deliveredCase();
    await apply(cleared(caseId, 2));
    await apply(violation(caseId, 'high', 1));
    expect(await queued()).toHaveLength(0);
  });
});
