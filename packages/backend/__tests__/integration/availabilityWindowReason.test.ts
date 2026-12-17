/**
 * A host's private note on blocked dates (`property_availability_windows.reason`),
 * through the REAL routers and a REAL Postgres.
 *
 * The note says why a home is closed ("family visit", "repairs"), which is to
 * say when it is empty or who is in it, and it sits on rows that are published:
 * the stay calendar is PUBLIC. So the suite asserts both halves:
 *
 *  - the owner writes it on `PUT /api/properties/:id` and reads it back on
 *    their own `GET /api/properties/:id`; a re-sent window keeps it, and
 *    another account's write is a 404 that changes nothing;
 *  - **no public body carries it** — the calendar, the listing, the feeds, the
 *    MCP tools — anonymous, signed in as somebody else, and (for the bodies
 *    that are public by construction) signed in as the owner. The sweep reads
 *    every key and value of the response, so a leak under any name fails it,
 *    and each sweep is floored on the listing and its windows actually being in
 *    the body: an endpoint that silently dropped them would otherwise pass.
 *
 * The fixture sits on the side of the distinction the test exists to make
 * (`db/MIGRATION-CONTRACT.md`): the reason IS set on the row the public bodies
 * serve, on both calendars, and the owner's read of that same row returns it.
 */

import express, { type Express, type RequestHandler } from 'express';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import {
  AVAILABILITY_WINDOW_REASON_MAX_LENGTH,
  OfferingType,
  PropertyType,
} from '@homiio/shared-types';

import apiRoutes from '../../routes';
import publicRoutes from '../../routes/public';
import { getDb } from '../../db/postgres';
import { propertyAvailabilityWindows } from '../../db/schema';
import { errorHandler } from '../../middlewares/errorHandler';
import { callTool } from '../helpers/capabilityHarness';
import { resetGeoTables, seedListingWithGeo } from '../helpers/postgresGeoFixtures';

jest.mock('../../services/geocodingService', () => ({
  __esModule: true,
  reverseGeocode: jest.fn(async () => ({ success: false as const, error: 'offline' })),
  forwardGeocode: jest.fn(async () => ({ success: false as const, error: 'offline' })),
}));

const OWNER = 'oxy-reason-owner';
const STRANGER = 'oxy-reason-stranger';

/** Sentinel text that must reach the owner and nobody else. */
const LISTING_REASON = 'REASON-LISTING-7Q family visit';
const EXCHANGE_REASON = 'REASON-EXCHANGE-9Z repairs';

const POINT = { longitude: 2.1568, latitude: 41.4031 };
const DAY = 24 * 60 * 60 * 1000;
const BASE = Date.UTC(2031, 0, 1);
const iso = (offsetDays: number) => new Date(BASE + offsetDays * DAY).toISOString();

function withSession(oxyUserId: string | undefined): RequestHandler {
  return (req, _res, next) => {
    if (oxyUserId) {
      const authed = req as unknown as { user: { id: string }; userId: string };
      authed.user = { id: oxyUserId };
      authed.userId = oxyUserId;
    }
    next();
  };
}

/** The public router as `server.ts` mounts it, behind an optional session. */
function publicApp(oxyUserId?: string): Express {
  const app = express();
  app.use(express.json());
  app.use(withSession(oxyUserId));
  app.use('/api', publicRoutes());
  app.use(errorHandler);
  return app;
}

/** The authenticated router, with its validation chain, behind a session. */
function authedApp(oxyUserId: string): Express {
  const app = express();
  app.use(express.json());
  app.use(withSession(oxyUserId));
  app.use('/api', apiRoutes());
  app.use(errorHandler);
  return app;
}

let countryCounter = 0;
function nextCountryCode(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const index = countryCounter++;
  return `Q${alphabet[index % 26]}`;
}

/** An edit body that passes `validation.validateProperty`, as the edit form sends it. */
function editBody(overrides: Record<string, unknown> = {}) {
  return {
    type: PropertyType.APARTMENT,
    // The seeded listing's own offerings: an edit is judged against them.
    offerings: [OfferingType.LONG_TERM_RENT, OfferingType.EXCHANGE],
    longTermRent: { monthlyAmount: 1250, currency: 'EUR' },
    exchange: { mode: 'both' },
    address: {
      street: 'Carrer de Verdi',
      number: '12',
      postal_code: '08012',
      city: 'Barcelona',
      state: 'Catalonia',
      country: 'Spain',
      countryCode: 'ES',
    },
    location: { type: 'Point', coordinates: [POINT.longitude, POINT.latitude] },
    ...overrides,
  };
}

async function seedListing(): Promise<{ propertyId: string; cityName: string }> {
  const cityName = `Reasonville ${countryCounter}`;
  const { propertyId } = await seedListingWithGeo({
    cityName,
    countryCode: nextCountryCode(),
    longitude: POINT.longitude,
    latitude: POINT.latitude,
    overrides: {
      oxyUserId: OWNER,
      status: 'published',
      isExternal: false,
      offerings: ['long_term_rent', 'exchange'],
      longTermRentMonthlyAmount: 1250,
      longTermRentCurrency: 'EUR',
      exchangeMode: 'both',
    },
  });
  return { propertyId, cityName };
}

async function storedWindows(propertyId: string) {
  return getDb()
    .select({
      scope: propertyAvailabilityWindows.scope,
      status: propertyAvailabilityWindows.status,
      reason: propertyAvailabilityWindows.reason,
    })
    .from(propertyAvailabilityWindows)
    .where(eq(propertyAvailabilityWindows.propertyId, propertyId))
    .orderBy(propertyAvailabilityWindows.startsAt);
}

/** Every primitive in a response, flattened — keys and values alike. */
function flatten(value: unknown, out: string[] = []): string[] {
  if (value === null || value === undefined) return out;
  if (Array.isArray(value)) {
    for (const entry of value) flatten(entry, out);
    return out;
  }
  if (typeof value === 'object') {
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out.push(key);
      flatten(entry, out);
    }
    return out;
  }
  out.push(String(value));
  return out;
}

/**
 * The body carries the listing and its windows, and nothing of the note.
 *
 * The floor (`windowStart` in the body) is what makes the negative half mean
 * something: the windows ARE served, just without the reason.
 */
function expectNoReason(body: unknown, where: string, floor: readonly string[]) {
  const flat = flatten(body);
  const text = JSON.stringify(body);
  for (const needle of floor) {
    expect({ where, served: text.includes(needle) }).toEqual({ where, served: true });
  }
  const leaked = flat.filter(
    (entry) =>
      entry === 'reason' || entry.includes('REASON-LISTING') || entry.includes('REASON-EXCHANGE'),
  );
  expect({ where, leaked }).toEqual({ where, leaked: [] });
}

beforeEach(async () => {
  await resetGeoTables();
});

afterAll(async () => {
  await resetGeoTables();
});

describe('the owner writes and reads the private reason', () => {
  it('stores the reason from PUT and serves it back to the owner only', async () => {
    const { propertyId } = await seedListing();

    const put = await request(authedApp(OWNER))
      .put(`/api/properties/${propertyId}`)
      .send(
        editBody({
          availabilityWindows: [
            { start: iso(10), end: iso(15), status: 'blocked', reason: `  ${LISTING_REASON}  ` },
            { start: iso(20), end: iso(22), status: 'blocked' },
          ],
        }),
      );
    expect(put.status).toBe(200);
    // The PUT answers the owner's own body.
    expect(put.body.data.availabilityWindows).toEqual([
      expect.objectContaining({ start: iso(10), status: 'blocked', reason: LISTING_REASON }),
      expect.not.objectContaining({ reason: expect.anything() }),
    ]);

    // Trimmed on the way in; a window with no note stores NULL.
    expect(await storedWindows(propertyId)).toEqual([
      { scope: 'listing', status: 'blocked', reason: LISTING_REASON },
      { scope: 'listing', status: 'blocked', reason: null },
    ]);

    const read = await request(publicApp(OWNER)).get(`/api/properties/${propertyId}`).expect(200);
    expect(read.headers['cache-control']).toBe('private, no-store');
    const windows = read.body.data.availabilityWindows as Array<Record<string, unknown>>;
    expect(windows[0]).toMatchObject({ start: iso(10), end: iso(15), reason: LISTING_REASON });
    expect(windows[1]).not.toHaveProperty('reason');

    // The host calendar's block flow: re-send what was read (ids and all) plus
    // one new window. The notes already written survive the replace.
    const reblock = await request(authedApp(OWNER))
      .put(`/api/properties/${propertyId}`)
      .send(
        editBody({
          availabilityWindows: [
            ...windows,
            { start: iso(30), end: iso(31), status: 'blocked', reason: 'second note' },
          ],
        }),
      );
    expect(reblock.status).toBe(200);
    expect((await storedWindows(propertyId)).map((row) => row.reason)).toEqual([
      LISTING_REASON,
      null,
      'second note',
    ]);
  });

  it('keeps a reason on the exchange calendar too, for the owner', async () => {
    const { propertyId } = await seedListing();
    const put = await request(authedApp(OWNER))
      .put(`/api/properties/${propertyId}`)
      .send(
        editBody({
          exchange: {
            mode: 'both',
            availabilityWindows: [
              { start: iso(40), end: iso(45), status: 'blocked', reason: EXCHANGE_REASON },
            ],
          },
        }),
      );
    expect(put.status).toBe(200);
    expect(put.body.data.exchange.availabilityWindows[0]).toMatchObject({
      reason: EXCHANGE_REASON,
    });
    expect(await storedWindows(propertyId)).toEqual([
      { scope: 'exchange', status: 'blocked', reason: EXCHANGE_REASON },
    ]);
  });

  it('refuses a reason over the cap, or one that is not a string', async () => {
    const { propertyId } = await seedListing();
    for (const reason of ['x'.repeat(AVAILABILITY_WINDOW_REASON_MAX_LENGTH + 1), 42]) {
      const res = await request(authedApp(OWNER))
        .put(`/api/properties/${propertyId}`)
        .send(editBody({ availabilityWindows: [{ start: iso(1), end: iso(2), reason }] }));
      expect(res.status).toBe(400);
    }
    expect(await storedWindows(propertyId)).toEqual([]);

    // The cap itself is accepted: the boundary is on the right side.
    const atCap = await request(authedApp(OWNER))
      .put(`/api/properties/${propertyId}`)
      .send(
        editBody({
          availabilityWindows: [
            {
              start: iso(1),
              end: iso(2),
              reason: 'x'.repeat(AVAILABILITY_WINDOW_REASON_MAX_LENGTH),
            },
          ],
        }),
      );
    expect(atCap.status).toBe(200);
  });

  it("answers another account's write with a 404 and changes nothing", async () => {
    const { propertyId } = await seedListing();
    await getDb()
      .insert(propertyAvailabilityWindows)
      .values({
        propertyId,
        scope: 'listing',
        startsAt: new Date(iso(10)),
        endsAt: new Date(iso(15)),
        status: 'blocked',
        reason: LISTING_REASON,
      });

    const res = await request(authedApp(STRANGER))
      .put(`/api/properties/${propertyId}`)
      .send(
        editBody({
          availabilityWindows: [{ start: iso(1), end: iso(2), status: 'blocked', reason: 'mine' }],
        }),
      );
    expect(res.status).toBe(404);
    expect(await storedWindows(propertyId)).toEqual([
      { scope: 'listing', status: 'blocked', reason: LISTING_REASON },
    ]);
  });
});

describe('no public body ever carries the reason', () => {
  let propertyId: string;
  let cityName: string;

  beforeEach(async () => {
    ({ propertyId, cityName } = await seedListing());
    await getDb()
      .insert(propertyAvailabilityWindows)
      .values([
        {
          propertyId,
          scope: 'listing',
          startsAt: new Date(iso(10)),
          endsAt: new Date(iso(15)),
          status: 'blocked',
          reason: LISTING_REASON,
        },
        {
          propertyId,
          scope: 'exchange',
          startsAt: new Date(iso(40)),
          endsAt: new Date(iso(45)),
          status: 'blocked',
          reason: EXCHANGE_REASON,
        },
      ]);
  });

  it('is set on the very rows the public bodies serve (the positive control)', async () => {
    const res = await request(publicApp(OWNER)).get(`/api/properties/${propertyId}`).expect(200);
    const text = JSON.stringify(res.body);
    expect(text).toContain(LISTING_REASON);
    expect(text).toContain(EXCHANGE_REASON);
  });

  /** Bodies that are public for every viewer, the owner included. */
  const alwaysPublic: Array<[string, () => string]> = [
    ['GET /api/properties/:id/availability', () => `/api/properties/${propertyId}/availability`],
    ['GET /api/properties', () => '/api/properties?limit=50'],
    [
      'GET /api/properties/search',
      () => `/api/properties/search?city=${encodeURIComponent(cityName)}&limit=50`,
    ],
    ['GET /api/properties/by-ids', () => `/api/properties/by-ids?ids=${propertyId}`],
    [
      'GET /api/properties/radius',
      () =>
        `/api/properties/radius?longitude=${POINT.longitude}&latitude=${POINT.latitude}&radius=5000&limit=50`,
    ],
  ];

  it.each(alwaysPublic)('%s, anonymous', async (where, path) => {
    const res = await request(publicApp()).get(path());
    expect({ where, status: res.status }).toEqual({ where, status: 200 });
    expectNoReason(res.body, where, [iso(10)]);
  });

  it.each(alwaysPublic)('%s, signed in as somebody else', async (where, path) => {
    const res = await request(publicApp(STRANGER)).get(path());
    expect({ where, status: res.status }).toEqual({ where, status: 200 });
    expectNoReason(res.body, where, [iso(10)]);
  });

  it.each(alwaysPublic)('%s, signed in as the owner', async (where, path) => {
    const res = await request(publicApp(OWNER)).get(path());
    expect({ where, status: res.status }).toEqual({ where, status: 200 });
    expectNoReason(res.body, where, [iso(10)]);
  });

  it('GET /api/properties/:id, anonymous and as somebody else', async () => {
    for (const viewer of [undefined, STRANGER]) {
      const res = await request(publicApp(viewer)).get(`/api/properties/${propertyId}`).expect(200);
      expectNoReason(res.body, `GET /api/properties/:id as ${viewer ?? 'anonymous'}`, [
        iso(10),
        iso(40),
      ]);
    }
  });

  it("the owner's public feed, read by somebody else", async () => {
    const res = await request(authedApp(STRANGER))
      .get(`/api/properties/owner/${OWNER}`)
      .expect(200);
    expectNoReason(res.body, 'GET /api/properties/owner/:oxyUserId', [iso(10), iso(40)]);
  });

  it('the MCP tools a non-owner reaches', async () => {
    const listing = await callTool('getListing', STRANGER, { propertyId });
    expect(listing.isError).toBe(false);
    expectNoReason(listing.structuredContent, 'getListing', [iso(10), iso(40)]);

    const byOwner = await callTool('listPropertiesByOwner', STRANGER, { oxyUserId: OWNER });
    expect(byOwner.isError).toBe(false);
    expectNoReason(byOwner.structuredContent, 'listPropertiesByOwner', [iso(10), iso(40)]);

    for (const account of [STRANGER, OWNER]) {
      const calendar = await callTool('getListingAvailability', account, { propertyId });
      expect(calendar.isError).toBe(false);
      expectNoReason(calendar.structuredContent, `getListingAvailability as ${account}`, [iso(10)]);
    }
  });
});
