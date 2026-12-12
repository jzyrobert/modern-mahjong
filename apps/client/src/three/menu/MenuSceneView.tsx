import { useCallback, useMemo, useState } from 'react';
import { useGame } from '../../state/game';
import { getHeroBand } from '../../ui/menu/heroBand';
import { type SceneContext, type SceneHandle, SceneHost } from '../core/SceneHost';
import { buildHeroScene, heroFrame, heroView } from './HeroScene';
import { menuLayout } from './layout';

/**
 * The menu's hero canvas, mounted through `SceneHost` and loaded lazily
 * (`Menu3DHero`) so the lobby's first paint is DOM text; the canvas
 * fades in over 400 ms once its first frame has rendered.
 *
 * `HeroSceneView` renders the winning hand + dice inside the lobby's
 * hero band (`HeroBandSlot`), i.e. ScrollView content: it scrolls with
 * the title natively, on the compositor, with no scroll listener.
 */
const fadeStyle = (ready: boolean) => ({
  opacity: ready ? 1 : 0,
  transition: 'opacity 400ms ease-out',
  pointerEvents: 'none' as const,
});

export function HeroSceneView() {
  const tileBack = useGame((s) => s.settings.tileBack);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  const initialCamera = useMemo(() => {
    const f = heroFrame();
    const band = getHeroBand();
    return menuLayout(f.width / f.height, heroView(f, band?.w ?? 0, band?.h ?? 0)).camera;
  }, []);

  const build = useCallback(
    (ctx: SceneContext): SceneHandle => buildHeroScene(ctx, { tileBack }),
    [tileBack],
  );

  if (failed) return null;
  return (
    <SceneHost
      build={build}
      initialCamera={initialCamera}
      transparent
      rebuildKey={tileBack}
      onReady={() => setReady(true)}
      onFatal={() => setFailed(true)}
      testID="menu-3d-hero"
      style={fadeStyle(ready)}
    />
  );
}
