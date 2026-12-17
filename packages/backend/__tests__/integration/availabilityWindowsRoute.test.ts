/**
 * `PUT /api/properties/:propertyId/availability-windows` — the listing calendar
 * replaced on its own, through the REAL routers and a REAL Postgres.
 *
 * It exists because the host calendar's block flow sent `{ availabilityWindows }`
 * to the listing edit, whose validator needs the whole form (type, offerings,
 * address), so blocking dates answered 400. What this suite pins:
 *
 *  - the owner replaces the calendar with only the windows, reasons included,
 *    and reads them back as `{ id, start, end, status, reason? }`;
 *  - nothing else on the listing moves — every column but `updated_at`, and the
 *    exchange calendar;
 *  - another account gets a 404 and nothing changes;
 *  - the public calendar still never carries a reason;
 *  - the `setAvailabilityWindows` tool is the same use case under the same rules.
 */

import express, { type Express, type RequestHandler } from 'express';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { AVAILABILITY_WINDOW_REASON_MAX_LENGTH } from '@homiio/shared-types';

import apiRoutes from '../../routes';
import publicRoutes from '../../routes/public';
import { getDb } from '../../db/postgres';
import { properties, propertyAvailabilityWindows } from '../../db/schema';
import { errorHandler } from '../../middlewares/errorHandler';
import { callTool } from '../helpers/capabilityHarness';
import { resetGeoTables, seedListingWithGeo } from '../helpers/postgresGeoFixtures';

const OWNER = 'oxy-calendar-owner';
const STRANGER = 'oxy-calendar-stranger';
const REASON = 'REASON-CAL-4K family visit';
const EXCHANGE_REASON = 'REASON-CAL-EXCHANGE kept';

const DAY = 24 * 60 * 60 * 1000;
const BASE = Date.UTC(2031, 5, 1);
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

function authedApp(oxyUserId: string): Express {
  const app = express();
  app.use(express.json());
  app.use(withSession(oxyUserId));
  app.use('/api', apiRoutes());
  app.use(errorHandler);
  return app;
}

function publicApp(oxyUserId?: string): Express {
  const app = express();
  app.use(express.json());
  app.use(withSession(oxyUserId));
  app.use('/api', publicRoutes());
  app.use(errorHandler);
  return app;
}

let countryCounter = 0;
async function seedListing(): Promise<string> {
  const { propertyId } = await seedListingWithGeo({
    countryCode: `W${'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[countryCounter++ % 26]}`,
    overrides: {
      oxyUserId: OWNER,
      status: 'published',
      isExternal: false,
      description: 'A flat whose fields must not move',
      offerings: ['short_term_rent', 'exchange'],
      shortTermRentNightlyRate: 90,
      shortTermRentCurrency: 'EUR',
      exchangeMode: 'both',
      maxGuests: 3,
    },
  });
  // The exchange calendar, which a listing-calendar replace must leave alone.
  await getDb()
    .insert(propertyAvailabilityWindows)
    .values({
      propertyId,
      scope: 'exchange',
      startsAt: new Date(iso(60)),
      endsAt: new Date(iso(65)),
      status: 'blocked',
      reason: EXCHANGE_REASON,
    });
  return propertyId;
}

async function storedWindows(propertyId: string) {
  return getDb()
    .select({
      scope: propertyAvailabilityWindows.scope,
      start: propertyAvailabilityWindows.startsAt,
      status: propertyAvailabilityWindows.status,
      reason: propertyAvailabilityWindows.reason,
    })
    .from(propertyAvailabilityWindows)
    .where(eq(propertyAvailabilityWindows.propertyId, propertyId))
    .orderBy(propertyAvailabilityWindows.startsAt);
}

/** Every column of the listing row except the one a calendar change touches. */
async function listingColumns(propertyId: string) {
  const [row] = await getDb().select().from(properties).where(eq(properties.id, propertyId));
  const { updatedAt: _updatedAt, searchVector: _searchVector, ...rest } = row;
  return rest;
}

const put = (oxyUserId: string, propertyId: string, body: unknown) =>
  request(authedApp(oxyUserId))
    .put(`/api/properties/${propertyId}/availability-windows`)
    .send(body as object);

beforeEach(async () => {
  await resetGeoTables();
});

afterAll(async () => {
  await resetGeoTables();
});

describe('PUT /api/properties/:propertyId/availability-windows', () => {
  it('lets the owner block dates with a reason, and reads them back', async () => {
    const propertyId = await seedListing();

    const res = await put(OWNER, propertyId, {
      availabilityWindows: [
        { start: iso(10), end: iso(13), status: 'blocked', reason: REASON },
        { start: iso(20), end: iso(21), status: 'blocked' },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      propertyId,
      availabilityWindows: [
        { id: expect.any(String), start: iso(10), end: iso(13), status: 'blocked', reason: REASON },
        { id: expect.any(String), start: iso(20), end: iso(21), status: 'blocked' },
      ],
    });

    const read = await request(publicApp(OWNER)).get(`/api/properties/${propertyId}`).expect(200);
    expect(read.body.data.availabilityWindows).toEqual(res.body.data.availabilityWindows);

    // Re-sending what was read plus one more keeps the earlier note.
    const again = await put(OWNER, propertyId, {
      availabilityWindows: [
        ...read.body.data.availabilityWindows,
        { start: iso(30), end: iso(31), status: 'blocked', reason: 'second' },
      ],
    });
    expect(again.status).toBe(200);
    expect(
      (await storedWindows(propertyId))
        .filter((row) => row.scope === 'listing')
        .map((row) => row.reason),
    ).toEqual([REASON, null, 'second']);
  });

  it('leaves every other field of the listing, and its exchange calendar, as it was', async () => {
    const propertyId = await seedListing();
    const before = await listingColumns(propertyId);

    const res = await put(OWNER, propertyId, {
      availabilityWindows: [{ start: iso(10), end: iso(13), status: 'blocked', reason: REASON }],
    });
    expect(res.status).toBe(200);

    expect(await listingColumns(propertyId)).toEqual(before);
    // Vacuity floor: the comparison is over a real row, not two empty objects.
    expect(before.description).toBe('A flat whose fields must not move');
    expect(await storedWindows(propertyId)).toEqual([
      { scope: 'listing', start: new Date(iso(10)), status: 'blocked', reason: REASON },
      { scope: 'exchange', start: new Date(iso(60)), status: 'blocked', reason: EXCHANGE_REASON },
    ]);

    // An empty list clears the listing calendar, and still only that one.
    expect((await put(OWNER, propertyId, { availabilityWindows: [] })).status).toBe(200);
    expect(await storedWindows(propertyId)).toEqual([
      { scope: 'exchange', start: new Date(iso(60)), status: 'blocked', reason: EXCHANGE_REASON },
    ]);
  });

  it("answers another account's write with a 404 and changes nothing", async () => {
    const propertyId = await seedListing();
    await put(OWNER, propertyId, {
      availabilityWindows: [{ start: iso(10), end: iso(13), status: 'blocked', reason: REASON }],
    }).expect(200);
    const before = await storedWindows(propertyId);
    const columns = await listingColumns(propertyId);

    const res = await put(STRANGER, propertyId, {
      availabilityWindows: [{ start: iso(1), end: iso(2), status: 'blocked', reason: 'mine' }],
    });
    expect(res.status).toBe(404);
    expect(await storedWindows(propertyId)).toEqual(before);
    expect(await listingColumns(propertyId)).toEqual(columns);
    expect(before).toHaveLength(2);
  });

  it('validates the windows as the listing edit does', async () => {
    const propertyId = await seedListing();
    const refused: Array<[string, unknown]> = [
      ['no array', {}],
      ['not an array', { availabilityWindows: 'soon' }],
      ['no start', { availabilityWindows: [{ end: iso(2) }] }],
      ['bad date', { availabilityWindows: [{ start: 'tomorrow', end: iso(2) }] }],
      ['end before start', { availabilityWindows: [{ start: iso(3), end: iso(2) }] }],
      ['end equals start', { availabilityWindows: [{ start: iso(3), end: iso(3) }] }],
      ['bad status', { availabilityWindows: [{ start: iso(1), end: iso(2), status: 'gone' }] }],
      [
        'reason over the cap',
        {
          availabilityWindows: [
            {
              start: iso(1),
              end: iso(2),
              reason: 'x'.repeat(AVAILABILITY_WINDOW_REASON_MAX_LENGTH + 1),
            },
          ],
        },
      ],
      ['reason not a string', { availabilityWindows: [{ start: iso(1), end: iso(2), reason: 7 }] }],
    ];
    for (const [why, body] of refused) {
      const res = await put(OWNER, propertyId, body);
      expect({ why, status: res.status }).toEqual({ why, status: 400 });
    }
    expect((await storedWindows(propertyId)).filter((row) => row.scope === 'listing')).toEqual([]);
  });

  it('never puts the reason on the public calendar', async () => {
    const propertyId = await seedListing();
    await put(OWNER, propertyId, {
      availabilityWindows: [{ start: iso(10), end: iso(13), status: 'blocked', reason: REASON }],
    }).expect(200);

    for (const viewer of [undefined, STRANGER, OWNER]) {
      const res = await request(publicApp(viewer))
        .get(`/api/properties/${propertyId}/availability`)
        .expect(200);
      const text = JSON.stringify(res.body);
      // Floor: the blocked window IS served, only without its note.
      expect(res.body.data.windows).toEqual(
        expect.arrayContaining([{ start: iso(10), end: iso(13), status: 'blocked' }]),
      );
      expect({ viewer, leaked: text.includes('REASON-CAL') || text.includes('"reason"') }).toEqual({
        viewer,
        leaked: false,
      });
    }
  });
});

describe('the setAvailabilityWindows tool', () => {
  it('replaces the owner’s calendar, and answers a stranger PROPERTY_NOT_FOUND', async () => {
    const propertyId = await seedListing();

    const mine = await callTool('setAvailabilityWindows', OWNER, {
      propertyId,
      availabilityWindows: [{ start: iso(10), end: iso(13), status: 'blocked', reason: REASON }],
    });
    expect(mine.isError).toBe(false);
    expect(mine.structuredContent.data).toMatchObject({
      propertyId,
      availabilityWindows: [{ start: iso(10), end: iso(13), status: 'blocked', reason: REASON }],
    });

    const foreign = await callTool('setAvailabilityWindows', STRANGER, {
      propertyId,
      availabilityWindows: [],
    });
    expect(foreign.error).toMatchObject({ code: 'PROPERTY_NOT_FOUND', status: 404 });
    expect((await storedWindows(propertyId)).map((row) => row.reason)).toEqual([
      REASON,
      EXCHANGE_REASON,
    ]);

    const invalid = await callTool('setAvailabilityWindows', OWNER, {
      propertyId,
      availabilityWindows: [{ start: iso(3), end: iso(2) }],
    });
    expect(invalid.error).toMatchObject({ status: 400 });
  });
});
