/**
 * What Homiio is, on the web home: one question per heading, then the public
 * pages. The Worker serves these strings in English as HTML for `/`
 * (`worker/document.js`); this draws them once the app has mounted, so nothing
 * that was readable goes away.
 */
import { Platform, View } from 'react-native';
import { Link } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { H2, P } from '@/components/ui/ClassNameText';
import ABOUT from '@/constants/homeAbout.json';

export function HomeAbout() {
  const { t } = useTranslation();

  // Store builds say this in their listing.
  if (Platform.OS !== 'web') return null;

  return (
    <View className="w-full max-w-[640px] gap-6 self-center">
      {ABOUT.sections.map((id) => (
        <View key={id} className="gap-1">
          <H2 className="text-xl font-semibold text-foreground">
            {t(`home.about.sections.${id}.title`)}
          </H2>
          <P className="text-base text-muted-foreground">{t(`home.about.sections.${id}.text`)}</P>
        </View>
      ))}
      <View className="flex-row flex-wrap gap-4">
        {ABOUT.links.map(({ href, key }) => (
          <Link key={key} href={href} className="text-sm text-foreground underline">
            {t(`home.about.links.${key}`)}
          </Link>
        ))}
      </View>
    </View>
  );
}
