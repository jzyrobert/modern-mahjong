import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect } from 'react';
import { Platform } from 'react-native';
import { parseInviteFromLocation } from '@/src/net/invite-url';
import { matchUrlFor } from '@/src/net/join-info';
import { useTransport } from '@/src/net/transport-context';
import { useGame } from '@/src/state/game';
import { hasActiveMatchToConfirm } from '@/src/ui/menu/activeMatch';
import { Lobby } from '@/src/ui/menu/Lobby';

/**
 * Root route. The lobby renders here while no transport is open. Once a
 * transport delivers its first `state` message the zustand store sets
 * `state` non-null; we forward to `/match?…` so the match screen takes
 * over. The query params encode the join descriptor so a browser
 * reload of `/match?code=ABCDE` (or `?solo=1`) can rebuild the
 * transport without bouncing through the lobby first — see
 * `app/match.tsx`'s reload-survival effect.
 *
 * The lobby stays mounted under the screens opened from it. `dismissTo`
 * keeps a match that is already in front instead of rebuilding it.
 */
export default function Index() {
  const router = useRouter();
  const live = useGame((s) => s.state !== null);
  const { joinInfo, matchCode } = useTransport();
  const matchUrl = matchUrlFor(joinInfo);

  const openMatch = useCallback(() => {
    if (!live) return;
    const invite =
      Platform.OS === 'web' && typeof window !== 'undefined'
        ? parseInviteFromLocation(window.location.search, window.location.hash)
        : null;
    if (invite && invite.code !== matchCode && hasActiveMatchToConfirm()) {
      return;
    }
    router.dismissTo(matchUrl);
  }, [live, matchCode, matchUrl, router]);
  // When it starts, over any screen opened while the server was answering.
  useEffect(() => openMatch(), [openMatch]);
  // When the player comes back to the lobby during a match.
  useFocusEffect(openMatch);

  return <Lobby />;
}
