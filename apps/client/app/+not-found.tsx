import { useRouter } from 'expo-router';
import { useI18n } from '@/src/i18n';
import { PageStatus } from '@/src/ui/menu/PageStatus';
import { APP_NAME } from '@/src/ui/pageTitle';

/** Shown for any address that no route answers. */
export default function NotFoundRoute() {
  const router = useRouter();
  const { t } = useI18n();
  return (
    <PageStatus
      testID="not-found-screen"
      section={APP_NAME}
      title={t.pageNotFound}
      body={t.pageNotFoundHint}
      back={{
        label: t.courseBackToLobby,
        onPress: () => router.replace('/'),
        testID: 'not-found-lobby',
      }}
    />
  );
}
