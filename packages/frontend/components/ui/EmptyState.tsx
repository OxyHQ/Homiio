/**
 * EmptyState — single empty UI used across the app whenever a list or
 * grid has nothing to show. Sits in place of the list content. Pattern:
 *
 *   icon
 *   title
 *   one-line subtitle
 *   action button (optional)
 *
 * Use this everywhere instead of inline "Nothing here yet" Text. Pairs
 * with ErrorState (network/fetch failure) and Skeleton.Box (loading).
 */
import type React from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';

import { Button } from '@oxy.so/bloom/button';
import type { ButtonIconComponent } from '@oxy.so/bloom/button';
import { RiErrorWarningFill } from '@oxy.so/bloom/icons/RiErrorWarningFill';
import { useTheme } from '@oxy.so/bloom/theme';
import { H3, Text as BloomText } from '@oxy.so/bloom/typography';

import { ICON_SIZES, spacing } from '@/constants/styles';

type EmptyStateProps = {
  /** A Bloom (Remix) icon component, e.g. `RiHomeLine` — never a glyph name. */
  icon?: ButtonIconComponent;
  illustration?: React.ReactNode;
  title: string;
  description?: string;
  actionText?: string;
  /** Optional Remix icon component shown before the action label. */
  actionIcon?: ButtonIconComponent;
  onAction?: () => void;
  style?: ViewStyle;
  iconSize?: number;
  iconColor?: string;
};

export function EmptyState({
  icon: Icon = RiErrorWarningFill,
  illustration,
  title,
  description,
  actionText,
  actionIcon,
  onAction,
  style,
  iconSize = ICON_SIZES.xl,
  iconColor,
}: EmptyStateProps) {
  const { colors } = useTheme();
  return (
    <View style={[styles.container, style]}>
      {illustration ?? (
        <View className="bg-muted" style={styles.iconCircle}>
          <Icon width={iconSize} height={iconSize} fill={iconColor ?? colors.textSecondary} />
        </View>
      )}

      <H3 style={styles.title}>{title}</H3>

      {description ? (
        <BloomText className="text-muted-foreground" style={styles.description}>
          {description}
        </BloomText>
      ) : null}

      {actionText && onAction ? (
        <View style={styles.action}>
          <Button
            onPress={onAction}
            size="md"
            leadingIcon={actionIcon}
            tone="accent"
            appearance="solid"
          >
            {actionText}
          </Button>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: spacing['4xl'],
    paddingHorizontal: spacing['2xl'],
    minHeight: 240,
  },
  iconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.lg,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: spacing.sm,
  },
  description: {
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
    maxWidth: 320,
  },
  action: {
    marginTop: spacing.xl,
  },
});
