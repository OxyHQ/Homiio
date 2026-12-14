/**
 * What homiio.com says about itself to something that does not run the app. Every sentence
 * comes from README.md, docs/ or the app's English strings (`locales/en.json`); a claim that is
 * not already made there does not belong here. The four ADRs are `Proposed`, so nothing they
 * only target (rent history, price assessments) is promised.
 */
import LINKS from '../constants/siteLinks.json';

export const SITE = 'https://homiio.com';
export const HOME_URL = `${SITE}/`;

/** The sitemap's `lastmod` for the home page. Move it when the words below change. */
export const HOME_UPDATED = '2026-12-14';

export const SITE_TITLE = 'Homiio: rental history, real costs and resident reviews | Oxy';
export const SITE_DESCRIPTION =
  'Find a place, research its history, learn what it really costs, and manage or defend the tenancy. Homiio is a housing platform by Oxy.';
/** The one-line definition of the product, as `public/llms.txt` states it. */
export const PRODUCT_DEFINITION = 'Homiio is the housing trust and transparency layer, by Oxy.';

export const HOME = {
  heading: 'Homiio, the housing trust and transparency layer',
  sections: [
    {
      title: 'What is Homiio?',
      text: `${PRODUCT_DEFINITION} Find a place, research its history, learn what it really costs, understand what living there was like, and manage or defend the tenancy.`,
    },
    {
      title: 'Who is Homiio for?',
      text: 'It is for people looking for somewhere to live or stay, for residents who want to say what an address was like, for tenants and landlords who handle a tenancy together, and for neighbours who want to stand by someone facing eviction. People with a home to rent out, sell or swap can publish it.',
    },
    {
      title: 'What kind of homes can you find on Homiio?',
      text: 'You can look for a long-term rental, a short stay, a home to buy or a home to swap. Every search says which area it is looking at. Listings gathered from other portals are marked as external, link back to their source, and cannot be applied to or booked through Homiio.',
    },
    {
      title: 'Why is a listing not the same as a home?',
      text: 'A listing is not the identity of a home. The permanent thing is a place (a street, a building, a unit), and a listing is a temporary, sourced advertisement pointing at it. One home can outlive many adverts.',
    },
    {
      title: 'Who writes the reviews on Homiio?',
      text: 'Residents review an address, not a listing, so a review outlives the advert that led someone there. Reviews are community moderated: Homiio has no admin panel or moderator queue over what people write.',
    },
    {
      title: 'Can you manage a tenancy on Homiio?',
      text: 'Yes. Arrange viewings and send applications. An approved application becomes a lease that can be signed, renewed and terminated, with its payments, documents and repair requests attached to it, so the tenancy keeps its own record.',
    },
    {
      title: 'What is Eviction watch?',
      text: 'Eviction watch is a public solidarity board of upcoming evictions, where neighbours can show up for each other and stand together to stop them. Published locations on the board are deliberately approximate.',
    },
    {
      title: 'Which platforms does Homiio run on?',
      text: 'Homiio runs in the web browser at homiio.com, on phones and computers. The same codebase also targets iOS and Android, and Android preview builds are published with the releases on GitHub.',
    },
    {
      title: 'How does signing in with an Oxy account work?',
      text: 'There is no separate Homiio account: you sign in with your Oxy account, the same one that works across Oxy apps. You can explore homes, read resident reviews and follow Eviction watch without signing in. Saving a home, writing a review or applying needs you to be signed in. Sindi, the housing agent, can be asked from inside the app.',
    },
    {
      title: 'Can other software use Homiio?',
      text: 'Yes. Homiio has an MCP server at mcp.homiio.com, which assistants use after you sign in, and the API for public eviction cases is described in an OpenAPI document at api.homiio.com.',
    },
    {
      title: 'Where is the code for Homiio?',
      text: "Homiio's code and documentation are on GitHub at OxyHQ/Homiio. It is source-available under the Breathe License 1.0: anyone can read, study and change it on the terms of that license.",
    },
  ],
  links: [
    ['/explore', 'Explore homes'],
    ['/reviews', 'Reviews'],
    ['/evictions', 'Eviction watch'],
    ['/tips', 'Rental tips and guides'],
  ],
  footerLinks: [
    [LINKS.privacy, 'Privacy'],
    [LINKS.terms, 'Terms'],
    [LINKS.source, 'Source code'],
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
