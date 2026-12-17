/**
 * What Homiio charges at Checkout: the owner's amounts (Homiio+ 10 €/month,
 * Founder 25 €/month, a contract review 5 € once) and the mode each needs.
 * `__tests__/integration/checkoutSessionAmounts.test.ts` asserts the controller
 * sends exactly that to Stripe (it mocks the Stripe module, which the Bun unit
 * lane cannot do for an already-imported dependency).
 */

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
