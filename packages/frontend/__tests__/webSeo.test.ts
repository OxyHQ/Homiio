/**
 * @jest-environment node
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

// The Worker is plain JS outside this project's TypeScript program (it is not in
// `tsconfig.json`'s file list), so it is loaded with `require` and typed here.
const worker = require('../worker/index.js').default as {
  fetch: (request: Request, env: unknown) => Promise<Response>;
};
const { HOME_UPDATED, SITE_DESCRIPTION, SITE_TITLE } = require('../worker/pages.js') as {
  HOME_UPDATED: string;
  SITE_DESCRIPTION: string;
  SITE_TITLE: string;
};
const { appRoutePatterns } = require('../scripts/generate-app-routes.js') as {
  appRoutePatterns: () => string[];
};
const committedPatterns = require('../worker/app-routes.generated.json') as string[];

const publicFile = (name: string) => readFileSync(path.join(__dirname, '../public', name), 'utf8');

/** The real HTML template, so a change to its tags is seen here. */
const SHELL = publicFile('index.html').replace('%WEB_TITLE%', 'Homiio');

/** The asset server with `not_found_handling = "none"`: the files it has, else a 404. */
const FILES: Record<string, [string, string]> = {
  '/': [SHELL, 'text/html; charset=utf-8'],
  '/llms.txt': [publicFile('llms.txt'), 'text/plain'],
  '/robots.txt': [publicFile('robots.txt'), 'text/plain'],
};
const env = {
  ASSETS: {
    fetch: async (request: Request) => {
      const file = FILES[new URL(request.url).pathname];
      return file
        ? new Response(file[0], { headers: { 'content-type': file[1], etag: '"shell"' } })
        : new Response('', { status: 404 });
    },
  },
};

const get = (pathname: string, method = 'GET') =>
  worker.fetch(new Request(`https://homiio.com${pathname}`, { method }), env);

const count = (html: string, pattern: RegExp) => html.match(pattern)?.length ?? 0;

describe('app routes', () => {
  it('has the committed route patterns in step with app/ (bun run generate:routes)', () => {
    expect(committedPatterns).toEqual(appRoutePatterns());
  });

  it('answers public screens 200 with the plain shell, free to be listed', async () => {
    for (const pathname of [
      '/explore',
      '/explore/barcelona',
      '/search',
      '/properties/prop_1',
      '/properties/city/c1',
      '/evictions',
      '/evictions/e1/',
      '/reviews',
      '/tips/some.slug',
      '/agency/acme',
      '/donate',
    ]) {
      const response = await get(pathname);
      expect([pathname, response.status]).toEqual([pathname, 200]);
      expect([pathname, response.headers.get('x-robots-tag')]).toEqual([pathname, null]);
      const html = await response.text();
      expect(html).toContain('<div id="root"></div>');
      expect(html).not.toContain('rel="canonical"');
    }
  });

  it('answers signed-in screens 200 and noindex', async () => {
    for (const pathname of [
      '/saved',
      '/saved/f1/edit',
      '/inbox',
      '/profile/subscriptions',
      '/settings',
      '/contracts/c1',
      '/applications',
      '/landlord/applications/a1',
      '/my-home',
      '/notifications',
      '/roommates',
      '/sindi/shared/token',
      '/addresses/a1',
      '/properties/create',
      '/properties/p1/apply',
      '/evictions/new',
      '/reviews/write/',
      '/(pages)/tips',
    ]) {
      const response = await get(pathname);
      expect([pathname, response.status]).toEqual([pathname, 200]);
      expect([pathname, response.headers.get('x-robots-tag')]).toEqual([
        pathname,
        'noindex, nofollow',
      ]);
    }
  });

  it('answers an unknown address with a 404', async () => {
    for (const pathname of ['/nope', '/about', '/properties/p1/nope', '/sell/now']) {
      const response = await get(pathname);
      expect([pathname, response.status]).toEqual([pathname, 404]);
      expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      expect(response.headers.get('cache-control')).toBe('no-store');
    }
    expect((await get('/nope', 'HEAD')).status).toBe(404);
  });

  it('never answers a missing file with HTML', async () => {
    for (const pathname of ['/llms-full.txt', '/_expo/static/js/web/entry-old.js', '/x.png']) {
      const response = await get(pathname);
      expect([pathname, response.status]).toEqual([pathname, 404]);
      expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    }
  });
});

describe('home page', () => {
  it('carries its own words and head in the HTML', async () => {
    const response = await get('/');
    expect(response.status).toBe(200);
    expect(response.headers.get('x-robots-tag')).toBeNull();
    expect(response.headers.get('etag')).toBeNull();
    const html = await response.text();

    expect(count(html, /<h1[\s>]/g)).toBe(1);
    expect(count(html, /<title>/g)).toBe(1);
    expect(html).toContain(`<title>${SITE_TITLE}</title>`);
    expect(html).toContain(`<meta name="description" content="${SITE_DESCRIPTION}">`);
    expect(html).toContain('<link rel="canonical" href="https://homiio.com/">');
    for (const name of [
      'og:type',
      'og:url',
      'og:title',
      'og:description',
      'og:image',
      'twitter:card',
      'twitter:title',
      'twitter:description',
      'twitter:image',
    ]) {
      // The closing quote keeps `og:image` from also counting `og:image:width`.
      const pattern = new RegExp(`(property|name)="${name}"`, 'g');
      expect([name, count(html, pattern)]).toEqual([name, 1]);
    }

    const main = /<main id="static-page">([\s\S]*?)<\/main>/.exec(html)?.[1] ?? '';
    const words = main
      .replace(/<style>[\s\S]*?<\/style>/, '')
      .replace(/<[^>]+>/g, ' ')
      .split(/\s+/)
      .filter(Boolean);
    expect(words.length).toBeGreaterThanOrEqual(150);

    const jsonLd = JSON.parse(
      /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '',
    ) as { '@graph': { '@type': string }[] };
    expect(jsonLd['@graph'].map((node) => node['@type'])).toEqual([
      'Organization',
      'WebSite',
      'SoftwareApplication',
    ]);
  });

  it('hides the prerender in JS-enabled browsers but keeps it for crawlers', async () => {
    const response = await get('/');
    const html = await response.text();

    // The style tag that hides the prerender for JS-enabled browsers.
    expect(html).toContain('<style id="seo-prerender-hide">');
    expect(html).toContain('#static-page{display:none!important}');
    // The noscript override so non-JS crawlers still see content.
    expect(html).toContain(
      '<noscript><style>#static-page{display:block!important}</style></noscript>',
    );

    // The style must appear in <head>, before <body.
    const headEndIdx = html.indexOf('</head>');
    const bodyStartIdx = html.indexOf('<body');
    const styleIdx = html.indexOf('seo-prerender-hide');
    expect(styleIdx).toBeGreaterThan(0);
    expect(styleIdx).toBeLessThan(headEndIdx);
    expect(styleIdx).toBeLessThan(bodyStartIdx);
  });
});

describe('crawler files', () => {
  it('serves an XML sitemap of the home page only', async () => {
    const response = await get('/sitemap.xml');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/xml; charset=utf-8');
    const xml = await response.text();
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect([...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((match) => match[1])).toEqual([
      'https://homiio.com/',
    ]);
    expect(xml).toContain(`<lastmod>${HOME_UPDATED}</lastmod>`);
  });

  it('serves llms.txt as UTF-8 text', async () => {
    const response = await get('/llms.txt');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(await response.text()).toContain('# Homiio');
  });

  it('keeps training crawlers out and search crawlers in', async () => {
    const robots = await (await get('/robots.txt')).text();
    for (const agent of [
      'GPTBot',
      'ClaudeBot',
      'CCBot',
      'Google-Extended',
      'Applebot-Extended',
      'Bytespider',
      'meta-externalagent',
    ]) {
      expect(robots).toContain(`User-agent: ${agent}\nDisallow: /\n`);
    }
    for (const agent of ['Googlebot', 'Bingbot', 'ChatGPT-User', 'PetalBot', 'Baiduspider']) {
      expect(robots).not.toContain(agent);
    }
    expect(robots).toContain('Sitemap: https://homiio.com/sitemap.xml');
  });
});
