/**
 * Which real actions queue a reputation report, and what each row carries,
 * against the REAL Postgres: a lease every party signed, published reviews, and
 * the refusals that keep a self-claim or unmatched signatures out.
 */

import { eq } from 'drizzle-orm';
import { uuidv7 } from '@oxy.so/db';
import { ExchangeRequestStatus, PropertyStatus } from '@homiio/shared-types';

import { getDb } from '../../db/postgres';
import {
  exchangeRequests,
  exchangeReviews,
  leaseCoTenants,
  leases,
  reputationOutbox,
} from '../../db/schema';
import { writeExchangeReview } from '../../domain/exchanges';
import { signLease, updateLease } from '../../domain/leases';
import { callTool } from '../helpers/capabilityHarness';
import { resetGeoTables, seedListingWithGeo } from '../helpers/postgresGeoFixtures';

const LANDLORD = 'oxy-rep-landlord';
const TENANT = 'oxy-rep-tenant';
const GUARANTOR = 'oxy-rep-guarantor';

let counter = 0;

async function seedLease(
  input: { tenant?: string; guarantor?: string } = {},
): Promise<{ leaseId: string }> {
  counter += 1;
  const { propertyId } = await seedListingWithGeo({
    countryCode: `R${counter.toString().padStart(2, '0')}`,
    cityName: `Reputeville ${counter}`,
    overrides: { status: PropertyStatus.PUBLISHED, oxyUserId: LANDLORD },
  });
  const [lease] = await getDb()
    .insert(leases)
    .values({
      propertyId,
      landlordOxyUserId: LANDLORD,
      tenantOxyUserId: input.tenant ?? TENANT,
      leaseTermsStartDate: new Date('2026-01-01T00:00:00.000Z'),
      leaseTermsEndDate: new Date('2026-12-31T00:00:00.000Z'),
      rentDetailsMonthlyRent: 1200,
      rentDetailsCurrency: 'EUR',
      rentDetailsDueDate: 1,
      rentDetailsSecurityDeposit: 2400,
    })
    .returning({ id: leases.id });
  if (input.guarantor) {
    await getDb()
      .insert(leaseCoTenants)
      .values({ leaseId: lease.id, oxyUserId: input.guarantor, role: 'guarantor' });
  }
  return { leaseId: lease.id };
}

const sign = (leaseId: string, as: string) => signLease(as, leaseId, { acceptTerms: true });

const queued = () => getDb().select().from(reputationOutbox);

async function reset(): Promise<void> {
  const db = getDb();
  await db.delete(reputationOutbox);
  await db.delete(exchangeReviews);
  await db.delete(exchangeRequests);
  await db.delete(leases);
  await resetGeoTables();
}

beforeEach(reset);
afterAll(reset);

describe('a formalised lease', () => {
  it('queues each side naming the other, only once every signature is in', async () => {
    const { leaseId } = await seedLease({ guarantor: GUARANTOR });
    await sign(leaseId, LANDLORD);
    await sign(leaseId, TENANT);
    expect(await queued()).toHaveLength(0);

    await sign(leaseId, GUARANTOR);
    const rows = await queued();
    expect(rows.map((row) => [row.oxyUserId, row.actorOxyUserId]).sort()).toEqual([
      [LANDLORD, TENANT],
      [TENANT, LANDLORD],
    ]);
    for (const row of rows) {
      expect(row).toMatchObject({
        kind: 'award',
        ruleId: 'agreement_formalized',
        evidenceKind: 'signed_event',
        status: 'pending',
        attempts: 0,
      });
      expect(row.evidenceDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
      // Opaque: CrowdSource is never told which lease it was.
      expect(row.evidenceReference).toBe(row.id);
      expect(JSON.stringify([row.id, row.evidenceReference])).not.toContain(leaseId);
    }

    // A repeated signature records nothing and queues nothing.
    await sign(leaseId, TENANT);
    expect(await queued()).toHaveLength(2);
  });

  it('reports nothing when one account is on both sides', async () => {
    const { leaseId } = await seedLease({ tenant: LANDLORD });
    await sign(leaseId, LANDLORD);
    const [lease] = await getDb().select().from(leases).where(eq(leases.id, leaseId));
    expect(lease.status).toBe('active');
    expect(await queued()).toHaveLength(0);
  });

  it('reports nothing when the signatures cover different terms', async () => {
    const { leaseId } = await seedLease();
    await sign(leaseId, TENANT);
    await updateLease(LANDLORD, leaseId, { notes: 'Amended after the tenant signed' });
    await sign(leaseId, LANDLORD);
    const [lease] = await getDb().select().from(leases).where(eq(leases.id, leaseId));
    expect(lease.status).toBe('active');
    expect(await queued()).toHaveLength(0);
  });
});

describe('a published review', () => {
  it('queues content_published for the author, with no actor and no review id', async () => {
    const author = `oxy-rep-author-${uuidv7().slice(-8)}`;
    const result = await callTool('writeReview', author, {
      address: {
        street: `Carrer Reputacio ${author}`,
        number: '10',
        city: `Barcelona ${author}`,
        state: 'Catalonia',
        country: 'Spain',
        countryCode: 'ES',
        postal_code: '08013',
        latitude: '41.39',
        longitude: '2.17',
      },
      review: {
        title: 'A decent flat on the whole',
        opinion: 'Bright, quiet and well kept for the two years.',
        rating: 4,
        recommendation: true,
        price: 1000,
        currency: 'EUR',
        livedFrom: '2020-01-01',
        livedTo: '2021-01-01',
      },
    });
    if (result.isError) throw new Error(JSON.stringify(result.error));
    const reviewId = (result.structuredContent.review as { id: string }).id;

    const [row, ...rest] = await queued();
    expect(rest).toHaveLength(0);
    expect(row).toMatchObject({
      kind: 'award',
      ruleId: 'content_published',
      oxyUserId: author,
      actorOxyUserId: null,
      evidenceKind: 'signed_event',
      evidenceReference: row.id,
    });
    expect(row.id).not.toBe(reviewId);
  });

  it('queues content_published for an exchange review, once', async () => {
    const { propertyId } = await seedListingWithGeo({
      countryCode: 'RX',
      overrides: { status: PropertyStatus.PUBLISHED, oxyUserId: LANDLORD },
    });
    const [exchange] = await getDb()
      .insert(exchangeRequests)
      .values({
        mode: 'host',
        requesterOxyUserId: TENANT,
        hostOxyUserId: LANDLORD,
        propertyId,
        requestedWindowStart: new Date('2026-01-01T00:00:00.000Z'),
        requestedWindowEnd: new Date('2026-01-08T00:00:00.000Z'),
        status: ExchangeRequestStatus.COMPLETED,
      })
      .returning({ id: exchangeRequests.id });

    await writeExchangeReview(TENANT, { exchangeRequestId: exchange.id, rating: 5 });
    await expect(
      writeExchangeReview(TENANT, { exchangeRequestId: exchange.id, rating: 4 }),
    ).rejects.toMatchObject({ code: 'ALREADY_REVIEWED' });

    const rows = await queued();
    expect(rows.map((row) => [row.ruleId, row.oxyUserId])).toEqual([['content_published', TENANT]]);
  });
});
