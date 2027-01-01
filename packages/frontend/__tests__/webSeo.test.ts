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
  });

  it('has the exact title and one H1', async () => {
    const html = await (await get('/')).text();
    expect(html).toContain(
      '<title>Homiio: rental history, real costs and resident reviews | Oxy</title>',
    );
    expect(html).toContain('<h1>Homiio, the housing trust and transparency layer</h1>');
  });

  it('says what Homiio is in the HTML, one question per H2', async () => {
    const html = await (await get('/')).text();
    const main = /<main>([\s\S]*?)<\/main>/.exec(html)?.[1] ?? '';
    const headings = [...main.matchAll(/<h2>(.*?)<\/h2>/g)].map((match) => match[1]);
    expect(headings).toContain('What is Homiio?');
    for (const heading of headings) expect(heading).toMatch(/\?$/);

    const words = [...main.matchAll(/<(h2|p)>(.*?)<\/\1>/g)]
      .flatMap((match) => match[2].split(/\s+/))
      .filter(Boolean);
    expect(words.length).toBeGreaterThanOrEqual(300);
    expect(words.length).toBeLessThanOrEqual(500);

    // The text nodes of what the Worker wrote, read rather than stripped out of the page.
    const written = /<main>[\s\S]*<\/footer>/.exec(html)?.[0] ?? '';
    const text = [...written.matchAll(/>([^<>]+)</g)]
      .map((match) => match[1].trim())
      .filter(Boolean)
      .join(' ');
    expect(text.length).toBeGreaterThanOrEqual(3000);
  });

  it('ends with a footer that says Oxy makes Homiio', async () => {
    const html = await (await get('/')).text();
    expect(count(html, /<footer[\s>]/g)).toBe(1);
    const footer = /<footer>([\s\S]*?)<\/footer>/.exec(html)?.[1] ?? '';
    expect(footer).toContain('Homiio is made by <a href="https://oxy.so/">Oxy</a>.');
    for (const link of [
      '<a href="https://oxy.so/transparency/legal/privacy/">Privacy</a>',
      '<a href="https://oxy.so/transparency/legal/health-privacy/">Consumer Health Data Privacy</a>',
      '<a href="https://oxy.so/transparency/legal/terms/">Terms</a>',
      '<a href="https://github.com/OxyHQ/Homiio">Source code</a>',
      '<a href="https://mention.org/">Mention</a>',
    ]) {
      expect(footer).toContain(link);
    }
  });

  it('links the Oxy ecosystem with plain, followable anchors, Oxy once', async () => {
    const html = await (await get('/')).text();
    const anchors = [...html.matchAll(/<a\s[^>]*>/g)].map((match) => match[0]);
    const to = (href: string) => anchors.filter((anchor) => anchor.includes(`href="${href}"`));

    expect(to('https://mention.org/')).toEqual(['<a href="https://mention.org/">']);
    // One link to the Oxy home page: the footer's "made by Oxy", not a second "Built by Oxy".
    expect(to('https://oxy.so/')).toEqual(['<a href="https://oxy.so/">']);
    for (const anchor of [...to('https://mention.org/'), ...to('https://oxy.so/')]) {
      expect(anchor).not.toMatch(/rel=|nofollow/i);
    }
    // The page as a whole stays followable.
    expect(html).toContain('<meta name="robots" content="index, follow');
  });

  it('names Homiio as a brand of Oxy, referring to Oxy by id alone', async () => {
    const html = await (await get('/')).text();
    expect(html).toContain('"parentOrganization":{"@id":"https://oxy.so/#organization"}');

    const jsonLd = JSON.parse(
      /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '',
    ) as { '@graph': Record<string, unknown>[] };
    const [oxy, brand, website, app] = jsonLd['@graph'];
    const oxyRef = { '@id': 'https://oxy.so/#organization' };
    const brandRef = { '@id': 'https://homiio.com/#organization' };

    expect(oxy).toEqual({
      '@type': 'Organization',
      ...oxyRef,
      name: 'Oxy',
      legalName: 'Oxy Platforms, Inc.',
      url: 'https://oxy.so/',
    });
    expect(brand).toEqual({
      '@type': ['Organization', 'Brand'],
      ...brandRef,
      name: 'Homiio',
      alternateName: 'Homiio by Oxy',
      url: 'https://homiio.com/',
      logo: {
        '@type': 'ImageObject',
        url: 'https://homiio.com/icons/homiio-512.png',
        width: 512,
        height: 512,
      },
      description: 'Homiio is the housing trust and transparency layer, by Oxy.',
      parentOrganization: oxyRef,
      sameAs: ['https://github.com/OxyHQ/Homiio', 'https://oxy.so/apps/homiio/'],
    });
    expect(website).toEqual({
      '@type': 'WebSite',
      '@id': 'https://homiio.com/#website',
      name: 'Homiio',
      url: 'https://homiio.com/',
      inLanguage: 'en',
      publisher: brandRef,
    });
    expect(app).toEqual({
      '@type': 'SoftwareApplication',
      '@id': 'https://homiio.com/#app',
      name: 'Homiio',
      url: 'https://homiio.com/',
      applicationCategory: 'LifestyleApplication',
      operatingSystem: 'Web',
      publisher: oxyRef,
      brand: brandRef,
    });
  });

  it('hides none of what it served', async () => {
    const html = await (await get('/')).text();
    expect(html).not.toMatch(/display:\s*none|visibility:\s*hidden|opacity:\s*0\b/);
    expect(html).not.toContain('seo-prerender-hide');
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
      'Applebot-Extended',
      'Bytespider',
      'meta-externalagent',
    ]) {
      expect(robots).toContain(`User-agent: ${agent}\nDisallow: /\n`);
    }
    for (const agent of ['Googlebot', 'Bingbot', 'ChatGPT-User', 'PetalBot', 'Baiduspider']) {
      expect(robots).not.toContain(agent);
    }
    expect(robots).toContain('User-agent: Google-Extended\nAllow: /\n');
    expect(robots).toContain('Sitemap: https://homiio.com/sitemap.xml');
  });
});
