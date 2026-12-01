import type { ButtonIconComponent } from '@oxy.so/bloom/button';
import { useTheme } from '@oxy.so/bloom/theme';
import { useTranslation } from 'react-i18next';
import type { ViewStyle } from 'react-native';
import { EmptyState } from './EmptyState';

interface ErrorStateProps {
  icon?: ButtonIconComponent;
  title: string;
  description?: string;
  retryLabel?: string;
  onRetry?: () => void;
  style?: ViewStyle;
}

/** A section that could not load uses the same layout and action as an empty section. */
export function ErrorState({
  icon: Icon,
  title,
  description,
  retryLabel,
  onRetry,
  style,
}: ErrorStateProps) {
  const { colors } = useTheme();
  const { t } = useTranslation();
  return (
    <EmptyState
      title={title}
      description={description}
      illustration={Icon ? <Icon width={48} height={48} fill={colors.textSecondary} /> : undefined}
      onAction={onRetry}
      actionText={retryLabel ?? t('common.retry')}
      style={style}
    />
  );
}
