import { useRouter } from 'expo-router';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { EmptyState } from '@/components/ui/EmptyState';

export default function NotFoundScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const canGoBack = router.canGoBack();

  return (
    <View className="flex-1 justify-center p-4">
      <EmptyState
        art="notFound"
        title={t('notFound.title')}
        description={t('notFound.message')}
        actionText={canGoBack ? t('notFound.goBack') : t('emptyStates.goHome', 'Go home')}
        onAction={() => {
          if (canGoBack) router.back();
          else router.replace('/');
        }}
      />
    </View>
  );
}
