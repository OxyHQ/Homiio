/** A class replaces only the typography defaults it sets itself. */
import { unclaimedDefaults } from '@/components/ui/ClassNameText';

const DEFAULTS = { fontSize: 13, color: 'ink' };

it.each([
  ['mt-2 uppercase tracking-[0.5px] text-center', DEFAULTS],
  ['text-sm', { color: 'ink' }],
  ['md:text-[42px]', { color: 'ink' }],
  ['text-muted-foreground', { fontSize: 13 }],
  ['font-semibold', DEFAULTS],
  ['text-sm text-foreground', {}],
  ['text-body-2-regular', { fontSize: 13 }],
  ['font-bloom-mono', {}],
])('%s', (className, kept) => {
  expect(unclaimedDefaults(className, DEFAULTS)).toEqual(kept);
});
