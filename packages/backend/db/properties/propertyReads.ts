/**
 * The property read repository — every catalogue read goes through here.
 *
 * One place issues the property SELECT, so the address join, the protected-column
 * exclusion, the child hydration and the wire shape cannot be spelled five
 * different ways by five controllers. That is not tidiness: `list`, `search`,
 * `geospatial`, `batch`, the city feed and the agency feed each assembling their
 * own filter is how three of them once copy-pasted the same `excludeIds` bug.
 *
 * ## The shape of a read
 *
 * `properties INNER JOIN addresses`, plus four `LEFT JOIN`s for the geo display
 * names. The inner join is safe and deliberate: `address_id` is `NOT NULL` with
 * an `ON DELETE RESTRICT` foreign key, so it can neither drop a row nor multiply
 * one, and it is what puts `addresses.geo` in scope for the spatial predicates
 * (see `propertyGeo.ts` for what that collapse replaces).
 *
 * Children — photos, documents and calendar windows — are loaded in ONE batched
 * query each, keyed by the page's property ids. Joining them into the main
 * statement would multiply the property row by its photo count and break both
 * `LIMIT` and the count; three small indexed `IN` queries against a page of at
 * most 100 ids is the honest shape.
 *
 * ## Ordering: two deliberate rules, both stated
 *
 *  - **NULLs sort LAST in a price sort, in both directions**, so "cheapest
 *    first" never leads with listings that have no price at all. Postgres would
 *    put them last ascending and first
 *    descending; neither default is the product's intent, so both directions say
 *    `NULLS LAST` explicitly and priced listings always rank above unpriced ones.
 *  - **`has_images DESC` leads every sort** — the product rule, and
 *    the leading column of `properties_has_images_created_at_idx`.
 *  - **The id closes every sort.** Prices and `created_at` tie — an ingest run
 *    inserts a batch with one timestamp — and Postgres orders ties however the
 *    plan reads them, so the same `OFFSET` could cut between equal rows
 *    differently on the next request and a listing would repeat on page two or
 *    never appear. `findProperties` appends `id` itself, so no feed can forget.
 *
 * ## What this module does NOT do
 *
 * It does not write. Property writes are `propertyWrites.ts`.
 */

import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableColumns,
  inArray,
  isNotNull,
  ne,
  sql,
  type SQL,
  type SQLWrapper,
} from 'drizzle-orm';

import { getDb } from '../postgres';
import {
  addresses,
  cities,
  countries,
  images,
  neighborhoods,
  properties,
  propertyAvailabilityWindows,
  propertyDocuments,
  propertyImages,
  regions,
} from '../schema';
import { publicColumns } from '../schema/protectedColumns';
import { ADDRESS_GEO_NAME_COLUMNS, toAddressWithGeoNames } from '../addresses/addressSerializer';
import { servableImageCondition } from '../images/servableImages';
import { distanceTo } from './propertyGeo';
import {
  propertySelection,
  type HydratedProperty,
  type PropertyAvailabilityWindowRow,
  type PropertyDocumentRow,
  type PropertyImageRow,
} from './propertySerializer';

/** A point to measure each result's distance from, for the geo-ranked feed. */
export interface DistanceOrigin {
  longitude: number;
  latitude: number;
}

export interface PropertyReadOptions {
  where?: SQL;
  /**
   * Applied in order, then `id` as the final tie-breaker. Callers build these
   * with {@link propertyOrderBy}.
   */
  orderBy?: SQL[];
  limit?: number;
  offset?: number;
  /** When set, each result carries `distance` in metres from this point. */
  distanceFrom?: DistanceOrigin;
  /**
   * `false` skips the three child reads (images, documents, availability
   * windows) and leaves those arrays EMPTY. Only for a caller that reads the
   * listing's own columns and address and nothing else — the price-ethics
   * scorer — since a serialized result would otherwise claim a listing has no
   * photos. Defaults to `true`.
   */
  withChildren?: boolean;
}

/**
 * Group child rows by their property id, preserving the query's own ordering
 * within each group.
 */
function groupByProperty<T extends { propertyId: string }>(rows: readonly T[]): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const row of rows) {
    const existing = grouped.get(row.propertyId);
    if (existing) existing.push(row);
    else grouped.set(row.propertyId, [row]);
  }
  return grouped;
}

/**
 * A page's photos, ordered as the listing lists them — only the ones that can
 * be SHOWN (`servableImageCondition`): a photo whose Oxy file was taken down,
 * trashed or made private is left out rather than rendered broken.
 */
async function loadImages(propertyIds: string[]): Promise<Map<string, PropertyImageRow[]>> {
  if (propertyIds.length === 0) return new Map();
  const rows = await getDb()
    .select(getTableColumns(propertyImages))
    .from(propertyImages)
    .innerJoin(images, eq(images.id, propertyImages.imageId))
    .where(and(inArray(propertyImages.propertyId, propertyIds), servableImageCondition()))
    // `(property_id, order)` is the index, so this ordering is free.
    .orderBy(asc(propertyImages.propertyId), asc(propertyImages.order));
  return groupByProperty(rows);
}

async function loadDocuments(propertyIds: string[]): Promise<Map<string, PropertyDocumentRow[]>> {
  if (propertyIds.length === 0) return new Map();
  const rows = await getDb()
    .select()
    .from(propertyDocuments)
    .where(inArray(propertyDocuments.propertyId, propertyIds));
  return groupByProperty(rows);
}

/**
 * A page's calendar windows, BOTH scopes.
 *
 * The listing calendar and the exchange calendar share this table under a
 * `scope` discriminator, which is what lets one GiST index serve both; the
 * serializer splits them back apart.
 */
async function loadAvailabilityWindows(
  propertyIds: string[],
): Promise<Map<string, PropertyAvailabilityWindowRow[]>> {
  if (propertyIds.length === 0) return new Map();
  const rows = await getDb()
    .select({
      ...publicColumns(propertyAvailabilityWindows),
      // The host's private note, named explicitly because it is a protected
      // column: `serializeProperty` emits it for the `owner` audience only.
      reason: propertyAvailabilityWindows.reason,
    })
    .from(propertyAvailabilityWindows)
    .where(inArray(propertyAvailabilityWindows.propertyId, propertyIds))
    .orderBy(
      asc(propertyAvailabilityWindows.propertyId),
      asc(propertyAvailabilityWindows.startsAt),
    );
  return groupByProperty(rows);
}

/**
 * Read a page of listings with their address, geo names and children.
 *
 * @returns The listings in the requested order, each hydrated enough for
 *   `serializeProperty` to build a response with no further queries.
 */
export async function findProperties(options: PropertyReadOptions): Promise<HydratedProperty[]> {
  const origin = options.distanceFrom;
  const query = getDb()
    .select({
      property: propertySelection(),
      address: addresses,
      ...ADDRESS_GEO_NAME_COLUMNS,
      // ONE selection shape whether or not a distance was asked for: a
      // conditional selection would make the row type depend on a runtime flag,
      // and every consumer would have to narrow it. The literal costs nothing.
      distance: origin
        ? distanceTo(origin.longitude, origin.latitude)
        : sql<number | null>`null::double precision`,
    })
    .from(properties)
    .innerJoin(addresses, eq(properties.addressId, addresses.id))
    .leftJoin(cities, eq(addresses.cityId, cities.id))
    .leftJoin(regions, eq(addresses.regionId, regions.id))
    .leftJoin(countries, eq(addresses.countryId, countries.id))
    .leftJoin(neighborhoods, eq(addresses.neighborhoodId, neighborhoods.id))
    .where(options.where)
    .$dynamic();

  query.orderBy(...(options.orderBy ?? []), asc(properties.id));
  if (options.limit !== undefined) query.limit(options.limit);
  if (options.offset !== undefined) query.offset(options.offset);

  const rows = await query;
  const propertyIds = rows.map((row) => row.property.id);

  const withChildren = options.withChildren ?? true;
  const [images, documents, windows] = withChildren
    ? await Promise.all([
        loadImages(propertyIds),
        loadDocuments(propertyIds),
        loadAvailabilityWindows(propertyIds),
      ])
    : [new Map(), new Map(), new Map()];

  return rows.map((row) => ({
    property: row.property,
    address: toAddressWithGeoNames(row),
    images: images.get(row.property.id) ?? [],
    documents: documents.get(row.property.id) ?? [],
    availabilityWindows: windows.get(row.property.id) ?? [],
    distance: row.distance ?? undefined,
  }));
}

/**
 * How many listings satisfy `where`.
 *
 * Joins `addresses` unconditionally so that a spatial or geo-id predicate is
 * countable by the same clause the page was selected with. The four geo-NAME
 * joins are not needed here — no predicate ever references a city/region name
 * directly, because `services/geoQueryService` resolves a name to an id before
 * the property query is built.
 */
export async function countProperties(where?: SQL): Promise<number> {
  const [row] = await getDb()
    .select({ total: count() })
    .from(properties)
    .innerJoin(addresses, eq(properties.addressId, addresses.id))
    .where(where);
  return row?.total ?? 0;
}

/** One listing by id, or `null`. Applies no visibility filter — the caller decides. */
export async function findPropertyById(id: string): Promise<HydratedProperty | null> {
  const [found] = await findProperties({ where: eq(properties.id, id), limit: 1 });
  return found ?? null;
}

/**
 * One listing by id with its address and geo names but WITHOUT its children:
 * `images`, `documents` and `availabilityWindows` come back empty.
 *
 * The same statement {@link findPropertyById} starts with, minus the three
 * child reads — the `property_images` load among them, which was the costliest
 * per-call read on the ingest path. For callers that read the listing's own
 * columns only; never serialize it for a client.
 */
export async function findPropertyColumnsById(id: string): Promise<HydratedProperty | null> {
  const [found] = await findProperties({
    where: eq(properties.id, id),
    limit: 1,
    withChildren: false,
  });
  return found ?? null;
}

/**
 * The distinct Oxy accounts that advertise a listing at any of these addresses.
 *
 * The review-created notification fan-out uses it to find who to tell.
 * `selectDistinct` answers it in the server.
 *
 * Both exclusions — NULL and `''` — are load-bearing: `oxy_user_id` is
 * genuinely nullable (no external listing carries one), and an empty string is a VALUE that would be
 * dispatched to as though it named somebody.
 *
 * `inArray` rather than a `sql` template: an array interpolated into a template
 * renders as a ROW CONSTRUCTOR, which Postgres rejects outright — the trap
 * `db/MIGRATION-CONTRACT.md` records four predicates shipping with.
 */
export async function findOwnerOxyUserIdsAtAddresses(
  addressIds: readonly string[],
): Promise<string[]> {
  if (addressIds.length === 0) return [];
  const rows = await getDb()
    .selectDistinct({ oxyUserId: properties.oxyUserId })
    .from(properties)
    .where(
      and(
        inArray(properties.addressId, [...addressIds]),
        isNotNull(properties.oxyUserId),
        ne(properties.oxyUserId, ''),
      ),
    );
  return rows
    .map((row) => row.oxyUserId)
    .filter((oxyUserId): oxyUserId is string => oxyUserId !== null);
}

/**
 * Combine predicates, ignoring the absent ones.
 *
 * Returns `undefined` for an empty list rather than an always-true clause, so a
 * caller can pass the result straight to `.where()` and get an unfiltered read.
 */
export function allOf(conditions: readonly (SQL | undefined)[]): SQL | undefined {
  const present = conditions.filter((condition): condition is SQL => condition !== undefined);
  if (present.length === 0) return undefined;
  return present.length === 1 ? present[0] : and(...present);
}

/**
 * The sort a discovery feed uses, with `has_images DESC` always in front.
 *
 * Callers pass the ordering they want WITHIN the image-bearing group; this
 * prepends the product rule ONCE so no feed can forget it.
 */
export function propertyOrderBy(...within: SQL[]): SQL[] {
  return [sql`${properties.hasImages} desc`, ...within];
}

/**
 * `column DESC NULLS LAST` / `column ASC NULLS LAST` — see the module doc for
 * why both directions put NULLs last.
 */
export function nullsLast(column: SQLWrapper, direction: 'asc' | 'desc'): SQL {
  return direction === 'asc' ? sql`${column} asc nulls last` : sql`${column} desc nulls last`;
}

/** Newest first — the default ordering of every feed. */
export const NEWEST_FIRST = desc(properties.createdAt);
