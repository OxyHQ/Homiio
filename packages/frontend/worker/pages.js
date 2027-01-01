/**
 * What homiio.com says about itself before the app has run, and to anything that never runs
 * it. Every claim comes from README.md, docs/, LICENSE or the app's English strings
 * (`locales/en.json`); one that is not already made there does not belong here. The four ADRs are `Proposed`, so nothing they
 * only target (rent history, price assessments) is promised.
 */
import BRAND_NAMES from '../constants/brandNames.json';
import ABOUT from '../constants/homeAbout.json';
import LINKS from '../constants/siteLinks.json';
import { home } from '../locales/en.json';

export const SITE = 'https://homiio.com';
export const HOME_URL = `${SITE}/`;

/** The sitemap's `lastmod` for the home page. Move it when the words below change. */
export const HOME_UPDATED = '2027-01-01';

export const SITE_TITLE = 'Homiio: rental history, real costs and resident reviews | Oxy';
export const SITE_DESCRIPTION =
  'Find a place, research its history, learn what it really costs, and manage or defend the tenancy. Homiio is a housing platform by Oxy.';
/** The one-line definition of the product, as `public/llms.txt` states it. */
export const PRODUCT_DEFINITION = 'Homiio is the housing trust and transparency layer, by Oxy.';

/**
 * The home page's words. They live in the app's locale files, which the home screen draws
 * from too, so what is served and what the app paints are the same strings. This is English.
 */
export const HOME = {
  heading: home.about.heading,
  sections: ABOUT.sections.map((id) => home.about.sections[id]),
  links: ABOUT.links.map(({ href, key }) => [href, home.about.links[key]]),
  /** `<oxy>…</oxy>` marks the words that link to Oxy, as `react-i18next` reads them. */
  madeBy: home.footer.madeBy,
  footerLinks: [
    [LINKS.privacy, home.footer.privacy],
    [LINKS.healthPrivacy, home.footer.healthPrivacy],
    [LINKS.terms, home.footer.terms],
    [LINKS.source, home.footer.sourceCode],
    [LINKS.mention, BRAND_NAMES.mention],
  ],
};

/**
 * Screens that belong to one person (or act for them) and must never be listed. Matched against
 * the path without its route groups and trailing slash.
 */
export const PRIVATE_PATHS = [
  /^\/(applications|contracts|exchange|host|landlord|maintenance|profile|reservations|roommates|saved|settings|sindi)(\/|$)/,
  /^\/(addresses)\//,
  /^\/(agent|inbox|insights|my-home|notifications|stays|viewings|_sitemap)$/,
  /^\/properties\/(create|drafts|my|recently-viewed)$/,
  /^\/properties\/[^/]+\/(apply|book-viewing|report|viewing-availability)$/,
  /^\/(evictions\/new|reviews\/write)$/,
];
