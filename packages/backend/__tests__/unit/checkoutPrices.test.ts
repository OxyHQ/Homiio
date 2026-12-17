/**
 * What Homiio charges at Checkout: the owner's amounts (Homiio+ 10 €/month,
 * Founder 25 €/month, a contract review 5 € once), the mode each needs, and
 * that the controller sends exactly that to Stripe.
 *
 * The controller half calls the real `createCheckoutSession` with Stripe's
 * client replaced, and asserts on the parameters it would have sent: the
 * amount a person is charged is decided there, not by the helper alone.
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
import { CHECKOUT_PRICES, checkoutSessionLineItem } from '../../services/billing/checkoutPrices';

describe('CHECKOUT_PRICES', () => {
  it('is the owner’s decision: Plus 10 €/month, Founder 25 €/month, a review 5 € once', () => {
    expect(CHECKOUT_PRICES).toEqual({
      plus: expect.objectContaining({ unitAmount: 1000, currency: 'eur', interval: 'month' }),
      founder: expect.objectContaining({ unitAmount: 2500, currency: 'eur', interval: 'month' }),
      file: expect.objectContaining({ unitAmount: 500, currency: 'eur' }),
    });
    expect(CHECKOUT_PRICES.file).not.toHaveProperty('interval');
  });
});

describe('checkoutSessionLineItem', () => {
  it.each([
    ['plus', 1000, 'subscription', { interval: 'month' }],
    ['founder', 2500, 'subscription', { interval: 'month' }],
    ['file', 500, 'payment', undefined],
  ] as const)(
    '%s charges %i cents in %s mode with no price id',
    (product, cents, mode, recurring) => {
      const { mode: actualMode, lineItem } = checkoutSessionLineItem(product, {});
      expect(actualMode).toBe(mode);
      expect(lineItem.quantity).toBe(1);
      expect(lineItem.price_data?.unit_amount).toBe(cents);
      expect(lineItem.price_data?.currency).toBe('eur');
      expect(lineItem.price_data?.recurring).toEqual(recurring);
    },
  );

  it('uses a configured price id for its own product only', () => {
    const ids = { plus: 'price_plus_configured', file: 'price_file_configured' };
    expect(checkoutSessionLineItem('plus', ids).lineItem).toEqual({
      price: 'price_plus_configured',
      quantity: 1,
    });
    expect(checkoutSessionLineItem('file', ids).lineItem).toEqual({
      price: 'price_file_configured',
      quantity: 1,
    });
    // Founder used to fall through to the FILE price id: a one-off 5 € review
    // instead of a 25 € monthly contribution.
    const founder = checkoutSessionLineItem('founder', ids);
    expect(founder.lineItem.price).toBeUndefined();
    expect(founder.lineItem.price_data?.unit_amount).toBe(2500);
    expect(founder.mode).toBe('subscription');
  });
});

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
