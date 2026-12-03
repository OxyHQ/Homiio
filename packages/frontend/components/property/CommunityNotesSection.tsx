/**
 * CommunityNotesSection — the "Community Notes" block on the property detail.
 * Community-sourced notes about the building, served from
 * `/api/reviews/address/:id` via the shared `useAddressReviews` hook (the same
 * `['addressReviews', addressId]` cache the booking card + reviews block read).
 *
 * Airbnb-2026 flat aesthetic (matches the other property sections): no cards or
 * shadows; blocks separated by hairlines and inset by `SECTION_GUTTER`.
 *
 * Composition: a rating summary (average + star distribution), a client-side
 * sort control (the endpoint does not sort), and a list of read-only
 * `CommunityNoteCard`s capped at `maxVisible` with a "Show all" toggle + a
 * "View all" link to the address page.
 */
import type React from 'react';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { RiDiscussLine } from '@oxy.so/bloom/icons/RiDiscussLine';
import { RiEditBoxLine } from '@oxy.so/bloom/icons/RiEditBoxLine';
import { RiEditLine } from '@oxy.so/bloom/icons/RiEditLine';
import { RiExternalLinkLine } from '@oxy.so/bloom/icons/RiExternalLinkLine';
import { RiStarFill } from '@oxy.so/bloom/icons/RiStarFill';
import {
  SegmentedControl,
  SegmentedControlItem,
  SegmentedControlItemText,
} from '@oxy.so/bloom/segmented-control';

import { Button } from '@oxy.so/bloom/button';
import * as Skeleton from '@oxy.so/bloom/skeleton';
import { useTheme } from '@oxy.so/bloom/theme';
import { H1 } from '@oxy.so/bloom/typography';
import { Text as BloomText } from '@/components/ui/ClassNameText';

import { CommunityNoteCard } from '@/components/property/CommunityNoteCard';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Stars } from '@/components/ui/Stars';
import { SectionHeader, SECTION_GUTTER } from '@/components/property/Section';
import { useAddressReviews } from '@/hooks/useAddressReviews';
import { hairline, radius, spacing } from '@/constants/styles';
import type { Property, ReviewDTO } from '@homiio/shared-types';

interface CommunityNotesSectionProps {
  property: Property;
  variant?: 'full' | 'preview';
}

type SortKey = 'recent' | 'highest' | 'helpful';

const STAR_SCALE = [5, 4, 3, 2, 1] as const;
const SUMMARY_STAR_SIZE = 16;

interface AggregatedStats {
  averageRating: number;
  totalNotes: number;
  distribution: Record<number, number>;
}

const computeStats = (notes: ReviewDTO[]): AggregatedStats | null => {
  if (notes.length === 0) return null;
  const distribution: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  let ratingSum = 0;
  for (const note of notes) {
    const rating = note.rating || 0;
    ratingSum += rating;
    const bucket = Math.min(STAR_SCALE[0], Math.max(1, Math.round(rating)));
    distribution[bucket] += 1;
  }
  return {
    averageRating: ratingSum / notes.length,
    totalNotes: notes.length,
    distribution,
  };
};

const sortNotes = (notes: ReviewDTO[], sort: SortKey): ReviewDTO[] => {
  const copy = [...notes];
  switch (sort) {
    case 'highest':
      return copy.sort((a, b) => (b.rating || 0) - (a.rating || 0));
    case 'helpful':
      return copy.sort((a, b) => (b.helpfulCount ?? 0) - (a.helpfulCount ?? 0));
    case 'recent':
    default:
      return copy.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }
};

interface RatingSummaryProps {
  stats: AggregatedStats;
}

const RatingSummary: React.FC<RatingSummaryProps> = ({ stats }) => {
  const { t } = useTranslation();
  const { colors } = useTheme();
  return (
    <View className="border-border" style={styles.summary}>
      <View style={styles.summaryScore}>
        <H1 style={styles.summaryNumber}>{stats.averageRating.toFixed(1)}</H1>
        <View style={styles.summaryScoreMeta}>
          <Stars rating={stats.averageRating} size={SUMMARY_STAR_SIZE} />
          <BloomText className="text-sm text-muted-foreground">
            {t('property.communityNotes.count', { count: stats.totalNotes })}
          </BloomText>
        </View>
      </View>

      <View
        style={styles.distribution}
        accessibilityLabel={t('property.communityNotes.distributionLabel')}
      >
        {STAR_SCALE.map((star) => {
          const count = stats.distribution[star] ?? 0;
          const ratio = stats.totalNotes > 0 ? count / stats.totalNotes : 0;
          return (
            <View key={star} style={styles.distributionRow}>
              <BloomText className="text-xs text-muted-foreground" style={styles.distributionStar}>
                {star}
              </BloomText>
              <RiStarFill width={11} height={11} fill={colors.textTertiary} />
              <View className="bg-muted" style={styles.distributionTrack}>
                <View
                  className="bg-foreground"
                  style={[styles.distributionFill, { width: `${Math.round(ratio * 100)}%` }]}
                />
              </View>
              <BloomText className="text-xs text-muted-foreground" style={styles.distributionCount}>
                {count}
              </BloomText>
            </View>
          );
        })}
      </View>
    </View>
  );
};

const isSortKey = (value: string): value is SortKey =>
  value === 'recent' || value === 'highest' || value === 'helpful';

export const CommunityNotesSection: React.FC<CommunityNotesSectionProps> = ({
  property,
  variant = 'preview',
}) => {
  const { t } = useTranslation();
  const router = useRouter();

  const isPreview = variant === 'preview';
  const maxVisible = isPreview ? 4 : 10;

  const [sort, setSort] = useState<SortKey>('recent');
  const [expanded, setExpanded] = useState(false);

  const {
    addressId,
    reviews: notes,
    query: { isLoading: loading, error: queryError, refetch },
  } = useAddressReviews(property);

  const error = queryError
    ? queryError instanceof Error
      ? queryError.message
      : t('property.communityNotes.errorTitle')
    : null;

  const stats = useMemo(() => computeStats(notes), [notes]);
  const sortedNotes = useMemo(() => sortNotes(notes, sort), [notes, sort]);

  const visibleNotes = useMemo(
    () => (expanded ? sortedNotes : sortedNotes.slice(0, maxVisible)),
    [sortedNotes, expanded, maxVisible],
  );

  if (!addressId) return null;

  const handleViewAll = () => {
    router.push(`/addresses/${addressId}?tab=reviews`);
  };

  const handleAddNote = () => {
    router.push(`/reviews/write?addressId=${addressId}`);
  };

  const hasNotes = !loading && !error && notes.length > 0;
  const showSort = hasNotes && notes.length > 1;
  const canExpandInline = notes.length > maxVisible && !expanded;
  const sortOptions: { key: SortKey; label: string }[] = [
    { key: 'recent', label: t('property.communityNotes.sort.recent') },
    { key: 'highest', label: t('property.communityNotes.sort.highest') },
    { key: 'helpful', label: t('property.communityNotes.sort.helpful') },
  ];

  return (
    <View>
      <SectionHeader
        title={t('property.communityNotes.title')}
        subtitle={t('property.communityNotes.subtitle')}
      />

      <View style={styles.body}>
        {loading ? (
          <View style={styles.skeletonList}>
            {Array.from({ length: 3 }).map((_, idx) => (
              <View key={idx} style={styles.skeletonCard}>
                <View style={styles.skeletonHeader}>
                  <Skeleton.Box width={40} height={40} borderRadius={20} />
                  <View style={styles.skeletonHeaderText}>
                    <Skeleton.Box width="50%" height={13} borderRadius={4} />
                    <Skeleton.Box
                      width="35%"
                      height={11}
                      borderRadius={4}
                      style={styles.skeletonLine}
                    />
                  </View>
                </View>
                <Skeleton.Box
                  width="100%"
                  height={12}
                  borderRadius={4}
                  style={styles.skeletonLine}
                />
                <Skeleton.Box
                  width="80%"
                  height={12}
                  borderRadius={4}
                  style={styles.skeletonLine}
                />
              </View>
            ))}
          </View>
        ) : null}

        {error ? (
          <ErrorState
            icon={RiDiscussLine}
            title={t('property.communityNotes.errorTitle')}
            description={error}
            retryLabel={t('common.tryAgain')}
            onRetry={() => {
              refetch();
            }}
          />
        ) : null}

        {!loading && !error && notes.length === 0 ? (
          <EmptyState
            title={t('property.communityNotes.emptyTitle')}
            description={t('property.communityNotes.emptyDescription')}
            actionText={t('property.communityNotes.addAction')}
            actionIcon={RiEditBoxLine}
            onAction={handleAddNote}
          />
        ) : null}

        {hasNotes ? (
          <>
            {stats ? <RatingSummary stats={stats} /> : null}

            {showSort ? (
              <View style={styles.sortRow}>
                <SegmentedControl
                  label={t('property.communityNotes.sort.label')}
                  type="radio"
                  value={sort}
                  onChange={(value: string) => {
                    if (isSortKey(value)) setSort(value);
                  }}
                >
                  {sortOptions.map((option) => (
                    <SegmentedControlItem key={option.key} value={option.key}>
                      <SegmentedControlItemText>{option.label}</SegmentedControlItemText>
                    </SegmentedControlItem>
                  ))}
                </SegmentedControl>
              </View>
            ) : null}

            <View style={styles.notesList}>
              {visibleNotes.map((note, index) => (
                <View
                  key={note.id}
                  className={index > 0 ? 'border-border' : undefined}
                  style={[styles.noteRow, index > 0 && styles.noteRowDivider]}
                >
                  <CommunityNoteCard note={note} />
                </View>
              ))}
            </View>

            <View style={styles.actionsRow}>
              {canExpandInline ? (
                <Button
                  onPress={() => setExpanded(true)}
                  size="md"
                  accessibilityLabel={t('property.communityNotes.showAll', { count: notes.length })}
                  tone="neutral"
                  appearance="outline"
                >
                  {t('property.communityNotes.showAll', { count: notes.length })}
                </Button>
              ) : null}

              {isPreview && notes.length > 0 ? (
                <Button
                  onPress={handleViewAll}
                  size="md"
                  leadingIcon={RiExternalLinkLine}
                  accessibilityLabel={t('property.communityNotes.showMore')}
                  tone="accent"
                  appearance="subtle"
                >
                  {t('property.communityNotes.showMore')}
                </Button>
              ) : null}

              <Button
                onPress={handleAddNote}
                size="md"
                leadingIcon={RiEditLine}
                accessibilityLabel={t('property.communityNotes.addAction')}
                tone="accent"
                appearance="subtle"
              >
                {t('property.communityNotes.addAction')}
              </Button>
            </View>
          </>
        ) : null}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  body: {
    paddingHorizontal: SECTION_GUTTER,
    marginTop: spacing.md,
  },
  summary: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing['3xl'],
    paddingBottom: spacing.xl,
    marginBottom: spacing.lg,
    borderBottomWidth: hairline.width,
  },
  summaryScore: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  summaryNumber: {
    fontSize: 44,
    fontWeight: '700',
    letterSpacing: -1,
  },
  summaryScoreMeta: {
    gap: spacing.xs,
  },
  distribution: {
    flex: 1,
    minWidth: 200,
    gap: spacing.xs,
  },
  distributionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  distributionStar: {
    width: 10,
    textAlign: 'right',
  },
  distributionTrack: {
    flex: 1,
    height: 6,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  distributionFill: {
    height: '100%',
    borderRadius: radius.pill,
  },
  distributionCount: {
    minWidth: 20,
    textAlign: 'right',
  },
  sortRow: {
    alignItems: 'flex-start',
    marginBottom: spacing.lg,
  },
  notesList: {
    gap: 0,
  },
  noteRow: {
    paddingVertical: spacing.xl,
  },
  noteRowDivider: {
    borderTopWidth: hairline.width,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: spacing.lg,
  },
  skeletonList: {
    gap: spacing.xl,
  },
  skeletonCard: {
    gap: spacing.sm,
  },
  skeletonHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    marginBottom: spacing.xs,
  },
  skeletonHeaderText: {
    flex: 1,
  },
  skeletonLine: {
    marginTop: spacing.xs,
  },
});
