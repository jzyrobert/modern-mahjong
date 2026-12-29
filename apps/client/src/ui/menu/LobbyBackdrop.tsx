import { Platform, View } from 'react-native';
import { useGame } from '../../state/game';
import { Menu3DHero } from '../../three/entry';
import { resolveMenuBackdrop } from '../../three/renderer';
import { ScatteredTiles } from './ScatteredTiles';
import { MENU, webStyle } from './theme';

interface LobbyBackdropProps {
  /** Mount the Three.js hero when the renderer resolves to `'3d'`.
   *  The replay library passes `false` — same void, no scene. */
  scene?: boolean;
  /** Classic tile-backs in the void (default on). The empty replay
   *  library turns them off — its shelf illustration is the focal
   *  object there. */
  backs?: boolean;
  /** Draw any classic tiles, fan included (default on). The narrowest
   *  landscape lobby has no room for them clear of its cards. */
  tiles?: boolean;
  /** Centre of the warm radial glow, as viewport fractions. Defaults
   *  to the hero band; the replay library aims it at its centred card. */
  glow?: { x: number; y: number } | undefined;
}

/**
 * How far past the root's bottom edge the void gradient is painted on
 * web (CSS px). Android Chrome keeps the layout box at the *small*
 * viewport height while the URL bar retracts on scroll, so the strip
 * it exposes at the bottom shows whatever sits behind the root; the
 * overshoot puts more gradient there instead of an edge.
 */
export const BACKDROP_OVERSHOOT_PX = 160;

/**
 * Full-bleed backdrop behind the lobby / replay content: a static
 * subtly lit `#0B1512` to jade felt ground fading toward the edges
 * behind the rack (or the parlour void + classic scattered tile-backs
 * when classic fallback is active). Pointer-transparent so every DOM
 * hit target stays clickable. The gradient layers overshoot the root's
 * bottom edge (`BACKDROP_OVERSHOOT_PX`); the hero layer keeps the
 * root's exact box.
 */
export function LobbyBackdrop({
  scene = true,
  backs = true,
  tiles = true,
  glow = { x: 0.5, y: 0.3 },
}: LobbyBackdropProps) {
  const rendererSetting = useGame((s) => s.settings.renderer);
  // `resolveMenuBackdrop` (not `resolveRenderer`): under `auto` the low
  // quality tier keeps the classic scattered backs — see renderer.ts.
  const use3d = scene && Menu3DHero !== null && resolveMenuBackdrop(rendererSetting);
  const gx = `${Math.round(glow.x * 100)}%`;
  const gy = `${Math.round(glow.y * 100)}%`;
  const overshoot = Platform.OS === 'web' ? BACKDROP_OVERSHOOT_PX : 0;
  return (
    <View
      pointerEvents="none"
      testID={use3d ? 'lobby-backdrop-3d' : 'lobby-backdrop-classic'}
      style={{
        position: 'absolute',
        // The gradient extends below the viewport for the retracting URL bar.
        // Keep this paint out of document overflow so focus and window scrolling
        // cannot shift the whole app past the bottom of its own scroll views.
        ...webStyle({ position: 'fixed' }),
        top: 0,
        left: 0,
        right: 0,
        bottom: -overshoot,
        overflow: 'hidden',
      }}
    >
      <View
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: use3d ? '#0B1512' : MENU.voidMid,
          ...webStyle({
            backgroundImage: use3d
              ? `linear-gradient(180deg, ${MENU.void0} 0%, #0B1512 36%, #0B1512 72%, ${MENU.void0} 100%)`
              : `linear-gradient(180deg, ${MENU.void0} 0%, ${MENU.void1} 100%)`,
          }),
        }}
      />
      <View
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          ...webStyle({
            backgroundImage: use3d
              ? `radial-gradient(ellipse 72% 42% at ${gx} ${gy}, rgba(28,66,51,0.72) 0%, rgba(18,44,34,0.42) 48%, rgba(11,21,18,0) 100%), radial-gradient(ellipse 42% 24% at ${gx} ${gy}, rgba(216,168,90,0.08) 0%, rgba(216,168,90,0) 100%)`
              : `radial-gradient(ellipse 62% 34% at ${gx} ${gy}, rgba(58,74,58,0.55) 0%, rgba(58,74,58,0.18) 45%, rgba(58,74,58,0) 100%), radial-gradient(ellipse 40% 22% at ${gx} ${gy}, rgba(216,168,90,0.07) 0%, rgba(216,168,90,0) 100%)`,
          }),
        }}
      />
      {Platform.OS !== 'web' ? (
        <View
          style={{
            position: 'absolute',
            left: '15%',
            right: '15%',
            top: `${Math.round(glow.y * 100) - 16}%`,
            height: 260,
            borderRadius: 999,
            backgroundColor: 'rgba(58,74,58,0.25)',
          }}
        />
      ) : null}
      <View
        testID="lobby-backdrop-hero"
        style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: overshoot }}
      >
        {tiles && !use3d && (backs || scene) ? <ScatteredTiles fan={scene} /> : null}
      </View>
    </View>
  );
}
