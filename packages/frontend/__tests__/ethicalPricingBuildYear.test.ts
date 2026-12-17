/**
 * The app's ethical-price recommendation (`@/utils/ethicalPricing`, the listing
 * form's `EthicalPricingRecommendation`) reads the build year the same way the
 * backend does: one implementation in `@homiio/shared-types`. Every home built
 * from 1980 on used to get the oldest band's 0.75, so a 2024 flat and a 1982
 * flat were recommended the same rent. Each band's edges are pinned in the
 * backend suite (`ethicalPricingBuildYear.test.ts`); this pins the app's path.
 */

import { PropertyType } from '@homiio/shared-types/common';
import { validateEthicalPricing, type EthicalPricingCharacteristics } from '@/utils/ethicalPricing';

const HOME: EthicalPricingCharacteristics = {
  type: PropertyType.APARTMENT,
  bedrooms: 2,
  bathrooms: 1,
  squareFootage: 900,
  amenities: [],
  location: { city: 'Somewhere', state: 'Nowhere' },
};

const rentFor = (yearBuilt?: number) =>
  validateEthicalPricing(0, { ...HOME, ...(yearBuilt ? { yearBuilt } : {}) }).suggestedRent;

describe('the app recommendation follows the build-year band', () => {
  it.each([
    [2024, 1.15],
    [2017, 1.1],
    [2012, 1.05],
    [2006, 1.0],
    [2002, 0.95],
    [1997, 0.9],
    [1992, 0.85],
    [1987, 0.8],
    [1982, 0.75],
    [1970, 1.0],
  ])('built %i: ×%s', (year, expected) => {
    expect(rentFor(year) / rentFor()).toBeCloseTo(expected, 2);
  });
});
