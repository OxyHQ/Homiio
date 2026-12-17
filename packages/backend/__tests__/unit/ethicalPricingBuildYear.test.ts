/**
 * The ethical-price model's build-year adjustment, every band at both edges.
 *
 * The bug this pins: the table was a `Record<number, number>` walked with
 * `Object.entries`, which enumerates integer keys in ASCENDING order, so the
 * "newest first" walk met 1980 first and every home built from 1980 on got the
 * oldest band's 0.75. The cases below are chosen so that bug fails all but one
 * of them, and they go through `calculateEthicalRent` too, because the helper
 * being right proves nothing if the model does not call it. This is the one
 * implementation the backend's price-ethics scoring and the app both use.
 */

import {
  PropertyType,
  BUILD_YEAR_ADJUSTMENTS,
  buildYearAdjustment,
  calculateEthicalRent,
  type EthicalPricingCharacteristics,
} from '@homiio/shared-types';

/** [year built, expected multiplier] at the first and last year of each band. */
const BANDS: Array<[number, number]> = [
  [2030, 1.15],
  [2020, 1.15],
  [2019, 1.1],
  [2015, 1.1],
  [2014, 1.05],
  [2010, 1.05],
  [2009, 1.0],
  [2005, 1.0],
  [2004, 0.95],
  [2000, 0.95],
  [1999, 0.9],
  [1995, 0.9],
  [1994, 0.85],
  [1990, 0.85],
  [1989, 0.8],
  [1985, 0.8],
  [1984, 0.75],
  [1980, 0.75],
  // Older than every band: no adjustment, as before (the model warns instead).
  [1979, 1.0],
  [1900, 1.0],
];

const HOME: EthicalPricingCharacteristics = {
  type: PropertyType.APARTMENT,
  bedrooms: 2,
  bathrooms: 1,
  squareFootage: 900,
  amenities: [],
  location: { city: 'Somewhere', state: 'Nowhere' },
};

describe('buildYearAdjustment', () => {
  it.each(BANDS)('a home built in %i is adjusted by %s', (year, expected) => {
    expect(buildYearAdjustment(year)).toBe(expected);
  });

  it('applies no adjustment when the year is unknown', () => {
    expect(buildYearAdjustment(undefined)).toBe(1.0);
    expect(buildYearAdjustment(0)).toBe(1.0);
  });

  it('declares its bands newest first, each a distinct multiplier', () => {
    const years = BUILD_YEAR_ADJUSTMENTS.map((band) => band.builtFrom);
    expect(years).toEqual([...years].sort((a, b) => b - a));
    expect(new Set(BUILD_YEAR_ADJUSTMENTS.map((band) => band.adjustment)).size).toBe(years.length);
  });
});

describe('calculateEthicalRent uses the band', () => {
  const unadjusted = calculateEthicalRent(HOME);

  it.each(BANDS)('built %i: the suggested rent carries ×%s', (year, expected) => {
    const result = calculateEthicalRent({ ...HOME, yearBuilt: year });
    const ratio = result.suggestedRent / unadjusted.suggestedRent;
    expect(ratio).toBeCloseTo(expected, 2);
    if (expected !== 1.0) {
      expect(
        result.reasoning.some((line) =>
          line.startsWith(`Quality adjustment (${expected}x, built ${year})`),
        ),
      ).toBe(true);
    }
  });

  it('prices a new home above an old one (the bug priced them the same)', () => {
    const newer = calculateEthicalRent({ ...HOME, yearBuilt: 2024 }).suggestedRent;
    const older = calculateEthicalRent({ ...HOME, yearBuilt: 1982 }).suggestedRent;
    expect(newer).toBeGreaterThan(older);
  });
});

describe('the other range tables keep their answers', () => {
  // Size and floor were read smallest first, which the ascending enumeration
  // happened to give them; moving them to explicit bands must change nothing.
  it.each([
    [150, 1.2],
    [200, 1.2],
    [201, 1.1],
    [800, 1.0],
    [1600, 0.9],
    [2000, 0.9],
    [2500, 1.0],
  ])('%i sqft keeps its size multiplier %s', (squareFootage, expected) => {
    const result = calculateEthicalRent({ ...HOME, squareFootage });
    expect(
      result.reasoning.some((line) => line.startsWith(`Size efficiency adjustment (${expected}x)`)),
    ).toBe(true);
  });

  it.each([
    [1, 0.95],
    [2, 1.0],
    [5, 1.08],
    [10, 1.2],
    [11, 1.0],
  ])('floor %i keeps its multiplier %s', (floor, expected) => {
    const result = calculateEthicalRent({ ...HOME, floor });
    expect(
      result.reasoning.some((line) =>
        line.startsWith(`Floor adjustment (${expected}x, floor ${floor})`),
      ),
    ).toBe(true);
  });
});
