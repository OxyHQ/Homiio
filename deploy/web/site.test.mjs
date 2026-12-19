/**
 * The built Bloom web app's Worker (`packages/native/.bloom/dist/web-worker/index.js`, Bloom ADR 0013) answers what the Expo web
 * app's Worker answered on homiio.com (main's `packages/frontend/worker/` and its tests `webSeo.test.ts`, `appAssociation.test.ts`):
 * the site's files as files, the App Links file naming `com.homiio.app`, the app's page for its routes, a real 404 for an address no
 * route has, and `noindex` on the beta. Run after `deploy/web/build.sh`:
 *
 *   node --test deploy/web/site.test.mjs
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dist = join(root, 'packages', 'native', '.bloom', 'dist');
const web = join(dist, 'web');
const workerFile = join(dist, 'web-worker', 'index.js');
assert.ok(existsSync(workerFile), `${workerFile} is missing: run deploy/web/build.sh first`);
const worker = (await import(pathToFileURL(workerFile).href)).default;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.css': 'text/css; charset=utf-8',
};

/** The build's files as the asset server answers them: a file by its path, else a 404 (`not_found_handling = "none"`). */
const ASSETS = {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    const file = join(web, decodeURIComponent(pathname === '/' ? '/index.html' : pathname));
    if (
      !file.startsWith(web) ||
      pathname === '/_headers' ||
      !existsSync(file) ||
      !statSync(file).isFile()
    ) {
      return new Response('Not found', { status: 404 });
    }
    return new Response(readFileSync(file), {
      headers: { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' },
    });
  },
};

const ask = (path, { host = 'homiio.com', accept = 'text/html' } = {}) =>
  worker.fetch(
    new Request(`https://${host}${path}`, { headers: { accept }, redirect: 'manual' }),
    { ASSETS },
    { waitUntil() {} },
  );

describe("the site's files (main: worker/index.js)", () => {
  for (const path of ['/robots.txt', '/sitemap.xml', '/llms.txt', '/manifest.json']) {
    it(`${path} is the file`, async () => {
      const response = await ask(path, { accept: '*/*' });
      assert.equal(response.status, 200);
      assert.ok(!(response.headers.get('content-type') ?? '').startsWith('text/html'));
    });
  }
  it('the sitemap lists the home page', async () => {
    const body = await (await ask('/sitemap.xml', { accept: '*/*' })).text();
    assert.match(body, /<loc>https:\/\/homiio\.com\/<\/loc>/);
  });
});

describe('App Links (main: appAssociation.test.ts)', () => {
  it('names com.homiio.app and the Oxy release certificate', async () => {
    const response = await ask('/.well-known/assetlinks.json', { accept: 'application/json' });
    assert.equal(response.status, 200);
    const links = JSON.parse(await response.text());
    assert.equal(links[0].target.package_name, 'com.homiio.app');
    assert.equal(links[0].target.sha256_cert_fingerprints.length, 1);
  });
});

describe("the app's pages (main: webSeo.test.ts)", () => {
  // Each ported route joins this list (docs/bloom-parity.md).
  for (const path of [
    '/',
    '/inbox',
    '/notifications',
    '/profile',
    '/profile/edit',
    '/profile/subscriptions',
    '/settings',
    '/settings/currency',
    '/settings/language',
    '/settings/notifications',
    '/sindi/shared/abc123',
    '/saved',
    '/saved/alerts',
    '/saved/alerts/al1',
    '/saved/f1',
    '/saved/f1/edit',
    '/saved/notes',
    '/saved/watches/w1',
    '/applications',
    '/applications/a1',
    '/landlord/applications',
    '/landlord/applications/a1',
    '/viewings',
    '/exchange/requests',
    '/exchange/x1',
    '/host/reservations',
    '/maintenance/new',
    '/stays',
    '/properties/create',
    '/properties/my',
    '/properties/drafts',
    '/properties/p1/viewing-availability',
    '/tips',
    '/tips/a-tip',
    '/donate',
    '/agent',
    '/contracts',
    '/contracts/c1',
    '/contracts/new',
    '/my-home',
    '/maintenance/m1',
    '/reservations/r1',
    '/host/calendar',
    '/roommates',
    '/roommates/r1',
    '/roommates/preferences',
    '/properties',
    '/properties/city/c1',
    '/properties/type/apartment',
    '/properties/recently-viewed',
    '/explore',
    '/search',
    '/search/flats',
    '/explore/flats',
    '/reviews',
    '/reviews/city/c1',
    '/reviews/neighborhood/n1',
    '/reviews/write',
    '/addresses/a1',
    '/agency/an-agency',
    '/insights',
    '/evictions',
    '/evictions/e1',
    '/evictions/new',
    '/properties/p1',
    '/properties/p1/apply',
    '/properties/p1/book-viewing',
    '/properties/p1/report',
  ]) {
    it(`${path} answers the page`, async () => {
      const response = await ask(path);
      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-type') ?? '', /text\/html/);
    });
  }
  it('an address no route has is a 404 with noindex', async () => {
    const response = await ask('/nope/nothing/here');
    assert.equal(response.status, 404);
    assert.match(response.headers.get('x-robots-tag') ?? '', /noindex/);
  });
  it('the beta is kept out of search results', async () => {
    const response = await ask('/', { host: 'beta.homiio.com' });
    assert.match(response.headers.get('x-robots-tag') ?? '', /noindex/);
  });
});
