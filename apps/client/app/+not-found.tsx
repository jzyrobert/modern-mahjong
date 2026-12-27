import { useI18n } from '@/src/i18n';
import { Main } from '@/src/ui/Main';
import { GlassButton } from '@/src/ui/menu/MenuButtons';
import { MENU, TYPE, heading } from '@/src/ui/menu/theme';
import { useRouter } from 'expo-router';
import { Text, View } from 'react-native';

/** Shown for any address that no route answers. */
export default function NotFoundRoute() {
  const router = useRouter();
  const { t } = useI18n();
  return (
    <Main
      testID="not-found-screen"
      style={{
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 14,
        padding: 24,
        backgroundColor: MENU.void0,
      }}
    >
      <Text accessibilityRole="header" style={[heading(28), { textAlign: 'center' }]}>
        {t.pageNotFound}
      </Text>
      <Text style={[TYPE.body, { maxWidth: 420, textAlign: 'center' }]}>{t.pageNotFoundHint}</Text>
      <GlassButton size="md" testID="not-found-lobby" onPress={() => router.replace('/')}>
        {t.courseBackToLobby}
      </GlassButton>
    </Main>
  );
}
