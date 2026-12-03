/**
 * `Text`, `H1`, `H2` and `P` for the places Homiio still styles with NativeWind
 * classes. Bloom 23 takes no `className`, and its inline typography defaults
 * would override a class set on its host. So a text WITH classes draws on React
 * Native's own `Text` under the rule Bloom 22 applied: a default is dropped only
 * when a class sets the same property. A text without classes is Bloom's.
 *
 * Moving a call site to `style` and Bloom's colour tokens removes it from here;
 * delete this file with the last one.
 */
import type { ReactNode } from 'react';
import {
  Platform,
  Text as RNText,
  type StyleProp,
  type TextProps as RNTextProps,
  type TextStyle,
  useWindowDimensions,
} from 'react-native';
import { styled } from 'react-native-css';
import { useColorTokens } from '@oxy.so/bloom/theme';
import {
  fontFamilyStyle,
  H1 as BloomH1,
  H2 as BloomH2,
  P as BloomP,
  Text as BloomText,
  type TextProps as BloomTextProps,
} from '@oxy.so/bloom/typography';

export type ClassNameTextProps = BloomTextProps & { className?: string };

const SIZE_UTILITY = /^(?:xs|sm|base|lg|[1-9]?xl|\[-?[\d.]+(?:px|rem|em)\])(?:\/.+)?$/;
const ALIGNMENT_UTILITY = /^(?:left|center|right|justify|wrap|nowrap|balance|pretty)$/;
const WEIGHT_UTILITY = /^(?:thin|extralight|light|normal|medium|semibold|bold|extrabold|black)$/;
const NON_TYPOGRAPHIC_UTILITY =
  /^(?:-?(?:m|p)[trblxyse]?-|(?:flex|grow|shrink|w|h|min|max|gap|self|rounded|border|bg|opacity|tracking|web|native)(?:-|$)|(?:hidden|truncate|uppercase|lowercase|capitalize|italic|underline|line-through)$)/;
const DISPLAY_CLASS = /(?:^|\s)(?:[\w-]+:)*(?:font-display|text-[3-9]xl)(?=\s|$)/;

type DefaultKey = 'color' | 'fontSize' | 'lineHeight' | 'fontWeight';

/** Drop each default a class sets itself. A class of unknown reach drops all four. */
export function unclaimedDefaults(className: string, defaults: TextStyle): TextStyle {
  const claimed = new Set<string>();
  const claim = (...keys: DefaultKey[]) => {
    for (const key of keys) claimed.add(key);
  };
  for (const raw of className.trim().split(/\s+/)) {
    const token = raw.replace(/^(?:[\w-]+:)*!?/, '');
    if (token.startsWith('text-')) {
      const value = token.slice(5);
      if (SIZE_UTILITY.test(value)) claim('fontSize', 'lineHeight');
      else if (!ALIGNMENT_UTILITY.test(value)) claim('color');
    } else if (token.startsWith('leading-')) {
      claim('lineHeight');
    } else if (token.startsWith('font-') && WEIGHT_UTILITY.test(token.slice(5))) {
      claim('fontWeight');
    } else if (!NON_TYPOGRAPHIC_UTILITY.test(token)) {
      claim('color', 'fontSize', 'lineHeight', 'fontWeight');
    }
  }
  return Object.fromEntries(Object.entries(defaults).filter(([key]) => !claimed.has(key)));
}

/**
 * Native has no CSS font matching: BlomusModernus' Bold cut is its own family,
 * chosen here from the weight the classes resolved to.
 */
function NativeFaceText({ style, ...rest }: RNTextProps) {
  const flat: TextStyle = Object.assign({}, ...[style].flat(Number.POSITIVE_INFINITY));
  const bold =
    flat.fontFamily === 'BlomusModernus' &&
    (flat.fontWeight === 'bold' || Number(flat.fontWeight) > 500);
  return <RNText {...rest} style={bold ? [style, { fontFamily: 'BlomusModernus-Bold' }] : style} />;
}

const FaceText =
  Platform.OS === 'web'
    ? RNText
    : styled(NativeFaceText as (props: { style?: StyleProp<TextStyle> }) => ReactNode, {
        className: 'style',
      });

type Host = (props: RNTextProps & { className: string }) => ReactNode;

function ClassedText({
  className,
  style,
  variant: _variant,
  defaults,
  ...rest
}: ClassNameTextProps & { className: string; defaults?: TextStyle }) {
  const tokens = useColorTokens();
  const Text = FaceText as unknown as Host;
  const display = DISPLAY_CLASS.test(className) || rest.accessibilityRole === 'header';
  return (
    <Text
      {...rest}
      className={className}
      style={[
        unclaimedDefaults(className, { fontSize: 13, color: tokens.foreground }),
        fontFamilyStyle(display ? 'display' : 'sans'),
        defaults,
        style,
      ]}
    />
  );
}

export function Text({ className, ...rest }: ClassNameTextProps) {
  return className?.trim() ? (
    <ClassedText {...rest} className={className} />
  ) : (
    <BloomText {...rest} />
  );
}

function heading(level: 1 | 2, Bloom: typeof BloomH1) {
  return function Heading({ className, ...rest }: ClassNameTextProps) {
    if (!className?.trim()) return <Bloom {...rest} />;
    const semantics: object = Platform.OS === 'web' ? { role: 'heading', 'aria-level': level } : {};
    return (
      <ClassedText
        {...semantics}
        {...rest}
        className={className}
        defaults={fontFamilyStyle('display')}
      />
    );
  };
}

export const H1 = heading(1, BloomH1);
export const H2 = heading(2, BloomH2);

export function P({ className, ...rest }: ClassNameTextProps) {
  const { width } = useWindowDimensions();
  if (!className?.trim()) return <BloomP {...rest} />;
  const semantics: object = Platform.OS === 'web' ? { role: 'paragraph' } : {};
  // Bloom's paragraph: 16/28, spaced further from `sm` up.
  const defaults = unclaimedDefaults(className, {
    fontSize: 16,
    lineHeight: 28,
    marginTop: width >= 640 ? 24 : 12,
  });
  return <ClassedText {...semantics} {...rest} className={className} defaults={defaults} />;
}
