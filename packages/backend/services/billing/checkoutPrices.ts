/**
 * What each Homiio Checkout product costs, and the Stripe session shape that
 * charges it.
 *
 * The amounts are the owner's decision and live here, in code: Homiio+ (`plus`)
 * is 10 € a month, Founder supporter (`founder`) 25 € a month, a contract review
 * (`file`) 5 € once. They are what Checkout charges whenever no Stripe price id
 * is configured for the product (`STRIPE_PRICE_PLUS`, `STRIPE_PRICE_FILE`);
 * `founder` has no price-id setting and always charges the amount below.
 *
 * Both monthly products are SUBSCRIPTIONS. Stripe refuses a recurring price in
 * `payment` mode, so the mode is derived from the product here rather than
 * decided separately at the call site, where `founder` once ended up in
 * `payment` mode with a recurring price (refused) or, with a file price id
 * configured, charged as a one-off contract review.
 */

import type Stripe from 'stripe';

import type { CheckoutProduct } from '../../db/billing/billingRepository';

interface CheckoutPrice {
  /** In cents of `currency`. */
  readonly unitAmount: number;
  readonly currency: 'eur';
  /** Present for a monthly product; absent for a one-off purchase. */
  readonly interval?: 'month';
  readonly productName: string;
}

export const CHECKOUT_PRICES: Readonly<Record<CheckoutProduct, CheckoutPrice>> = {
  plus: {
    unitAmount: 1000,
    currency: 'eur',
    interval: 'month',
    productName: 'Homiio+ Subscription',
  },
  founder: {
    unitAmount: 2500,
    currency: 'eur',
    interval: 'month',
    productName: 'Founder Supporter',
  },
  file: { unitAmount: 500, currency: 'eur', productName: 'Contract Review' },
};

/** Stripe price ids an operator may configure, per product. `founder` has none. */
export interface ConfiguredPriceIds {
  readonly plus?: string;
  readonly file?: string;
}

/** The mode and line item a Checkout session for `product` is created with. */
export function checkoutSessionLineItem(
  product: CheckoutProduct,
  priceIds: ConfiguredPriceIds,
): {
  mode: Stripe.Checkout.SessionCreateParams.Mode;
  lineItem: Stripe.Checkout.SessionCreateParams.LineItem;
} {
  const price = CHECKOUT_PRICES[product];
  const mode = price.interval ? 'subscription' : 'payment';
  const configured = product === 'founder' ? undefined : priceIds[product];
  if (configured) return { mode, lineItem: { price: configured, quantity: 1 } };
  return {
    mode,
    lineItem: {
      price_data: {
        currency: price.currency,
        unit_amount: price.unitAmount,
        ...(price.interval ? { recurring: { interval: price.interval } } : {}),
        product_data: { name: price.productName },
      },
      quantity: 1,
    },
  };
}
