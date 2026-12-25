import { isLanOrigin } from '@/src/net/origin';
import { useTransport } from '@/src/net/transport-context';
import { readSoloSnapshot } from '@/src/state/solo-persist';
import { Main } from '@/src/ui/Main';
import { Match } from '@/src/ui/Match';
import { TableAnnouncer } from '@/src/ui/match/TableAnnouncer';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';

/**
 * `/match` route entry. Wraps `<Match />` with reload-survival glue:
 * if the page lands here cold (no transport active in this tab) but
 * the URL carries the right query params, kick off the matching
 * `joinOnline` / `joinLan` / `joinSoloResume` so the user lands back
 * in their match without having to re-navigate from the lobby.
 *
 * URL contracts (built by `matchUrlFor` in `src/net/join-info.ts`):
 *   /match?code=ABCDE         → online (server rebinds by playerId).
 *                               EXCEPT when the page itself is served
 *                               from a LAN origin (the host's
 *                               NanoHTTPD `http://lan-ip:port/…`):
 *                               in that case there's no separate
 *                               online server, so we infer the LAN
 *                               host from `window.location.origin`
 *                               and treat the URL as a LAN join.
 *                               This is what makes the single URL the
 *                               host shares from `LanInviteCard` (or
 *                               the lobby's header-row Copy URL
 *                               button) work for browser guests on
 *                               the same Wi-Fi without needing the
 *                               app installed.
 *   /match?code=ABCDE&spectate=1
 *                             → online, watching: never takes a seat
 *   /match?code=ABCDE&host=…  → LAN (host URL must still be reachable)
 *   /match?solo=1             → solo (rebuild from localStorage
 *                               snapshot in `solo-persist.ts`)
 *   /match (bare)             → no recovery — falls through to the
 *                               "No active match" stranded screen
 *
 * Online + LAN recover via the server's `playerId → seat` rebind
 * (see PR #211). Solo has no server, so the engine snapshot is
 * mirrored to `mj.activeMatch.solo.v1` on every state delta and the
 * resume seeds a fresh in-process bot loop with that snapshot.
 *
 * Each address is acted on once, so re-renders during the connecting
 * phase don't kick off duplicate joins. A mounted screen gets a second
 * address when the player taps the app link of another match.
 */
export default function MatchRoute() {
  const params = useLocalSearchParams<{
    code?: string;
    host?: string;
    solo?: string;
    spectate?: string;
  }>();
  const transport = useTransport();

  // The address the effect below last acted on. It re-runs whenever the
  // transport changes, and an explicit `transport.leave()` (e.g. from the
  // pregame lobby's Leave button) drops the transport before the route
  // change to `/` settles. Acting on `params.code` again at that point
  // would yank the user right back into the match they just left. The same
  // goes for a dropped connection, and for a LAN join whose socket the
  // browser refused to open.
  const lastAddress = useRef<string | null>(null);

  useEffect(() => {
    const address = JSON.stringify([params.code, params.host, params.solo]);
    if (address === lastAddress.current) return;
    lastAddress.current = address;
    if (typeof params.code === 'string' && params.code.length > 0) {
      if (transport.matchCode === params.code) {
        if (transport.hasTransport) return;
      } else if (transport.matchCode !== null) {
        transport.leave();
      }
      if (typeof params.host === 'string' && params.host.length > 0) {
        transport.joinLan(params.host, params.code);
        return;
      }
      // Web browser served from a LAN origin (e.g. the host's
      // NanoHTTPD `http://192.168.1.42:7777/match?code=ABCD`): no
      // explicit `host` query param is needed because the same device
      // serving the bundle IS the LAN match server. Use
      // `window.location.origin` so a host can share a single URL
      // that works in any browser on the same Wi-Fi.
      if (Platform.OS === 'web' && isLanOrigin() && typeof window !== 'undefined') {
        transport.joinLan(window.location.origin, params.code);
        return;
      }
      transport.joinOnline(params.code, { asSpectator: params.spectate === '1' });
      return;
    }
    if (params.solo === '1' && !transport.hasTransport) {
      const snap = readSoloSnapshot();
      if (snap) transport.joinSoloResume(snap);
      // Snapshot missing/stale (private mode, manual localStorage
      // wipe, schema bump) → fall through to the stranded screen
      // rather than pretending we recovered.
      return;
    }
    // No params + no transport → leave to Match.tsx's "No active
    // match" recovery screen. We deliberately don't redirect to /
    // here so a deep link with a typo is debuggable.
  }, [transport, params.code, params.host, params.solo, params.spectate]);

  return (
    <>
      <Main style={{ flex: 1 }}>
        <Match />
      </Main>
      <TableAnnouncer />
    </>
  );
}
