/**
 * What homiio.com says about itself to something that does not run the app. Every sentence
 * comes from README.md, docs/ or the app's English strings (`locales/en.json`); a claim that is
 * not already made there does not belong here. The four ADRs are `Proposed`, so nothing they
 * only target (rent history, price assessments) is promised.
 */
export const SITE = 'https://homiio.com';
export const HOME_URL = `${SITE}/`;

/** The sitemap's `lastmod` for the home page. Move it when the words below change. */
export const HOME_UPDATED = '2026-12-04';

export const SITE_TITLE = 'Homiio — the housing trust and transparency layer';
export const SITE_DESCRIPTION =
  'Find a place, research its history, learn what it really costs, and manage or defend the tenancy. Homiio is a housing platform by Oxy.';

export const HOME = {
  heading: 'Homiio, the housing trust and transparency layer',
  intro:
    'Homiio is the housing trust and transparency layer, by Oxy. Find a place, research its history, learn what it really costs, understand what living there was like, and manage or defend the tenancy.',
  sections: [
    {
      title: 'Find a place',
      text: 'Look for a long-term rental, a short stay, a home to buy or a home to swap. Every search says which area it is looking at. Listings gathered from other portals are marked as external, link back to their source, and cannot be applied to or booked through Homiio.',
    },
    {
      title: 'The home is permanent; the advert is not',
      text: 'A listing is not the identity of a home. The permanent thing is a place (a street, a building, a unit), and a listing is a temporary, sourced advertisement pointing at it.',
    },
    {
      title: 'Reviews from residents',
      text: 'Residents review an address, not a listing, so a review outlives the advert that led someone there. Reviews are community moderated.',
    },
    {
      title: 'The whole tenancy, not just the search',
      text: 'Arrange viewings and send applications. An approved application becomes a lease that can be signed, renewed and terminated, with its payments, documents and repair requests attached to it.',
    },
    {
      title: 'Eviction watch',
      text: 'Show up for your neighbours. Track upcoming evictions and stand together to stop them. Published locations on the board are deliberately approximate.',
    },
    {
      title: 'Sign in with Oxy',
      text: 'There is no separate Homiio account: you sign in with Oxy. Sindi, the housing agent, can be asked from inside the app.',
    },
  ],
  links: [
    ['/explore', 'Explore homes'],
    ['/reviews', 'Reviews'],
    ['/evictions', 'Eviction watch'],
    ['/tips', 'Rental tips and guides'],
    ['https://github.com/OxyHQ/Homiio', 'Source code'],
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
