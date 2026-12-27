import {
  Component,
  type ComponentType,
  type ErrorInfo,
  type LazyExoticComponent,
  lazy,
  type ReactNode,
  Suspense,
  useState,
} from 'react';
import { MENU } from '../ui/menu/palette';
import { Menu3DHero as MenuHero } from './menu/Menu3DBackdrop';
import type { ReplayShelf3DProps } from './menu/ReplayShelf3D';
import type { ReplayTable3DProps } from './replay/ReplayTable3D';
import type { SettingsPreview3DProps } from './settings/SettingsPreview3D';
import type { Lobby3DViewProps } from './table/hud/LobbyGlass';
import type { Table3DShellProps } from './table/Table3DShell';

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

/**
 * Load the shared async `scenes.web` chunk. Clears the cached promise on
 * rejection (and rethrows for Suspense / error boundaries) so transient
 * offline, CDN, or service-worker rollover failures do not poison 3D for
 * the lifetime of the tab.
 */
export function loadScenes(): Promise<ScenesModule> {
  if (!scenesPromise) {
    const pending = import('./scenes.web').catch((err: unknown) => {
      if (scenesPromise === pending) scenesPromise = null;
      throw err;
    });
    scenesPromise = pending;
  }
  return scenesPromise;
}

/** Kick off the shared 3D chunk fetch ahead of navigating into a 3D route. */
export function preload3DScenes(): void {
  void loadScenes().catch(() => {});
}

export interface Lazy3DErrorBoundaryProps {
  fallback: ReactNode;
  onError?: ((error: Error) => void) | undefined;
  children: ReactNode;
}

interface Lazy3DErrorBoundaryState {
  hasError: boolean;
}

/**
 * Isolates lazy 3D chunk load failures and WebGL / render errors so
 * non-table 3D surfaces degrade to their 2D fallback instead of tripping
 * the root `ErrorBoundary`.
 */
export class Lazy3DErrorBoundary extends Component<
  Lazy3DErrorBoundaryProps,
  Lazy3DErrorBoundaryState
> {
  override state: Lazy3DErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): Lazy3DErrorBoundaryState {
    return { hasError: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.warn('3D view failed; rendering fallback:', error, info.componentStack);
    this.props.onError?.(error);
  }

  override render(): ReactNode {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

interface Lazy3DOptions<P extends object> {
  /**
   * Optional fallback rendered inside `lazy3D` on chunk or render failures.
   * Omit when an outer boundary owns the fallback (`Table3DShell` under
   * `SceneErrorBoundary`, `Lobby3DView` / `ReplayShelf3D` under their
   * callers' 2D fallbacks).
   */
  errorFallback?: ((props: P) => ReactNode) | undefined;
  /** Optional hook invoked when `errorFallback` catches a failure. */
  onError?: ((props: P, error: Error) => void) | undefined;
  /** Gate the internal boundary per mount (e.g. only when caller handles `onFatal`). */
  catchErrors?: ((props: P) => boolean) | undefined;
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
  options?: Lazy3DOptions<P>,
): ComponentType<P> {
  const createLazy = (): LazyExoticComponent<ComponentType<P>> => {
    const comp: LazyExoticComponent<ComponentType<P>> = lazy(() =>
      loadScenes()
        .then((m) => ({ default: pick(m) }))
        .catch((err: unknown) => {
          // Drop the rejected React.lazy instance so the next mount retries
          // `loadScenes()` instead of rethrowing the cached rejection forever.
          if (LazyComp === comp) LazyComp = createLazy();
          throw err;
        }),
    );
    return comp;
  };
  let LazyComp = createLazy();

  // biome-ignore lint/correctness/noComponentHookFactories: module-level lazy wrapper factory, never invoked during render
  return function Lazy3DWrapper(props: P) {
    // Pin the lazy instance for this mount so a rejection settles cleanly
    // into the error boundary without re-triggering a retry loop in place.
    const [Comp] = useState(() => LazyComp);
    const content = (
      <Suspense fallback={fallback}>
        <Comp {...props} />
      </Suspense>
    );
    if (options?.errorFallback && (!options.catchErrors || options.catchErrors(props))) {
      return (
        <Lazy3DErrorBoundary
          fallback={options.errorFallback(props)}
          onError={options.onError ? (err) => options.onError?.(props, err) : undefined}
        >
          {content}
        </Lazy3DErrorBoundary>
      );
    }
    return content;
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
  null,
  {
    errorFallback: (props) => props.fallback ?? null,
  },
);
export const Tutorial3D: ComponentType<Record<string, never>> | null = lazy3D(
  (m) => m.Tutorial3D,
  null,
  {
    errorFallback: () => null,
  },
);
export const Lobby3DView: ComponentType<Lobby3DViewProps> | null = lazy3D(
  (m) => m.LobbyGlass,
  VOID_FALLBACK,
);
export const ReplayShelf3D: ComponentType<ReplayShelf3DProps> | null = lazy3D(
  (m) => m.ReplayShelf3D,
);
export const ReplayTable3D: ComponentType<ReplayTable3DProps> | null = lazy3D(
  (m) => m.ReplayTable3D,
  null,
  {
    errorFallback: () => null,
    catchErrors: (props) => typeof props.onFatal === 'function',
    onError: (props, err) => props.onFatal?.(err.message || '3D table failed'),
  },
);
