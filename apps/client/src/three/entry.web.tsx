import { type ComponentType, type ReactNode, Suspense, lazy } from 'react';
import { MENU } from '../ui/menu/palette';
import { Menu3DHero as MenuHero } from './menu/Menu3DBackdrop';
import type { ReplayShelf3DProps } from './menu/ReplayShelf3D';
import type { ReplayTable3DProps } from './replay/ReplayTable3D';
import type { SettingsPreview3DProps } from './settings/SettingsPreview3D';
import type { Table3DShellProps } from './table/Table3DShell';
import type { Lobby3DViewProps } from './table/hud/LobbyGlass';

export {
  portraitDiceBandShort,
  portraitDiceLessonTop,
  portraitHeldHandTop,
  portraitStripBottom,
  replayHudLayout,
  tutorialSceneRects,
} from './entryHelpers.web';

type ScenesModule = typeof import('./scenes.web');

let scenesPromise: Promise<ScenesModule> | null = null;
function loadScenes(): Promise<ScenesModule> {
  if (!scenesPromise) scenesPromise = import('./scenes.web');
  return scenesPromise;
}

/** Kick off the shared 3D chunk fetch ahead of navigating into a 3D route. */
export function preload3DScenes(): void {
  void loadScenes();
}

/**
 * Web entry for the Three.js layer — see `entry.tsx` for the platform
 * split. Every heavy 3D view is code-split via the single async chunk
 * `scenes.web.ts` + `React.lazy` so `three` is neither in `entry-*.js`
 * nor hoisted into `__common-*.js`. `Menu3DHero` defers the same chunk
 * behind FCP + idle, and pure layout helpers live in `entryHelpers.web.ts`
 * (zero `three` imports).
 */
function lazy3D<P extends object>(
  pick: (m: ScenesModule) => ComponentType<P>,
  fallback: ReactNode = null,
): ComponentType<P> {
  const LazyComp = lazy(() => loadScenes().then((m) => ({ default: pick(m) })));
  return function Lazy3DWrapper(props: P) {
    return (
      <Suspense fallback={fallback}>
        <LazyComp {...props} />
      </Suspense>
    );
  };
}

const VOID_FALLBACK = (
  <div
    style={{
      position: 'fixed',
      inset: 0,
      backgroundColor: MENU.void0,
    }}
  />
);

export const Table3DShell: ComponentType<Table3DShellProps> | null = lazy3D(
  (m) => m.Table3DShell,
  VOID_FALLBACK,
);
export const Menu3DHero: ComponentType<Record<string, never>> | null = MenuHero;
export const SettingsPreview3D: ComponentType<SettingsPreview3DProps> | null = lazy3D(
  (m) => m.SettingsPreview3D,
);
export const Tutorial3D: ComponentType<Record<string, never>> | null = lazy3D((m) => m.Tutorial3D);
export const Lobby3DView: ComponentType<Lobby3DViewProps> | null = lazy3D(
  (m) => m.LobbyGlass,
  VOID_FALLBACK,
);
export const ReplayShelf3D: ComponentType<ReplayShelf3DProps> | null = lazy3D(
  (m) => m.ReplayShelf3D,
);
export const ReplayTable3D: ComponentType<ReplayTable3DProps> | null = lazy3D(
  (m) => m.ReplayTable3D,
);
