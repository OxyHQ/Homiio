/**
 * The HTML homiio.com serves for `/`. The export is one `index.html` (`web.output: "single"`),
 * so the home page's head and the words readable without the app are written into that shell
 * here. Every other address gets the shell as exported.
 */
import LINKS from '../constants/siteLinks.json';
import { HOME, HOME_URL, PRODUCT_DEFINITION, SITE, SITE_DESCRIPTION, SITE_TITLE } from './pages.js';

const SITE_IMAGE = 'https://oxy.so/images/social/homiio.jpg?v=2aea3dd5ff';

/** Oxy's node, the same on every Oxy product; products point at it by `@id` only. */
const OXY_ID = `${LINKS.oxy}#organization`;
const BRAND_ID = `${HOME_URL}#organization`;

const JSON_LD = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': OXY_ID,
      name: 'Oxy',
      legalName: 'Oxy Platforms, Inc.',
      url: LINKS.oxy,
    },
    {
      '@type': ['Organization', 'Brand'],
      '@id': BRAND_ID,
      name: 'Homiio',
      alternateName: 'Homiio by Oxy',
      url: HOME_URL,
      logo: {
        '@type': 'ImageObject',
        url: `${SITE}/icons/homiio-512.png`,
        width: 512,
        height: 512,
      },
      description: PRODUCT_DEFINITION,
      parentOrganization: { '@id': OXY_ID },
      sameAs: [LINKS.source, `${LINKS.oxy}apps/homiio/`],
    },
    {
      '@type': 'WebSite',
      '@id': `${HOME_URL}#website`,
      name: 'Homiio',
      url: HOME_URL,
      inLanguage: 'en',
      publisher: { '@id': BRAND_ID },
    },
    {
      '@type': 'SoftwareApplication',
      '@id': `${HOME_URL}#app`,
      name: 'Homiio',
      url: HOME_URL,
      applicationCategory: 'LifestyleApplication',
      operatingSystem: 'Web',
      publisher: { '@id': OXY_ID },
      brand: { '@id': BRAND_ID },
    },
  ],
};

const escapeHtml = (value) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The tags the exported shell (`public/index.html`) does not carry for the home page. */
/**
 * Hides the prerendered SEO markup from JS-enabled browsers.  The same selector
 * stays visible when JavaScript is off, so crawlers that do not execute JS still
 * see the content.  Inline style is safe under Cloudflare's default `style-src
 * 'self' 'unsafe-inline'`.
 */
const HEAD_PRERENDER_CSS = [
  '<style id="seo-prerender-hide">',
  '#static-page{display:none!important}',
  '</style>',
  '<noscript><style>#static-page{display:block!important}</style></noscript>',
].join('\n');

const HEAD = [
  `<meta name="description" content="${escapeHtml(SITE_DESCRIPTION)}">`,
  '<meta name="robots" content="index, follow, max-image-preview:large">',
  `<link rel="canonical" href="${HOME_URL}">`,
  '<meta property="og:site_name" content="Homiio">',
  `<meta property="og:url" content="${HOME_URL}">`,
  `<meta property="og:title" content="${escapeHtml(SITE_TITLE)}">`,
  `<meta property="og:description" content="${escapeHtml(SITE_DESCRIPTION)}">`,
  '<meta property="og:locale" content="en_US">',
  `<meta name="twitter:title" content="${escapeHtml(SITE_TITLE)}">`,
  `<meta name="twitter:description" content="${escapeHtml(SITE_DESCRIPTION)}">`,
  `<meta name="twitter:image" content="${SITE_IMAGE}">`,
  // `<` can never close the tag early.
  `<script type="application/ld+json">${JSON.stringify(JSON_LD).replace(/</g, '\\u003c')}</script>`,
  HEAD_PRERENDER_CSS,
].join('\n');

/**
 * Words readable before (and without) the app. It sits inside `#root`, so React replaces it
 * when it mounts. The export's reset stops the body scrolling, so this scrolls itself.
 */
const anchors = (links) =>
  links.map(([href, label]) => `<a href="${href}">${escapeHtml(label)}</a>`).join(' ');

const BODY = `<div id="static-page"><style>
#static-page{flex:1;overflow-y:auto;padding:40px 24px;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;line-height:1.6;background:#fff;color:#17171c}
#static-page>*{max-width:640px;margin-left:auto;margin-right:auto}
#static-page h1{font-size:34px;line-height:1.2;font-weight:700;margin-bottom:16px}
#static-page h2{font-size:20px;font-weight:600;margin-top:28px;margin-bottom:4px}
#static-page nav{margin-top:28px}
#static-page a{color:inherit;text-decoration:underline}
#static-page nav a{display:inline-block;margin-right:16px}
#static-page footer{margin-top:40px}
#static-page footer nav{margin-top:8px}
@media (prefers-color-scheme:dark){#static-page{background:#0b0b0f;color:#f4f4f6}}
</style>${[
  '<main>',
  `<h1>${escapeHtml(HOME.heading)}</h1>`,
  ...HOME.sections.map(
    ({ title, text }) => `<h2>${escapeHtml(title)}</h2><p>${escapeHtml(text)}</p>`,
  ),
  `<nav>${anchors(HOME.links)}</nav>`,
  '</main>',
  `<footer><p>Homiio is made by <a href="${LINKS.oxy}">Oxy</a>.</p><nav>${anchors(HOME.footerLinks)}</nav></footer>`,
].join('')}</div>`;

/** The exported shell as the home page. */
export function renderHome(shell) {
  return (
    shell
      .replace(/<title[^>]*>[\s\S]*?<\/title>/i, `<title>${escapeHtml(SITE_TITLE)}</title>`)
      // The shell's own are replaced by the tags in HEAD, so none is declared twice.
      .replace(/<meta (property="og:title"|name="twitter:image") [^>]*>/g, '')
      .replace('</head>', `${HEAD}</head>`)
      .replace('<div id="root"></div>', `<div id="root">${BODY}</div>`)
  );
}
