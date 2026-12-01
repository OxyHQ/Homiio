import { IllustrationSlot, lazyIllustration } from './ThemedIllustration';

const pictures = {
  search: lazyIllustration(() => import('./search.svg.json')),
  saved: lazyIllustration(() => import('./saved-homes.svg.json')),
  collections: lazyIllustration(() => import('./collections.svg.json')),
  calendar: lazyIllustration(() => import('./calendar.svg.json')),
  people: lazyIllustration(() => import('./people.svg.json')),
  inbox: lazyIllustration(() => import('./inbox.svg.json')),
  notFound: lazyIllustration(() => import('./notFound.svg.json')),
};

export type HousingIllustrationName = keyof typeof pictures;

export function HousingIllustration({
  name,
  size = 120,
}: {
  name: HousingIllustrationName;
  size?: number;
}) {
  return <IllustrationSlot art={pictures[name]} size={size} />;
}
