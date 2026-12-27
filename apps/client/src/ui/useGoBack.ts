import { type Href, useNavigation, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { useI18n } from '../i18n';

/**
 * Leave a screen for the one that opened it, which is still mounted underneath
 * with its state. A direct visit has nothing underneath and opens `home`.
 */
export function useGoBack(home: Href): () => void {
  const router = useRouter();
  return useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace(home);
  }, [router, home]);
}

/** Back button for a screen that opens from the lobby and from other screens. */
export function useBackButton(): { label: string; onPress: () => void } {
  const { t } = useI18n();
  const navigation = useNavigation();
  const onPress = useGoBack('/');
  // Read once: this screen tops the stack as it mounts, and the one that
  // opened it stays put for as long as this one is there.
  const [opener] = useState(() => navigation.getState()?.routes.at(-2)?.name);
  return { label: opener && opener !== 'index' ? t.back : t.puzzleBackToLobby, onPress };
}
