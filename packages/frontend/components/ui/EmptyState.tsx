import { EmptyState as BloomEmptyState, type EmptyStateAction } from '@oxy.so/bloom/empty-state';
import type { ReactNode } from 'react';
import type { ViewStyle } from 'react-native';
import {
  HousingIllustration,
  type HousingIllustrationName,
} from '@/assets/illustrations/HousingIllustration';

type EmptyStateProps = {
  title?: string;
  description?: string;
  actionText?: string;
  actionIcon?: EmptyStateAction['icon'];
  onAction?: () => void;
  style?: ViewStyle;
  art?: HousingIllustrationName;
  illustration?: ReactNode;
  footer?: ReactNode;
  compact?: boolean;
};

export function EmptyState({
  title,
  description,
  actionText,
  actionIcon,
  onAction,
  style,
  art = 'search',
  illustration,
  footer,
  compact,
}: EmptyStateProps) {
  return (
    <BloomEmptyState
      title={title}
      description={description}
      illustration={illustration ?? <HousingIllustration name={art} size={compact ? 76 : 120} />}
      action={
        actionText && onAction
          ? { label: actionText, icon: actionIcon, onPress: onAction }
          : undefined
      }
      variant={compact ? 'compact' : 'comfortable'}
      footer={footer}
      minHeight={compact ? undefined : 240}
      style={style}
    />
  );
}
