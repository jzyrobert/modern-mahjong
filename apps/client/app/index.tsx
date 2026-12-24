import { matchUrlFor } from '@/src/net/join-info';
import { useTransport } from '@/src/net/transport-context';
import { useGame } from '@/src/state/game';
import { Lobby } from '@/src/ui/menu/Lobby';
import { useRouter } from 'expo-router';
import { useEffect } from 'react';

/**
 * Root route. The lobby renders here while no transport is open. Once a
 * transport delivers its first `state` message the zustand store sets
 * `state` non-null; we forward to `/match?…` so the match screen takes
 * over. The query params encode the join descriptor so a browser
 * reload of `/match?code=ABCDE` (or `?solo=1`) can rebuild the
 * transport without bouncing through the lobby first — see
 * `app/match.tsx`'s reload-survival effect.
 */
export default function Index() {
  const router = useRouter();
  const state = useGame((s) => s.state);
  const joinInfo = useTransport().joinInfo;

  useEffect(() => {
    if (!state) return;
    router.replace(matchUrlFor(joinInfo));
  }, [state, joinInfo, router]);

  return <Lobby />;
}
