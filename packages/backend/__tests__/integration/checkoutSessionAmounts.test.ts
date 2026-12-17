/**
 * The parameters `createCheckoutSession` sends Stripe for each product: the
 * owner's amounts (Homiio+ 10 €/month, Founder 25 €/month, a review 5 € once)
 * and the mode each needs. The real controller runs with Stripe's client
 * replaced, because the amount a person is charged is decided there, not by
 * `checkoutPrices.ts` alone (`__tests__/unit/checkoutPrices.test.ts`).
 *
 * Under jest only: it mocks the `stripe` module, which the Bun unit lane cannot
 * do for a dependency the controller has already imported.
 */

import type { Request, Response } from 'express';

const createSession = jest.fn(async (_params: unknown) => ({
  id: 'cs_unit',
  url: 'https://checkout',
}));

jest.mock('stripe', () =>
  jest.fn().mockImplementation(() => ({ checkout: { sessions: { create: createSession } } })),
);

import config from '../../config';
import { createCheckoutSession } from '../../controllers/billingController';

describe('createCheckoutSession sends Stripe exactly those amounts', () => {
  const original = { ...config.stripe };

  beforeEach(() => {
    createSession.mockClear();
    // Not a credential: the Stripe client is mocked, it only has to be non-empty.
    config.stripe = {
      ...original,
      secretKey: 'unit-test',
      pricePlus: undefined,
      priceFile: undefined,
    };
  });

  afterAll(() => {
    config.stripe = original;
  });

  function call(product: string) {
    const req = {
      body: { product },
      user: { id: 'oxy-donor' },
      userId: 'oxy-donor',
    } as unknown as Request;
    const res = {
      statusCode: 200,
      body: undefined as unknown,
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(body: unknown) {
        this.body = body;
        return this;
      },
    };
    return createCheckoutSession(req, res as unknown as Response).then(() => res);
  }

  it.each([
    ['plus', 1000, 'subscription'],
    ['founder', 2500, 'subscription'],
    ['file', 500, 'payment'],
  ] as const)('%s → %i cents, %s', async (product, cents, mode) => {
    const res = await call(product);
    expect(res.statusCode).toBe(200);
    expect(createSession).toHaveBeenCalledTimes(1);
    const params = createSession.mock.calls[0][0] as {
      mode: string;
      line_items: Array<{ price_data: { unit_amount: number; currency: string } }>;
      metadata: Record<string, string>;
    };
    expect(params.mode).toBe(mode);
    expect(params.line_items).toHaveLength(1);
    expect(params.line_items[0].price_data).toMatchObject({ unit_amount: cents, currency: 'eur' });
    expect(params.metadata).toEqual({ product, oxyUserId: 'oxy-donor' });
  });
});
