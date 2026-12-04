/**
 * homiio.com's Worker: the Expo web export, with real pages, real files and real 404s.
 *
 * The export is one `index.html`, and the asset server answers a miss with a 404
 * (`not_found_handling = "none"`). What a miss means is decided here: an address the app has a
 * screen for (`app-routes.generated.json`) is the shell with a 200, anything else is a 404, and
 * a missing file is never answered with HTML.
 *
 * Response headers of the asset files are owned by `public/_headers`.
 */
import { handleWellKnown } from './appAssociation.js';
import patterns from './app-routes.generated.json';
import { renderHome } from './document.js';
import { HOME_UPDATED, HOME_URL, PRIVATE_PATHS } from './pages.js';

/** Expo Router's own matchers for `app/` (`scripts/generate-app-routes.js`). */
const APP_ROUTES = patterns.map((pattern) => new RegExp(pattern));
const ROUTE_GROUP = /\/\([^/]+\)/g;

/** Whether a screen of the app may be listed. A route-group spelling is a duplicate address. */
function isListable(pathname) {
  if (pathname.search(ROUTE_GROUP) !== -1) return false;
  const path = pathname.replace(/(.)\/$/, '$1');
  return !PRIVATE_PATHS.some((privatePath) => privatePath.test(path));
}

/** Only pages whose content is in the HTML: today, the home page. */
function sitemap() {
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${HOME_URL}</loc><lastmod>${HOME_UPDATED}</lastmod></url></urlset>
`;
  return new Response(body, {
    headers: {
      'content-type': 'application/xml; charset=utf-8',
      'cache-control': 'public, max-age=3600',
      'x-content-type-options': 'nosniff',
    },
  });
}

function missingFile() {
  return new Response('Not Found', {
    status: 404,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

/**
 * The app shell as the page at this address. A 404 page is still the shell, so the app draws its
 * own not-found screen.
 */
async function page(request, env) {
  const url = new URL(request.url);
  const { pathname } = url;
  const found = pathname === '/' || APP_ROUTES.some((route) => route.test(pathname));
  // No screen and it names a file: an old tab asking for last release's bundle, say.
  if (!found && /\.[a-z0-9]+$/i.test(pathname)) return missingFile();

  const shell = await env.ASSETS.fetch(new Request(new URL('/', url)));
  if (!shell.ok) return shell;
  const html = pathname === '/' ? renderHome(await shell.text()) : await shell.text();

  const headers = new Headers(shell.headers);
  // The asset's validators describe the shell, not this page.
  headers.delete('content-encoding');
  headers.delete('content-length');
  headers.delete('etag');
  headers.set('content-type', 'text/html; charset=utf-8');
  if (!found || !isListable(pathname)) headers.set('x-robots-tag', 'noindex, nofollow');
  if (!found) headers.set('cache-control', 'no-store');
  return new Response(request.method === 'HEAD' ? null : html, {
    status: found ? 200 : 404,
    headers,
  });
}

export default {
  async fetch(request, env) {
    // `/.well-known/` is answered here (App Links); everything else is the app.
    const association = handleWellKnown(request);
    if (association) return association;

    const { pathname } = new URL(request.url);
    if (pathname === '/sitemap.xml') return sitemap();

    const isRead = request.method === 'GET' || request.method === 'HEAD';
    if (isRead && pathname === '/') return page(request, env);

    const response = await env.ASSETS.fetch(request);
    if (isRead && response.status === 404) return page(request, env);

    if (pathname === '/llms.txt' && response.ok) {
      const llms = new Response(response.body, response);
      llms.headers.set('content-type', 'text/plain; charset=utf-8');
      return llms;
    }
    if (
      /^\/illustrations\/[a-zA-Z-]+\.svg\.gz$/.test(pathname) &&
      (response.status === 200 || response.status === 304) &&
      !response.headers.get('content-type')?.startsWith('text/html')
    ) {
      const headers = new Headers(response.headers);
      headers.set('Content-Type', 'image/svg+xml; charset=utf-8');
      headers.set('Content-Encoding', 'gzip');
      return new Response(response.body, {
        status: response.status,
        headers,
        encodeBody: 'manual',
      });
    }
    return response;
  },
};
