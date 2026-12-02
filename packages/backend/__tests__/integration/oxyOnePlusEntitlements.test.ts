/**
 * Homiio Plus from TWO sources: Oxy's product-access ledger (an Oxy One plan
 * includes Plus) and Homiio's own Stripe subscription. Entitled when either
 * grants; the ledger fails closed; nothing a client sends can grant it.
 *
 * Driven through the real profile router and domain against the real Postgres;
 * Oxy's ledger is the in-memory fake (`helpers/fakeProductAccessLedger.ts`),
 * which answers in Oxy's own contract so the real parsing and attribution
 * checks run.
 */

import express, { type Express } from 'express';
import request from 'supertest';
import { uuidv7 } from '@oxy.so/db';

import { consumeFileCredit, readFileEntitlement } from '../../domain/entitlements';
import { creditCheckoutSession, findBillingByOxyUserId } from '../../db/billing/billingRepository';
import { getDb } from '../../db/postgres';
import { billing } from '../../db/schema';
import profilesRouter from '../../routes/profiles';
import { setLedgerReadForTests } from '../../services/productAccess/ledgerSeam';
import {
  PLUS_DENIED_TTL_MS,
  PLUS_GRANTED_TTL_MS,
  resetLedgerPlusCacheForTests,
} from '../../services/productAccess/homiioPlus';
import { fakeProductAccessLedger as ledger } from '../helpers/fakeProductAccessLedger';

function buildApp(oxyUserId: string | null): Express {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    if (oxyUserId) (req as unknown as { user: { id: string } }).user = { id: oxyUserId };
    next();
  });
  app.use('/profiles', profilesRouter());
  return app;
}

const account = (): string => `oxy-${uuidv7()}`;
const stripeId = (prefix: string): string => `${prefix}_${uuidv7().replace(/-/g, '')}`;
const ENTITLEMENTS = '/profiles/me/entitlements';
const CONSUME = '/profiles/me/entitlements/consume-file-credit';

let now = 1_800_000_000_000;
beforeEach(async () => {
  now = 1_800_000_000_000;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  ledger.reset();
  resetLedgerPlusCacheForTests();
  await getDb().delete(billing);
});
afterEach(() => jest.restoreAllMocks());

describe('Oxy One grants Homiio Plus', () => {
  it('reads the homiio:plus capability for the signed-in account, as that account', async () => {
    const oxyUserId = account();
    ledger.grant(oxyUserId);

    const res = await request(buildApp(oxyUserId)).get(ENTITLEMENTS);

    expect(res.status).toBe(200);
    expect(res.body.entitlements.plusActive).toBe(true);
    expect(ledger.reads).toHaveLength(1);
    expect(ledger.reads[0]?.path).toBe(
      `/v1/products/homiio/access/${encodeURIComponent(oxyUserId)}/service-grants`,
    );
    expect(ledger.reads[0]?.actingFor).toEqual({ accountId: oxyUserId });
  });

  it('keeps the wire shape and creates no billing row for an Oxy One member', async () => {
    const oxyUserId = account();
    ledger.grant(oxyUserId);

    const res = await request(buildApp(oxyUserId)).get(ENTITLEMENTS);

    expect(res.body.entitlements).toEqual({
      plusActive: true,
      fileCredits: 0,
      founderSupporter: false,
      processedSessions: [],
    });
    expect(await findBillingByOxyUserId(oxyUserId)).toBeNull();
  });

  it('makes files free without spending a credit or creating a row', async () => {
    const oxyUserId = account();
    ledger.grant(oxyUserId);

    expect(await readFileEntitlement(oxyUserId)).toEqual({
      available: true,
      plusActive: true,
      fileCredits: 0,
      consumesCredit: false,
    });
    const res = await request(buildApp(oxyUserId)).post(CONSUME);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, remaining: 'unlimited', consumed: false });
    expect(await findBillingByOxyUserId(oxyUserId)).toBeNull();
  });

  it('does not touch the purchased credits of a member', async () => {
    const oxyUserId = account();
    await creditCheckoutSession({ oxyUserId, sessionId: stripeId('cs'), product: 'file' });
    ledger.grant(oxyUserId);

    await consumeFileCredit(oxyUserId);

    expect((await findBillingByOxyUserId(oxyUserId))?.fileCredits).toBe(1);
  });

  it('passes the operator through when the session operates the account', async () => {
    const owner = account();
    const operator = account();
    ledger.grant(owner);

    expect(
      (await readFileEntitlement(owner, { accountId: owner, requesterAccountId: operator }))
        .plusActive,
    ).toBe(true);
    expect(ledger.reads[0]?.actingFor).toEqual({ accountId: owner, requesterAccountId: operator });
  });
});

describe('the Stripe subscription still grants Plus', () => {
  it('entitles a Stripe subscriber without asking Oxy', async () => {
    const oxyUserId = account();
    await creditCheckoutSession({
      oxyUserId,
      sessionId: stripeId('cs'),
      product: 'plus',
      stripeSubscriptionId: stripeId('sub'),
    });

    const res = await request(buildApp(oxyUserId)).get(ENTITLEMENTS);
    const spend = await request(buildApp(oxyUserId)).post(CONSUME);

    expect(res.body.entitlements.plusActive).toBe(true);
    expect(spend.body).toEqual({ success: true, remaining: 'unlimited', consumed: false });
    expect(ledger.reads).toHaveLength(0);
  });

  it('is entitled when both sources grant', async () => {
    const oxyUserId = account();
    await creditCheckoutSession({
      oxyUserId,
      sessionId: stripeId('cs'),
      product: 'plus',
      stripeSubscriptionId: stripeId('sub'),
    });
    ledger.grant(oxyUserId);

    expect((await readFileEntitlement(oxyUserId)).plusActive).toBe(true);
  });

  it('a canceled Stripe subscription is not Plus unless the ledger grants it', async () => {
    const oxyUserId = account();
    await creditCheckoutSession({
      oxyUserId,
      sessionId: stripeId('cs'),
      product: 'plus',
      stripeSubscriptionId: stripeId('sub'),
    });
    await getDb().update(billing).set({ plusActive: false });

    expect((await readFileEntitlement(oxyUserId)).plusActive).toBe(false);
    ledger.grant(oxyUserId);
    resetLedgerPlusCacheForTests();
    expect((await readFileEntitlement(oxyUserId)).plusActive).toBe(true);
  });
});

describe('the ledger fails closed', () => {
  it('is not Plus for an account the ledger does not grant', async () => {
    const res = await request(buildApp(account())).get(ENTITLEMENTS);
    expect(res.body.entitlements.plusActive).toBe(false);
  });

  it('is not Plus when Oxy refuses or is down, and a credit is spent instead', async () => {
    const oxyUserId = account();
    await creditCheckoutSession({ oxyUserId, sessionId: stripeId('cs'), product: 'file' });
    ledger.grant(oxyUserId);
    ledger.failWith(new Error('503 Service Unavailable'));

    expect((await readFileEntitlement(oxyUserId)).plusActive).toBe(false);
    const res = await request(buildApp(oxyUserId)).post(CONSUME);

    expect(res.body).toEqual({ success: true, remaining: 0, consumed: true });
  });

  it('refuses a member with no credits while the ledger is down', async () => {
    const oxyUserId = account();
    ledger.grant(oxyUserId);
    ledger.failWith(new Error('timeout'));

    const res = await request(buildApp(oxyUserId)).post(CONSUME);

    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe('NO_CREDITS');
  });

  it('rejects an answer about another account', async () => {
    const oxyUserId = account();
    ledger.grant(oxyUserId);
    ledger.answerForAnotherAccount(true);

    expect((await readFileEntitlement(oxyUserId)).plusActive).toBe(false);
  });

  it('rejects a malformed answer', async () => {
    setLedgerReadForTests(async () => ({
      access: { capabilities: [{ key: 'plus', grantIds: ['g'] }] },
    }));
    try {
      expect((await readFileEntitlement(account())).plusActive).toBe(false);
    } finally {
      ledger.install();
    }
  });

  it('ignores other capabilities and other products', async () => {
    const oxyUserId = account();
    ledger.grant(oxyUserId, 'homiio', 'something_else');
    ledger.grant(oxyUserId, 'mention', 'plus');

    expect((await readFileEntitlement(oxyUserId)).plusActive).toBe(false);
  });

  it('ignores a client-sent claim of Plus', async () => {
    const oxyUserId = account();
    const res = await request(buildApp(oxyUserId))
      .get(`${ENTITLEMENTS}?plusActive=true`)
      .set('X-Homiio-Plus', 'true');

    expect(res.body.entitlements.plusActive).toBe(false);
  });
});

describe('the ledger answer is cached briefly', () => {
  it('reads once within the grant TTL, then picks up a lapse after it', async () => {
    const oxyUserId = account();
    ledger.grant(oxyUserId);

    await readFileEntitlement(oxyUserId);
    now += PLUS_GRANTED_TTL_MS - 1;
    await readFileEntitlement(oxyUserId);
    expect(ledger.reads).toHaveLength(1);

    ledger.revoke(oxyUserId);
    now += 2;
    expect((await readFileEntitlement(oxyUserId)).plusActive).toBe(false);
    expect(ledger.reads).toHaveLength(2);
  });

  it('remembers a refusal for less time than a grant, so a purchase shows quickly', async () => {
    const oxyUserId = account();

    expect((await readFileEntitlement(oxyUserId)).plusActive).toBe(false);
    ledger.grant(oxyUserId);
    now += PLUS_DENIED_TTL_MS - 1;
    expect((await readFileEntitlement(oxyUserId)).plusActive).toBe(false);
    expect(ledger.reads).toHaveLength(1);

    now += 2;
    expect((await readFileEntitlement(oxyUserId)).plusActive).toBe(true);
    expect(PLUS_DENIED_TTL_MS).toBeLessThan(PLUS_GRANTED_TTL_MS);
  });

  it('shares one read between concurrent requests for the same account', async () => {
    const oxyUserId = account();
    ledger.grant(oxyUserId);

    await Promise.all([1, 2, 3].map(() => readFileEntitlement(oxyUserId)));

    expect(ledger.reads).toHaveLength(1);
  });

  it("never lets one account see another account's answer", async () => {
    const member = account();
    const other = account();
    ledger.grant(member);

    expect((await readFileEntitlement(member)).plusActive).toBe(true);
    expect((await readFileEntitlement(other)).plusActive).toBe(false);
  });
});
