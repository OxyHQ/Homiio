/**
 * The scraper health probe reads its two numbers — how many external listings
 * exist and when the stalest was last touched — in ONE statement.
 *
 * They were two statements, each a sequential scan of the whole `properties`
 * heap (every listing is external, and `updated_at` is unindexed). The single
 * statement must answer exactly what the pair answered, so this compares it
 * with each half asked on its own, over listings of both kinds.
 */

import { eq, sql } from 'drizzle-orm';

import { getDb } from '../../db/postgres';
import { readExternalPropertyHealth } from '../../db/properties/propertyWrites';
import { properties } from '../../db/schema';
import {
  resetGeoTables,
  seedAddress,
  seedGeoChain,
  seedProperty,
} from '../helpers/postgresGeoFixtures';

/** The two halves as the probe used to ask them, one statement each. */
async function separately(): Promise<{ total: number; oldestUpdate: Date | null }> {
  const [count] = await getDb()
    .select({ total: sql<number>`count(*)::int` })
    .from(properties)
    .where(eq(properties.isExternal, true));
  const [oldest] = await getDb()
    .select({ oldest: sql<Date | null>`min(${properties.updatedAt})` })
    .from(properties)
    .where(eq(properties.isExternal, true));
  return { total: count?.total ?? 0, oldestUpdate: oldest?.oldest ?? null };
}

beforeEach(async () => {
  await resetGeoTables();
});

afterAll(async () => {
  await resetGeoTables();
});

describe('readExternalPropertyHealth', () => {
  it('reports no external listings as zero and no date, as the pair did', async () => {
    expect(await readExternalPropertyHealth()).toEqual({ total: 0, oldestUpdate: null });
    expect(await readExternalPropertyHealth()).toEqual(await separately());
  });

  it('counts only external listings and dates the stalest of them', async () => {
    const chain = await seedGeoChain({ cityName: 'Valencia', countryCode: 'ES-eh' });
    const updatedAts = [
      new Date('2026-11-01T10:00:00.000Z'),
      new Date('2026-10-15T08:30:00.000Z'),
      new Date('2026-11-20T23:59:59.000Z'),
    ];
    for (const [index, updatedAt] of updatedAts.entries()) {
      const addressId = await seedAddress({ chain, street: `Carrer Extern ${index}` });
      await seedProperty({
        addressId,
        idShape: 'generated',
        overrides: {
          isExternal: true,
          source: 'fixture',
          sourceId: `health-${index}`,
          sourceUrl: `https://fixtures.homiio.com/health-${index}`,
          updatedAt,
        },
      });
    }
    // An internal listing touched EARLIER than every external one: it must not
    // be counted and must not become the "stalest external listing".
    const internalAddress = await seedAddress({ chain, street: 'Carrer Intern 1' });
    await seedProperty({
      addressId: internalAddress,
      idShape: 'generated',
      overrides: { isExternal: false, updatedAt: new Date('2025-01-01T00:00:00.000Z') },
    });

    const health = await readExternalPropertyHealth();
    expect(health.total).toBe(3);
    expect(new Date(health.oldestUpdate as Date).toISOString()).toBe('2026-10-15T08:30:00.000Z');
    expect(health).toEqual(await separately());
  });
});
