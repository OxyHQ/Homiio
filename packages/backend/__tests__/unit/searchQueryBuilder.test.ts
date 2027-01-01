/**
 * The search plan, asserted on the SQL it actually renders.
 *
 * `buildSearchPlan` returns drizzle `SQL` fragments, and the only honest
 * way to assert on one is to render it the way the driver will — column names
 * come from the casing authority and values are BOUND, so a test that stringified
 * the fragment by hand would be asserting against a spelling nothing uses.
 *
 * Rendering also makes the parameter list assertable, which matters more here
 * than it looks: `= $1` with `false` and `= $1` with `true` render identically
 * in the SQL text, so several of these tests are only meaningful because they
 * check `params` too.
 *
 * No database is touched. This file is the pure half of the query builder; the
 * behaviour of the predicates against real rows is
 * `__tests__/integration/propertyCatalogueReads.test.ts`.
 */

import { and, type SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';

import { DATABASE_CASING } from '../../db/casing';
import {
  buildSearchPlan,
  buildSort,
  DEFAULT_PRICE_COLUMN,
  priceColumnForOffering,
} from '../../controllers/property/searchQueryBuilder';
import { properties } from '../../db/schema';
import { OfferingType } from '@homiio/shared-types';

const dialect = new PgDialect({ casing: DATABASE_CASING });

/** The rendered SQL and bound parameters of a condition list. */
function render(conditions: SQL[]): { sql: string; params: unknown[] } {
  const combined = conditions.length === 1 ? conditions[0] : and(...conditions);
  if (!combined) throw new Error('buildSearchPlan produced no conditions at all');
  const query = dialect.sqlToQuery(combined);
  return { sql: query.sql, params: query.params };
}

/** The rendered SQL of an ORDER BY list, one entry per clause. */
function renderSort(clauses: SQL[]): string[] {
  return clauses.map((clause) => dialect.sqlToQuery(clause).sql);
}

/**
 * Whether a rendered plan constrains `column` at all.
 *
 * Matches the QUOTED column name so a substring cannot match a different
 * column — `"price_ethics_is_fair_price"` contains `price`, and an unquoted
 * search for it would report the fair-price filter as a price-range filter.
 */
function constrains(sql: string, column: { name: string }): boolean {
  return sql.includes(`"${DATABASE_CASING === 'snake_case' ? toSnake(column.name) : column.name}"`);
}

/** The SQL name drizzle derives for a camelCase property name. */
function toSnake(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

describe('buildSearchPlan visibility floor', () => {
  it('always excludes soft-deleted and jury-restricted listings', () => {
    const { sql, params } = render(buildSearchPlan({}).conditions);
    expect(sql).toContain('"properties"."deleted_at" is null');
    expect(sql).toContain('"properties"."moderation_restricted" =');
    // The VALUE matters and the SQL text does not carry it.
    expect(params).toContain(false);
  });

  it('excludes restricted listings whatever status the caller asks for', () => {
    for (const status of ['published', 'restricted', 'draft', undefined]) {
      const { sql } = render(buildSearchPlan(status ? { status } : {}).conditions);
      expect(sql).toContain('"properties"."moderation_restricted" =');
    }
  });
});

describe('buildSearchPlan fairPrice filter', () => {
  it('constrains price_ethics_is_fair_price when fairPrice=true', () => {
    const { sql, params } = render(buildSearchPlan({ fairPrice: 'true' }).conditions);
    expect(sql).toContain('"properties"."price_ethics_is_fair_price" =');
    expect(params).toContain(true);
    expect(buildSearchPlan({ fairPrice: 'true' }).params.fairPrice).toBe(true);
  });

  it('ignores fairPrice when not explicitly true', () => {
    const { sql } = render(buildSearchPlan({ fairPrice: 'false' }).conditions);
    expect(sql).not.toContain('price_ethics_is_fair_price');
    expect(buildSearchPlan({ fairPrice: 'false' }).params.fairPrice).toBeUndefined();
  });
});

describe('buildSort', () => {
  it('sorts by the fairness score with a createdAt tie-breaker', () => {
    const { params } = buildSearchPlan({ sortBy: 'fairness', sortOrder: 'desc' });
    expect(renderSort(buildSort(params))).toEqual([
      '"properties"."price_ethics_fairness_score" desc nulls last',
      '"properties"."created_at" desc',
    ]);
  });

  it('honours an ascending fairness sort', () => {
    const { params } = buildSearchPlan({ sortBy: 'fairness', sortOrder: 'asc' });
    expect(renderSort(buildSort(params))[0]).toBe(
      '"properties"."price_ethics_fairness_score" asc nulls last',
    );
  });

  /**
   * NULLS LAST in BOTH directions, deliberately: "cheapest first" must never
   * lead with listings that have no price at all. See `db/properties/propertyReads`.
   */
  it('puts unpriced listings last in both price directions', () => {
    const ascending = buildSearchPlan({ sortBy: 'price', sortOrder: 'asc' });
    const descending = buildSearchPlan({ sortBy: 'price', sortOrder: 'desc' });
    expect(renderSort(buildSort(ascending.params))[0]).toBe(
      '"properties"."long_term_rent_monthly_amount" asc nulls last',
    );
    expect(renderSort(buildSort(descending.params))[0]).toBe(
      '"properties"."long_term_rent_monthly_amount" desc nulls last',
    );
  });

  it('resolves the price sort to the requested offering', () => {
    const shortTerm = buildSearchPlan({ sortBy: 'price', offering: 'short_term_rent' });
    expect(renderSort(buildSort(shortTerm.params))[0]).toContain('short_term_rent_nightly_rate');

    const sale = buildSearchPlan({ sortBy: 'price', offering: 'sale' });
    expect(renderSort(buildSort(sale.params))[0]).toContain('"properties"."sale_price"');
  });

  /**
   * `sortBy=salePrice` is UNREACHABLE, and has been since before this port.
   *
   * `buildSearchPlan` lower-cases the requested sort and tests it against a set
   * whose members are camelCase, so `salePrice` becomes `saleprice`, matches
   * nothing, and falls back to recency. `createdAt` has the same defect and is
   * harmless because its fallback IS recency. This is carried across verbatim
   * and pinned here rather than fixed, so that fixing it is a deliberate change
   * to what an endpoint returns rather than a side effect of a store migration —
   * `SORT_SALE_PRICE` is still reachable by constructing the params directly,
   * which is what the assertion above does.
   */
  it('does NOT reach the salePrice sort from the query string (pre-existing)', () => {
    const { params } = buildSearchPlan({ sortBy: 'salePrice' });
    expect(params.sortField).toBe('createdAt');
    expect(renderSort(buildSort(params))).toEqual(['"properties"."created_at" desc']);
  });

  it('ranks by text relevance only when a term is supplied', () => {
    const { params } = buildSearchPlan({ sortBy: 'relevance', q: 'barcelona' });
    expect(renderSort(buildSort(params, 'barcelona'))[0]).toContain('ts_rank');
    // Without a term there is nothing to rank against, so it falls back to
    // recency rather than to an empty tsquery that matches nothing.
    expect(renderSort(buildSort(params))).toEqual(['"properties"."created_at" desc']);
  });

  /**
   * `has_images DESC` is prepended by `propertyOrderBy`, not by `buildSort` —
   * once, for every feed, so a caller cannot forget it. Pinned here because this
   * is where a reader will look for it.
   */
  it('does not prepend the image-first key itself', () => {
    const { params } = buildSearchPlan({});
    expect(renderSort(buildSort(params)).join(' ')).not.toContain('has_images');
  });
});

describe('buildSearchPlan category-lens filters', () => {
  it('adds petFriendly when petFriendly=true (home "Pet friendly" lens)', () => {
    const { sql, params } = render(buildSearchPlan({ petFriendly: 'true' }).conditions);
    expect(sql).toContain('"properties"."pet_friendly" =');
    expect(params).toContain(true);
  });

  it('ignores petFriendly when not a literal boolean', () => {
    const { sql } = render(buildSearchPlan({ petFriendly: 'yes' }).conditions);
    expect(sql).not.toContain('pet_friendly');
  });

  it('adds instantBook when instantBook=true (home "Instant book" lens)', () => {
    const { sql } = render(buildSearchPlan({ instantBook: 'true' }).conditions);
    expect(sql).toContain('"properties"."short_term_rent_instant_book" =');
  });

  it('applies exchangeMode only for an EXCHANGE offering', () => {
    const withExchange = render(
      buildSearchPlan({ offering: 'exchange', exchangeMode: 'swap' }).conditions,
    );
    expect(withExchange.sql).toContain('"properties"."exchange_mode" = any($');
    // A `swap` request also matches a `both` listing — and the pair is bound as
    // ONE array parameter. A bare `${array}` would render `($5, $6)`, a row
    // constructor, which Postgres refuses to cast to `text[]`; asserting the
    // parameter SHAPE here is what catches that regression without a database.
    expect(withExchange.params).toContainEqual(['swap', 'both']);

    const withoutExchange = render(
      buildSearchPlan({ offering: 'sale', exchangeMode: 'swap' }).conditions,
    );
    expect(withoutExchange.sql).not.toContain('exchange_mode');
  });
});

describe('priceColumnForOffering', () => {
  it('maps each priced offering to its own column, and exchange to none', () => {
    expect(priceColumnForOffering(OfferingType.LONG_TERM_RENT)).toBe(
      properties.longTermRentMonthlyAmount,
    );
    expect(priceColumnForOffering(OfferingType.SHORT_TERM_RENT)).toBe(
      properties.shortTermRentNightlyRate,
    );
    expect(priceColumnForOffering(OfferingType.SALE)).toBe(properties.salePrice);
    expect(priceColumnForOffering(OfferingType.EXCHANGE)).toBeNull();
    expect(priceColumnForOffering(undefined)).toBeNull();
    // The fallback the price range uses when no offering is requested.
    expect(DEFAULT_PRICE_COLUMN).toBe(properties.longTermRentMonthlyAmount);
  });
});

describe('buildSearchPlan price ranges', () => {
  /**
   * The bound is HANDED BACK, not pushed.
   *
   * It used to be a condition in `conditions` like any other, and that is
   * precisely how it came to be applied in no currency at all: this function is
   * synchronous and pure, so the only currency available to it was none. The
   * plan it returns now is applied by `resolveSearchScope`, which is the first
   * caller that knows what the scope's listings are priced in.
   *
   * So these assert the PLAN, and assert that the conditions do NOT carry a
   * price — a range that reappeared in `conditions` would be applied twice, the
   * second time without a currency, which is the original bug wearing the new
   * shape.
   */
  it('plans a bare range against the requested offering, and never against sale', () => {
    const shortTerm = buildSearchPlan({ offering: 'short_term_rent', priceMin: '50' });
    expect(shortTerm.price).toMatchObject({
      priceColumn: properties.shortTermRentNightlyRate,
      currencyColumn: properties.shortTermRentCurrency,
      min: 50,
      max: undefined,
    });
    expect(render(shortTerm.conditions).sql).not.toContain('short_term_rent_nightly_rate');

    // A sale query ignores the bare range — it has its own params.
    const sale = buildSearchPlan({ offering: 'sale', priceMin: '50' });
    expect(sale.price).toBeNull();
    expect(render(sale.conditions).params).not.toContain(50);
  });

  it('plans minSalePrice ONLY for an explicit sale query', () => {
    const sale = buildSearchPlan({ offering: 'sale', minSalePrice: '250000' });
    expect(sale.price).toMatchObject({
      priceColumn: properties.salePrice,
      currencyColumn: properties.saleCurrency,
      min: 250000,
    });
    expect(render(sale.conditions).sql).not.toContain('"properties"."sale_price"');

    const notSale = buildSearchPlan({ minSalePrice: '250000' });
    expect(notSale.price).toBeNull();
    expect(render(notSale.conditions).sql).not.toContain('"properties"."sale_price"');
    // …but the value is still echoed for downstream visibility.
    expect(notSale.params.minSalePrice).toBe(250000);
  });

  it('carries the currency the caller named, and nothing when they named none', () => {
    expect(
      buildSearchPlan({ priceMax: '1200', priceCurrency: 'pln' }).price?.requestedCurrency,
    ).toBe('PLN');
    // Absent is "they did not say", which is what lets the scope answer it.
    expect(buildSearchPlan({ priceMax: '1200' }).price?.requestedCurrency).toBeUndefined();
    // A code the column cannot hold is dropped rather than passed through: a
    // filter applied in `XYZ` matches nothing and would read as an empty area.
    expect(
      buildSearchPlan({ priceMax: '1200', priceCurrency: 'XYZ' }).price?.requestedCurrency,
    ).toBeUndefined();
  });

  it('plans nothing at all when no bound was sent', () => {
    expect(buildSearchPlan({ offering: 'long_term_rent' }).price).toBeNull();
    // A currency on its own is not a filter. Narrowing a feed to one currency
    // because a stale param rode along would drop every other market silently.
    expect(buildSearchPlan({ priceCurrency: 'GBP' }).price).toBeNull();
  });
});

describe('buildSearchPlan excludeIds', () => {
  /**
   * The id-SHAPE filter is GONE. The old builder passed each entry through
   * `Types.ObjectId.isValid` and silently dropped what failed, so post-cutover
   * every uuid v7 in an exclude list was discarded and the listing reappeared.
   */
  it('excludes ids of every shape, including a uuid v7', () => {
    const uuid = '019fd591-0000-7000-8000-000000000000';
    const hex = '6a515dd9c196de4ad2a8550e';
    const { sql, params } = render(buildSearchPlan({ excludeIds: `${uuid},${hex}` }).conditions);
    expect(sql).toContain('"properties"."id" not in');
    expect(params).toEqual(expect.arrayContaining([uuid, hex]));
  });

  it('applies no exclusion at all for an empty list', () => {
    const { sql } = render(buildSearchPlan({ excludeIds: ' , ' }).conditions);
    expect(sql).not.toContain('not in');
  });
});

describe('the rendering helpers themselves', () => {
  /**
   * A vacuity floor on this file. Every assertion above reads a rendered
   * string, so a `render` that returned `''` — or a `buildSearchPlan` that
   * returned no conditions — would make most of the `not.toContain` checks pass
   * for the wrong reason.
   */
  it('renders a non-trivial plan with real columns and real parameters', () => {
    const { sql, params } = render(buildSearchPlan({}).conditions);
    expect(sql.length).toBeGreaterThan(50);
    expect(params.length).toBeGreaterThan(0);
    expect(constrains(sql, { name: 'deletedAt' })).toBe(true);
  });
});

describe('buildSearchPlan floor-area filter', () => {
  it('constrains the area column for a minimum', () => {
    const { sql, params } = render(buildSearchPlan({ sizeMin: '40' }).conditions);
    expect(constrains(sql, properties.squareFootage)).toBe(true);
    expect(params).toContain(40);
  });

  it('EXCLUDES unknown areas when only a maximum is asked for', () => {
    // The column is `NOT NULL DEFAULT 0`, so "nobody filled this in" is stored
    // as zero — and a bare `<= 120` matches every one of them. "Homes up to
    // 120 m²" would silently become "…plus everything whose size we do not
    // know", which is most of an ingested feed and reads exactly like results.
    const { sql, params } = render(buildSearchPlan({ sizeMax: '120' }).conditions);
    expect(sql).toMatch(/"square_footage" > \$\d+/);
    expect(params).toContain(0);
    expect(params).toContain(120);
  });

  it('applies the guard on a minimum too, so one rule covers both ends', () => {
    const { sql } = render(buildSearchPlan({ sizeMin: '40' }).conditions);
    expect(sql).toMatch(/"square_footage" > \$\d+/);
  });

  it('does not constrain the area column when neither bound is given', () => {
    const { sql } = render(buildSearchPlan({}).conditions);
    expect(constrains(sql, properties.squareFootage)).toBe(false);
  });

  it('ignores a non-numeric bound rather than rejecting the search', () => {
    const { sql } = render(buildSearchPlan({ sizeMin: 'wide' }).conditions);
    expect(constrains(sql, properties.squareFootage)).toBe(false);
  });
});

describe('buildSearchPlan availability filter', () => {
  /**
   * The bound timestamp, as an ISO string.
   *
   * Drizzle renders a `timestamptz` parameter as an ISO STRING, not as a
   * `Date` — worth pinning here rather than in a comment, because a test
   * looking for a `Date` instance finds none and reads as "the filter is not
   * applied" when it is applied perfectly.
   */
  const boundTimestamp = (params: unknown[]): string | undefined =>
    params.find(
      (value): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value),
    );

  it('constrains available_from for an explicit date', () => {
    const { sql, params } = render(buildSearchPlan({ availableBy: '2026-11-01' }).conditions);
    expect(constrains(sql, properties.availableFrom)).toBe(true);
    expect(boundTimestamp(params)).toBeDefined();
  });

  it('reads the civil date as UTC, so a shared URL answers the same anywhere', () => {
    const { params } = render(buildSearchPlan({ availableBy: '2026-11-01' }).conditions);
    expect(boundTimestamp(params)).toBe('2026-11-01T00:00:00.000Z');
  });

  it('availableNow wins over a later date, rather than contradicting itself', () => {
    // Bloom's `AvailabilityFilter` disables the picker while the switch is on
    // and KEEPS the chosen day, so a client legitimately sends both. Honouring
    // the later date as well would be a filter arguing with itself.
    // A year from now, derived rather than written down: a literal date stops
    // being "later" the day the calendar reaches it.
    const later = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const { params } = render(
      buildSearchPlan({ availableNow: 'true', availableBy: later }).conditions,
    );
    const bound = boundTimestamp(params);
    expect(bound).toBeDefined();
    expect(Date.parse(bound ?? later)).toBeLessThan(Date.parse(`${later}T00:00:00.000Z`));
  });

  it('does not constrain availability when neither is given', () => {
    const { sql } = render(buildSearchPlan({}).conditions);
    expect(constrains(sql, properties.availableFrom)).toBe(false);
  });

  it('ignores an unparseable date rather than 400ing a shared link', () => {
    const { sql } = render(buildSearchPlan({ availableBy: 'soon' }).conditions);
    expect(constrains(sql, properties.availableFrom)).toBe(false);
  });
});
