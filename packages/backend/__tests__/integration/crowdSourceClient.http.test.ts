import { OxyServer } from '@oxy.so/core/server';
let mockOxy: OxyServer;
jest.mock('../../services/oxy', () => ({
  get oxyService() {
    return mockOxy;
  },
}));
/**
 * The CrowdSource client must authenticate through the `@oxy.so/core` this
 * backend actually installs.
 *
 * `@crowdsource.you/core` accepts the server structurally, so a drift between the
 * two can type-check and still fail every request. Real loopback HTTP for both
 * Oxy and CrowdSource; only the responses are fixtures.
 */

import http from 'node:http';
import type { AddressInfo } from 'node:net';
import config from '../../config';
import {
  getCrowdSourceClient,
  resetCrowdSourceClient,
} from '../../services/moderation/crowdSourceClient';

const SERVICE_TOKEN = `e30.${Buffer.from(JSON.stringify({ type: 'service', authority: 'first_party', exp: Math.floor(Date.now() / 1000) + 300 })).toString('base64url')}.signature`;
const APPLICATION_ID = 'app_0123456789abcdef0123456789abcdef';
const requests: Array<{ method: string; path: string; authorization?: string }> = [];
let server: http.Server;
let refuseTenantLookups = false;
let savedBaseUrl: string | undefined;
const savedEnv: Record<string, string | undefined> = {};
const ENV = ['OXY_API_URL', 'OXY_SERVICE_API_KEY', 'OXY_SERVICE_API_SECRET'] as const;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    requests.push({
      method: req.method ?? '',
      path: req.url ?? '',
      authorization: req.headers.authorization,
    });
    req.resume();
    res.setHeader('content-type', 'application/json');
    if (req.url === '/auth/service-token/workload/challenge') {
      res.end(JSON.stringify({ nonce: 'fixture' }));
    } else if (req.url === '/auth/service-token/workload') {
      res.end(JSON.stringify({ token: SERVICE_TOKEN, expiresIn: 3600 }));
    } else if (req.url === '/v1/applications/me' && refuseTenantLookups) {
      res.statusCode = 403;
      res.end('{}');
    } else if (req.url === '/v1/applications/me') {
      res.end(JSON.stringify({ applicationId: APPLICATION_ID }));
    } else if (req.method === 'POST' && req.url === '/v1/reports') {
      res.statusCode = 202;
      res.end(
        JSON.stringify({
          reportId: 'rpt_fixture',
          caseId: 'case_fixture',
          status: 'received',
          merged: false,
        }),
      );
    } else if (req.method === 'PUT' && req.url === `/v1/me/reputation/bindings/${APPLICATION_ID}`) {
      res.statusCode = 204;
      res.end();
    } else if (req.url === '/v1/reputation/rules') {
      res.end(JSON.stringify({ version: 4, rules: [] }));
    } else {
      res.statusCode = 404;
      res.end('{}');
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  // `localhost`, not 127.0.0.1: the SDK refuses a plain-http base URL anywhere else.
  const origin = `http://localhost:${(server.address() as AddressInfo).port}`;

  for (const name of ENV) savedEnv[name] = process.env[name];
  process.env.OXY_API_URL = origin;
  mockOxy = new OxyServer({
    baseURL: origin,
    workloadCredentials: async () => ({ AccessKeyId: 'fixture', SecretAccessKey: 'fixture' }),
  });
  savedBaseUrl = config.crowdSource.baseUrl;
  config.crowdSource.baseUrl = origin;
  resetCrowdSourceClient();
});

afterAll(async () => {
  resetCrowdSourceClient();
  mockOxy.dispose();
  config.crowdSource.baseUrl = savedBaseUrl;
  for (const name of ENV) {
    if (savedEnv[name] === undefined) Reflect.deleteProperty(process.env, name);
    else process.env[name] = savedEnv[name];
  }
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('CrowdSource client on the installed Oxy SDK', () => {
  it('mints an Oxy service token and presents it when delivering a report', async () => {
    await expect(
      getCrowdSourceClient().reports.create({
        externalReportId: 'report_fixture_1',
        subject: { externalId: 'property_fixture_1', type: 'commerce.listing' },
        content: 'A listing reported in a test.',
        allegations: ['integrity.spam'],
      }),
    ).resolves.toMatchObject({ reportId: 'rpt_fixture', caseId: 'case_fixture', merged: false });

    expect(requests.some((request) => request.path === '/auth/service-token/workload')).toBe(true);
    const delivery = requests.find(
      (request) => request.method === 'POST' && request.path === '/v1/reports',
    );
    expect(delivery?.authorization).toBe(`Bearer ${SERVICE_TOKEN}`);
  });

  it('reads the reputation catalog as the Homiio service', async () => {
    await expect(getCrowdSourceClient().reputation.rules()).resolves.toEqual({
      version: 4,
      rules: [],
    });

    const read = requests.find((request) => request.path === '/v1/reputation/rules');
    expect(read?.authorization).toBe(`Bearer ${SERVICE_TOKEN}`);
  });

  it('binds an identity with the person’s token and no service credential', async () => {
    await getCrowdSourceClient().reputation.bindIdentity('the-persons-token');

    const binding = requests.find((request) => request.method === 'PUT');
    expect(binding?.path).toBe(`/v1/me/reputation/bindings/${APPLICATION_ID}`);
    expect(binding?.authorization).toBe('Bearer the-persons-token');
  });

  it('keeps one client, and replaces one whose tenant lookup failed', async () => {
    resetCrowdSourceClient();
    refuseTenantLookups = true;
    const failed = getCrowdSourceClient();
    await expect(Promise.resolve(failed.applicationId)).rejects.toThrow();
    refuseTenantLookups = false;

    const replacement = getCrowdSourceClient();
    expect(replacement).not.toBe(failed);
    await expect(Promise.resolve(replacement.applicationId)).resolves.toBe(APPLICATION_ID);
    expect(getCrowdSourceClient()).toBe(replacement);
  });
});
