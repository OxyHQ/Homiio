/**
 * `GET /api/addresses/:id` is public: the research page of a home answers a
 * signed-out reader (ADR 0001 §2.2 — a street, a building and a unit are
 * "readable unauthenticated", a unit at building precision by default).
 *
 * Behind the session it answered 401, and the address page showed "not found"
 * to everybody signed out. Moving it to the public router is safe because of
 * what it serves (ADR 0003 §9 gives the anonymous reader and a signed-in
 * stranger one row), and this suite asserts that rather than trusting it:
 *
 *  - the PUBLIC router alone answers it, with no session at all, and the
 *    authenticated address router no longer declares it;
 *  - signed out, nothing inside the building leaks — floor, door, free-form
 *    lines, the unit-keyed hash, an exact coordinate or the unit row's own id —
 *    swept by value over the whole body, and floored on the street being there;
 *  - a related caller (the listing owner) still reads `exact`, and that body is
 *    `Cache-Control: private, no-store`; the signed-out one is not marked so;
 *  - `search` and `nearby` are not swallowed as ids by the public route.
 */

import express, { type Express, type RequestHandler } from 'express';
import request from 'supertest';

import addressRoutes from '../../routes/addresses';
import publicRoutes from '../../routes/public';
import { getDb } from '../../db/postgres';
import { addresses } from '../../db/schema';
import { errorHandler } from '../../middlewares/errorHandler';
import { resetGeoTables, seedGeoChain, seedProperty } from '../helpers/postgresGeoFixtures';

const OWNER = 'oxy-public-addr-owner';
const STREET = 'Carrer del Public';
const NUMBER = '17';
const POINT = { longitude: 2.1568123, latitude: 41.4031287 };
const SECRETS = {
  floor: 'FLOOR-PUB-5',
  unit: 'DOOR-PUB-B',
  subunit: 'SUB-PUB-2',
  addressLine: 'LINE-PUB-5B',
  reference: 'REF-PUB-5B',
} as const;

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

/** ONLY the public router, as `server.ts` mounts it ahead of any auth. */
function publicOnly(oxyUserId?: string): Express {
  const app = express();
  app.use(express.json());
  app.use(withSession(oxyUserId));
  app.use('/api', publicRoutes());
  app.use(errorHandler);
  return app;
}

/** Public first, then the authenticated address router behind a session. */
function bothRouters(oxyUserId: string): Express {
  const app = express();
  app.use(express.json());
  app.use(withSession(oxyUserId));
  app.use('/api', publicRoutes());
  app.use('/api/addresses', addressRoutes);
  app.use(errorHandler);
  return app;
}

let countryCounter = 0;

async function seedUnit(): Promise<{ unitId: string }> {
  const chain = await seedGeoChain({
    countryCode: `P${'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[countryCounter++ % 26]}`,
  });
  const [unit] = await getDb()
    .insert(addresses)
    .values({
      countryId: chain.countryId,
      regionId: chain.regionId,
      cityId: chain.cityId,
      countryCode: 'ES',
      street: STREET,
      number: NUMBER,
      postalCode: '08012',
      floor: SECRETS.floor,
      unit: SECRETS.unit,
      subunit: SECRETS.subunit,
      addressLines: [SECRETS.addressLine],
      reference: SECRETS.reference,
      longitude: POINT.longitude,
      latitude: POINT.latitude,
    })
    .returning({ id: addresses.id });
  await seedProperty({
    addressId: unit.id,
    overrides: { oxyUserId: OWNER, status: 'published', isExternal: false },
  });
  return { unitId: unit.id };
}

/** Every key and primitive in a body. */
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

beforeEach(async () => {
  await resetGeoTables();
});

afterAll(async () => {
  await resetGeoTables();
});

describe('GET /api/addresses/:id is public', () => {
  it('answers a signed-out reader from the public router alone, at building precision', async () => {
    const { unitId } = await seedUnit();
    const res = await request(publicOnly()).get(`/api/addresses/${unitId}`);
    expect(res.status).toBe(200);

    // Floor: the place IS served.
    expect(res.body.address).toMatchObject({ street: STREET, number: NUMBER });

    const flat = flatten(res.body);
    const leaked = flat.filter(
      (entry) =>
        Object.values(SECRETS).some((secret) => entry.includes(secret)) ||
        entry === unitId ||
        ['floor', 'unit', 'subunit', 'address_lines', 'reference', 'normalizedKey'].includes(entry),
    );
    expect(leaked).toEqual([]);

    // No exact coordinate: nothing carries the stored seventh decimal.
    expect(JSON.stringify(res.body)).not.toContain(String(POINT.latitude));
    expect(JSON.stringify(res.body)).not.toContain(String(POINT.longitude));

    expect(res.headers['cache-control'] ?? '').not.toContain('private');
  });

  it('answers 404 for a place that does not exist, signed out', async () => {
    await request(publicOnly()).get('/api/addresses/no-such-place').expect(404);
  });

  it('still serves a related caller exact, and never to a shared cache', async () => {
    const { unitId } = await seedUnit();
    const res = await request(publicOnly(OWNER)).get(`/api/addresses/${unitId}`).expect(200);
    expect(res.body.address).toMatchObject({ floor: SECRETS.floor, unit: SECRETS.unit });
    expect(res.headers['cache-control']).toBe('private, no-store');
  });

  it('is no longer declared on the authenticated address router', () => {
    const stack = (
      addressRoutes as unknown as {
        stack: Array<{ route?: { path: string; methods: Record<string, boolean> } }>;
      }
    ).stack;
    const getById = stack.filter(
      (layer) => layer.route?.path === '/:id' && layer.route.methods.get,
    );
    expect(getById).toEqual([]);
  });

  it('passes search and nearby on to the authenticated router instead of reading them as ids', async () => {
    await seedUnit();
    // Public router alone: not its route, so nobody answers.
    await request(publicOnly()).get(`/api/addresses/search?query=${STREET}`).expect(404);

    const search = await request(bothRouters('oxy-public-addr-reader'))
      .get(`/api/addresses/search?query=${encodeURIComponent(STREET)}`)
      .expect(200);
    expect(JSON.stringify(search.body)).toContain(STREET);

    const nearby = await request(bothRouters('oxy-public-addr-reader'))
      .get(`/api/addresses/nearby?lat=${POINT.latitude}&lng=${POINT.longitude}&radius=5000`)
      .expect(200);
    expect(JSON.stringify(nearby.body)).toContain(STREET);
  });
});
