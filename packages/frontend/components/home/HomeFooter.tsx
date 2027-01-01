/**
 * The web home's footer: who makes Homiio, the legal pages, the source code and Mention.
 * The Worker writes the same links, in English, into the HTML it serves for `/`
 * (`worker/document.js`); this is what replaces them once the app has drawn.
 */
import { Platform, View } from 'react-native';
import { Link } from 'expo-router';
import { Trans, useTranslation } from 'react-i18next';

import { P } from '@/components/ui/ClassNameText';
import BRAND_NAMES from '@/constants/brandNames.json';
import SITE_LINKS from '@/constants/siteLinks.json';

const LINKS = [
  { href: SITE_LINKS.privacy, labelKey: 'home.footer.privacy' },
  { href: SITE_LINKS.healthPrivacy, labelKey: 'home.footer.healthPrivacy' },
  { href: SITE_LINKS.terms, labelKey: 'home.footer.terms' },
  { href: SITE_LINKS.source, labelKey: 'home.footer.sourceCode' },
] as const;

const LINK_CLASS = 'text-sm text-muted-foreground underline';

export function HomeFooter() {
  const { t } = useTranslation();

  // The stores' builds reach the same pages from the sidebar and their listing.
  if (Platform.OS !== 'web') return null;

  return (
    // `contentinfo` is what React Native Web draws as `<footer>`.
    <View role="contentinfo" className="items-center gap-2">
      <P className="text-sm text-muted-foreground">
        <Trans
          i18nKey="home.footer.madeBy"
          components={{ oxy: <Link href={SITE_LINKS.oxy} className={LINK_CLASS} /> }}
        />
      </P>
      <View className="flex-row flex-wrap justify-center gap-4">
        {LINKS.map(({ href, labelKey }) => (
          <Link key={labelKey} href={href} className={LINK_CLASS}>
            {t(labelKey)}
          </Link>
        ))}
        {/* A product name reads the same in every language, so it is not a locale string. */}
        <Link href={SITE_LINKS.mention} className={LINK_CLASS}>
          {BRAND_NAMES.mention}
        </Link>
      </View>
    </View>
  );
}
