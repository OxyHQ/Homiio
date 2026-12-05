/**
 * The HTML homiio.com serves for `/`. The export is one `index.html` (`web.output: "single"`),
 * so the home page's head and the words readable without the app are written into that shell
 * here. Every other address gets the shell as exported.
 */
import { HOME, HOME_URL, SITE, SITE_DESCRIPTION, SITE_TITLE } from './pages.js';

const SITE_IMAGE = 'https://oxy.so/images/social/homiio.jpg?v=2aea3dd5ff';

const JSON_LD = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': `${HOME_URL}#organization`,
      name: 'Homiio',
      url: HOME_URL,
      logo: `${SITE}/icons/homiio-512.png`,
      parentOrganization: { '@type': 'Organization', name: 'Oxy', url: 'https://oxy.so' },
      sameAs: ['https://github.com/OxyHQ/Homiio'],
    },
    {
      '@type': 'WebSite',
      '@id': `${HOME_URL}#website`,
      name: 'Homiio',
      url: HOME_URL,
      description: SITE_DESCRIPTION,
      inLanguage: 'en',
      publisher: { '@id': `${HOME_URL}#organization` },
    },
    {
      '@type': 'SoftwareApplication',
      '@id': `${HOME_URL}#app`,
      name: 'Homiio',
      url: HOME_URL,
      description: SITE_DESCRIPTION,
      applicationCategory: 'LifestyleApplication',
      operatingSystem: 'Web',
      publisher: { '@id': `${HOME_URL}#organization` },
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
const BODY = `<main id="static-page"><style>
#static-page{flex:1;overflow-y:auto;padding:40px 24px;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;line-height:1.6;background:#fff;color:#17171c}
#static-page>*{max-width:640px;margin-left:auto;margin-right:auto}
#static-page h1{font-size:34px;line-height:1.2;font-weight:700;margin-bottom:16px}
#static-page h2{font-size:20px;font-weight:600;margin-top:28px;margin-bottom:4px}
#static-page nav{margin-top:28px}
#static-page nav a{display:inline-block;margin-right:16px;color:inherit;text-decoration:underline}
@media (prefers-color-scheme:dark){#static-page{background:#0b0b0f;color:#f4f4f6}}
</style>${[
  `<h1>${escapeHtml(HOME.heading)}</h1>`,
  `<p>${escapeHtml(HOME.intro)}</p>`,
  ...HOME.sections.map(
    ({ title, text }) => `<h2>${escapeHtml(title)}</h2><p>${escapeHtml(text)}</p>`,
  ),
  `<nav>${HOME.links.map(([href, label]) => `<a href="${href}">${escapeHtml(label)}</a>`).join(' ')}</nav>`,
].join('')}</main>`;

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
