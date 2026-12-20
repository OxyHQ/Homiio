/**
 * Donate screen — Airbnb-2026 layout.
 *
 * The HERO (the rounded `LinearGradient` pill at the top) is intentionally
 * preserved. Everything BELOW it is flat, image-forward, and sits directly on
 * the Bloom page background (no cardy shadows / borders):
 *
 *  - Contribution picker: a frequency `SegmentedControl` (one-time / monthly)
 *    + a Bloom `RadioCard` per tier (title · price, subtitle), driving
 *    a SINGLE primary Bloom `Button` CTA whose label tracks the selection.
 *  - "What your support enables": a flat `DetailIconGrid` icon list (reused
 *    from the property-detail design system) — no grey card.
 *  - Mission: one concise lead line + a flat checklist of goals.
 *
 * Each tier maps 1:1 to a billing product (`file` / `plus`). The one-time tier
 * opens the Stripe checkout for a single contract review
 * (`/api/billing/checkout`). The monthly tier is Homiio+, which Oxy's shared
 * billing sells (product `homiio`, the Bloom app's Plus screen): here it reads
 * "Coming soon" and starts no checkout.
 */
import type React from 'react';
import { useMemo, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useRouter } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';

import { AppShellMenuButton } from '@oxy.so/bloom/app-shell';
import { Button } from '@oxy.so/bloom/button';
import { RiCheckboxCircleFill } from '@oxy.so/bloom/icons/RiCheckboxCircleFill';
import { RiFileTextLine } from '@oxy.so/bloom/icons/RiFileTextLine';
import { RiGroupLine } from '@oxy.so/bloom/icons/RiGroupLine';
import { RiHeartFill } from '@oxy.so/bloom/icons/RiHeartFill';
import { RiLightbulbLine } from '@oxy.so/bloom/icons/RiLightbulbLine';
import { RiShieldCheckLine } from '@oxy.so/bloom/icons/RiShieldCheckLine';
import { RiWrenchLine } from '@oxy.so/bloom/icons/RiWrenchLine';
import { PageHeader } from '@oxy.so/bloom/page-header';
import { Screen, ScreenScrollView } from '@oxy.so/bloom/screen';
import { RadioCard } from '@oxy.so/bloom/radio';
import { useTheme, withAlpha } from '@oxy.so/bloom/theme';
import { toast } from '@oxy.so/bloom/toast';
import {
  SegmentedControl,
  SegmentedControlItem,
  SegmentedControlItemText,
} from '@oxy.so/bloom/segmented-control';
import { Text as BloomText } from '@/components/ui/ClassNameText';

import { Section } from '@/components/property/Section';
import {
  DetailIconGrid,
  DetailIconCell,
  DetailIconRow,
  DETAIL_ICON_SIZE,
} from '@/components/property/DetailIconGrid';
import { hairline, spacing, tracker } from '@/constants/styles';
import { formatMoney } from '@homiio/shared-types/format/money';
import { api } from '@/utils/api';
import { useFormatting } from '@/utils/format';
import { logger } from '@/utils/logger';

/** Homiio's donation tiers are priced in euros; the code, never the glyph. */
const DONATION_CURRENCY = 'EUR';

type IconComponent = React.ComponentType<{ width?: number; height?: number; fill?: string }>;

/** Donation frequency — drives which tiers are offered. */
type DonationFrequency = 'one-time' | 'monthly';

/** The tier's billing product: `file` is checked out here, `plus` is Oxy's. */
type DonationProduct = 'file' | 'plus';

type DonationTier = {
  id: string;
  product: DonationProduct;
  frequency: DonationFrequency;
  title: string;
  subtitle: string;
  /** Its price, when this app sells it; Homiio+'s is Oxy's catalogue's. */
  amount?: number;
  currency: string;
  ctaLabel: string;
  /** Whether the CTA can buy it now. */
  available: boolean;
};

type ImpactArea = {
  icon: IconComponent;
  title: string;
};

export default function DonatePage() {
  const { t } = useTranslation();
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [frequency, setFrequency] = useState<DonationFrequency>('monthly');
  const { colors } = useTheme();
  const { locale } = useFormatting();

  const tiers = useMemo<DonationTier[]>(
    () => [
      {
        id: 'one-time-5',
        product: 'file',
        frequency: 'one-time',
        title: t('donations.page.tiers.supporter.title'),
        subtitle: t('donations.page.tiers.supporter.subtitle'),
        amount: 5,
        currency: DONATION_CURRENCY,
        ctaLabel: t('donations.page.tiers.supporter.button'),
        available: true,
      },
      {
        id: 'monthly-10',
        product: 'plus',
        frequency: 'monthly',
        title: t('donations.page.tiers.monthly.title'),
        subtitle: t('donations.page.tiers.monthly.subtitle'),
        currency: DONATION_CURRENCY,
        ctaLabel: t('common.comingSoon'),
        available: false,
      },
    ],
    [t],
  );

  const impactAreas = useMemo<ImpactArea[]>(
    () => [
      { icon: RiWrenchLine, title: t('donations.page.impact.areas.development.title') },
      { icon: RiShieldCheckLine, title: t('donations.page.impact.areas.safety.title') },
      { icon: RiFileTextLine, title: t('donations.page.impact.areas.legal.title') },
      { icon: RiLightbulbLine, title: t('donations.page.impact.areas.innovation.title') },
      { icon: RiGroupLine, title: t('donations.page.impact.areas.community.title') },
    ],
    [t],
  );

  const missionGoals = useMemo<string[]>(
    () => t('donations.page.mission.goals', { returnObjects: true }) as string[],
    [t],
  );

  const visibleTiers = useMemo(
    () => tiers.filter((tier) => tier.frequency === frequency),
    [tiers, frequency],
  );

  // Keep the selection valid for the active frequency. When the segmented
  // control flips, default to the first tier of that frequency (derived, no
  // effect needed).
  const [selectedTierId, setSelectedTierId] = useState<string>('monthly-10');
  const selectedTier = visibleTiers.find((tier) => tier.id === selectedTierId) ?? visibleTiers[0];

  const handleFrequencyChange = (next: DonationFrequency) => {
    setFrequency(next);
    const firstOfNext = tiers.find((tier) => tier.frequency === next);
    if (firstOfNext) setSelectedTierId(firstOfNext.id);
  };

  const handleDonate = async () => {
    if (!selectedTier?.available) return;
    try {
      setLoading(true);
      const { data } = await api.post<{
        success: boolean;
        url?: string;
        error?: { message?: string };
      }>('/api/billing/checkout', { product: selectedTier.product });
      if (data?.success && data.url) {
        await Linking.openURL(data.url);
      } else {
        throw new Error(data?.error?.message || t('donations.page.error.generic'));
      }
    } catch (error: unknown) {
      logger.error('Donation error:', error);
      const message = error instanceof Error ? error.message : t('donations.page.error.generic');
      toast.error(t('donations.page.error.title'), { description: message });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen
      scroll="content"
      documentScroll
      header={
        <PageHeader
          title={t('donations.page.title')}
          titleAlign="center"
          leading={<AppShellMenuButton accessibilityLabel={t('sidebar.open')} />}
          onBack={router.canGoBack() ? router.back : undefined}
          backLabel={t('common.goBack')}
        />
      }
    >
      <ScreenScrollView contentContainerStyle={styles.scrollContent}>
        {/* Hero — preserved. */}
        <LinearGradient
          colors={[colors.info, withAlpha(colors.info, 0.56)]}
          style={styles.heroSection}
        >
          <RiHeartFill width={48} height={48} fill={colors.infoForeground} />
          <BloomText className="text-info-foreground" style={styles.heroTitle}>
            {t('donations.page.subtitle')}
          </BloomText>
          <BloomText className="text-info-foreground" style={styles.heroDescription}>
            {t('donations.page.description')}
          </BloomText>
        </LinearGradient>

        {/* Contribution picker — frequency toggle + flat tier list. */}
        <View style={[styles.section, styles.firstSection]}>
          <Section title={t('donations.page.chooseContribution')} bodyStyle={styles.pickerBody}>
            <SegmentedControl<DonationFrequency>
              label={t('donations.page.frequency.label')}
              type="tabs"
              value={frequency}
              onChange={handleFrequencyChange}
            >
              <SegmentedControlItem value="monthly">
                <SegmentedControlItemText>
                  {t('donations.page.frequency.monthly')}
                </SegmentedControlItemText>
              </SegmentedControlItem>
              <SegmentedControlItem value="one-time">
                <SegmentedControlItemText>
                  {t('donations.page.frequency.oneTime')}
                </SegmentedControlItemText>
              </SegmentedControlItem>
            </SegmentedControl>

            <View style={styles.tierList}>
              {visibleTiers.map((tier) => {
                const period =
                  tier.frequency === 'monthly' ? t('donations.page.frequency.perMonth') : '';
                const amount = tier.amount;
                // Homiio+ has no price here: Oxy's catalogue prices it.
                const price =
                  amount === undefined
                    ? t('common.comingSoon')
                    : `${formatMoney(amount, tier.currency, locale, { maximumFractionDigits: 0 })}${period}`;
                // Spoken form for the radio's label: "5 euros" beats "€5",
                // which a screen reader may read as "E five".
                const spokenPrice =
                  amount === undefined
                    ? price
                    : `${formatMoney(amount, tier.currency, locale, {
                        currencyDisplay: 'name',
                        maximumFractionDigits: 0,
                      })}${period}`;
                return (
                  <RadioCard
                    key={tier.id}
                    value={tier.id}
                    title={`${tier.title} · ${price}`}
                    description={tier.subtitle}
                    checked={selectedTier?.id === tier.id}
                    onValueChange={setSelectedTierId}
                    accessibilityLabel={`${tier.title}, ${spokenPrice}`}
                  />
                );
              })}
            </View>

            <Button
              size="lg"
              onPress={handleDonate}
              loading={loading}
              disabled={!selectedTier?.available}
              fullWidth
              leadingIcon={RiHeartFill}
              tone="accent"
              appearance="solid"
            >
              {selectedTier?.ctaLabel ?? t('donations.page.tiers.monthly.button')}
            </Button>
          </Section>
        </View>

        {/* What your support enables — flat icon list. */}
        <View className="border-border" style={[styles.section, styles.divider]}>
          <Section title={t('donations.page.impact.title')}>
            <DetailIconGrid>
              {impactAreas.map((area) => (
                <DetailIconCell key={area.title}>
                  <DetailIconRow
                    icon={
                      <area.icon
                        width={DETAIL_ICON_SIZE}
                        height={DETAIL_ICON_SIZE}
                        fill={colors.text}
                      />
                    }
                    label={area.title}
                  />
                </DetailIconCell>
              ))}
            </DetailIconGrid>
          </Section>
        </View>

        {/* Mission — concise lead + flat checklist. */}
        <View className="border-border" style={[styles.section, styles.divider]}>
          <Section
            title={t('donations.page.mission.title')}
            subtitle={t('donations.page.mission.description')}
          >
            <View style={styles.goalList}>
              {missionGoals.map((goal) => (
                <View key={goal} style={styles.goalRow}>
                  <RiCheckboxCircleFill width={20} height={20} fill={colors.primary} />
                  <BloomText style={styles.goalText}>{goal}</BloomText>
                </View>
              ))}
            </View>
          </Section>
        </View>
      </ScreenScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    paddingBottom: spacing['6xl'],
  },
  // Hero — preserved from the previous design.
  heroSection: {
    padding: spacing['2xl'],
    alignItems: 'center',
    marginHorizontal: spacing.lg,
    marginTop: spacing.lg,
    borderRadius: 200,
    paddingHorizontal: 35,
  },
  heroTitle: {
    fontSize: 24,
    fontWeight: 'bold',
    textAlign: 'center',
    marginTop: spacing.lg,
  },
  heroDescription: {
    fontSize: 16,
    textAlign: 'center',
    marginTop: spacing.md,
    opacity: 0.9,
    lineHeight: 22,
  },
  // Flat section rhythm — matches the property-detail page: equal vertical
  // breathing room, a single hairline between blocks, content on the page bg.
  section: {
    paddingVertical: spacing['2xl'],
  },
  firstSection: {
    paddingTop: spacing['3xl'],
  },
  divider: {
    borderTopWidth: hairline.width,
  },
  pickerBody: {
    gap: spacing.xl,
  },
  tierList: {
    gap: spacing.sm,
  },
  goalList: {
    gap: spacing.md,
  },
  goalRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
  },
  goalText: {
    flex: 1,
    fontSize: 15,
    lineHeight: 22,
    letterSpacing: tracker.normal,
  },
});
