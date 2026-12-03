/**
 * What the reputation dispatcher does with each answer, against the REAL
 * Postgres queue: nothing unsent is ever dropped, only a payload CrowdSource
 * can never accept is settled as refused, and 429/503 stop the batch.
 */

import { CrowdSourceApiError } from '@crowdsource.you/core';
import { eq } from 'drizzle-orm';

import { getDb } from '../../db/postgres';
import {
  enqueueReputationOutbox,
  type ReputationOutboxInput,
} from '../../db/reputation/reputationOutboxRepository';
import { reputationOutbox } from '../../db/schema';
import { createReputationDispatcher } from '../../services/reputation/dispatcher';

const SERVED = { version: 5, rules: [{ ruleId: 'content_published' }] };

const refusal = (status: number) =>
  new CrowdSourceApiError({ status, code: 'internal_error', message: `answered ${status}` });

function fake() {
  return {
    rules: jest.fn(async () => SERVED),
    report: jest.fn(async (_event: unknown) => ({})),
    restore: jest.fn(async (_restoration: unknown) => ({})),
  };
}

let clock = Date.now();

function dispatcherFor(reputation: ReturnType<typeof fake>) {
  return createReputationDispatcher({
    reputation: () => reputation as never,
    now: () => new Date(clock),
  });
}

async function queue(overrides: Partial<ReputationOutboxInput> = {}): Promise<void> {
  const dedupeKey = overrides.dedupeKey ?? `test:${Math.random()}`;
  await getDb().transaction((tx) =>
    enqueueReputationOutbox(
      {
        dedupeKey,
        kind: 'award',
        ruleId: 'content_published',
        oxyUserId: 'oxy-rep-subject',
        evidenceKind: 'signed_event',
        occurredAt: new Date(),
        ...overrides,
      },
      tx,
    ),
  );
}

const rows = () => getDb().select().from(reputationOutbox).orderBy(reputationOutbox.createdAt);

beforeEach(async () => {
  await getDb().delete(reputationOutbox);
  clock = Date.now() + 1_000;
});

afterAll(async () => {
  await getDb().delete(reputationOutbox);
});

describe('reputation dispatcher', () => {
  it('sends the action and its evidence, never a value', async () => {
    const reputation = fake();
    await queue();
    expect(await dispatcherFor(reputation).dispatch(10)).toBe(1);

    const [row] = await rows();
    expect(reputation.report).toHaveBeenCalledWith({
      userId: 'oxy-rep-subject',
      ruleId: 'content_published',
      sourceEventId: row.id,
      evidence: { kind: 'signed_event', reference: row.id },
    });
    expect(row).toMatchObject({ status: 'delivered', attempts: 1 });
    expect(row.settledAt).not.toBeNull();
  });

  it('holds a rule the catalog in force does not serve, without sending it', async () => {
    const reputation = fake();
    await queue({ ruleId: 'agreement_formalized' });
    await dispatcherFor(reputation).dispatch(10);

    expect(reputation.report).not.toHaveBeenCalled();
    const [row] = await rows();
    expect(row).toMatchObject({ status: 'pending', attempts: 0 });
    expect(row.availableAt.getTime()).toBeGreaterThan(clock);
  });

  it.each([503, 429])('keeps the row on %s, stops the batch and pauses', async (status) => {
    const reputation = fake();
    reputation.report.mockRejectedValue(refusal(status));
    await queue();
    await queue();
    const dispatcher = dispatcherFor(reputation);
    await dispatcher.dispatch(10);
    await dispatcher.dispatch(10);

    expect(reputation.report).toHaveBeenCalledTimes(1);
    expect((await rows()).map((row) => row.status)).toEqual(['pending', 'pending']);
  });

  it('never gives up on a retryable failure', async () => {
    const reputation = fake();
    reputation.report.mockRejectedValue(refusal(503));
    await queue();
    const dispatcher = dispatcherFor(reputation);
    for (let attempt = 0; attempt < 40; attempt += 1) {
      clock += 24 * 60 * 60 * 1000;
      await dispatcher.dispatch(1);
    }
    const [row] = await rows();
    expect(row).toMatchObject({ status: 'pending', attempts: 40, settledAt: null });
  });

  it.each([403, 401])('keeps the row on %s, which configuration can fix', async (status) => {
    const reputation = fake();
    reputation.report.mockRejectedValue(refusal(status));
    await queue();
    await dispatcherFor(reputation).dispatch(10);
    expect((await rows())[0].status).toBe('pending');
  });

  it.each([400, 409, 422])('settles a %s as refused and carries on', async (status) => {
    const reputation = fake();
    reputation.report.mockRejectedValueOnce(refusal(status));
    await queue();
    await queue();
    await dispatcherFor(reputation).dispatch(10);
    expect((await rows()).map((row) => row.status).sort()).toEqual(['delivered', 'rejected']);
  });

  it('keeps everything and pauses when the catalog cannot be read', async () => {
    const reputation = fake();
    reputation.rules.mockRejectedValue(refusal(503));
    await queue();
    await queue();
    await dispatcherFor(reputation).dispatch(10);
    expect(reputation.rules).toHaveBeenCalledTimes(1);
    expect((await rows()).map((row) => [row.status, row.attempts])).toEqual([
      ['pending', 0],
      ['pending', 0],
    ]);
  });

  it('restores only after the deduction it gives back has been settled', async () => {
    const reputation = fake();
    await queue({ dedupeKey: 'deduction' });
    const [deduction] = await rows();
    await queue({ kind: 'restoration', restoresId: deduction.id });
    // Another task holds the deduction: the restoration must wait for it.
    await getDb()
      .update(reputationOutbox)
      .set({ status: 'processing', leaseOwner: 'other', leaseUntil: new Date(clock + 60_000) })
      .where(eq(reputationOutbox.id, deduction.id));

    const dispatcher = dispatcherFor(reputation);
    await dispatcher.dispatch(10);
    expect(reputation.restore).not.toHaveBeenCalled();

    clock += 3 * 60_000;
    await dispatcher.dispatch(10);
    clock += 3 * 60_000;
    await dispatcher.dispatch(10);
    expect(reputation.restore).toHaveBeenCalledWith({
      sourceEventId: deduction.id,
      reason: 'decision_overturned',
    });
  });

  it('settles a restoration of a deduction CrowdSource never recorded', async () => {
    const reputation = fake();
    reputation.restore.mockRejectedValue(refusal(404));
    await queue({ kind: 'restoration', restoresId: 'never-recorded' });
    await dispatcherFor(reputation).dispatch(10);
    expect((await rows())[0].status).toBe('rejected');
  });
});
