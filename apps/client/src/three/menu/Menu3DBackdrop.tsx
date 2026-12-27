import { type ComponentType, useEffect, useState } from 'react';
import { afterPaintWhenIdle } from '../../ui/afterPaint';

type SceneModule = typeof import('../scenes.web');

/**
 * Pull the shared 3D scenes chunk (three + TilePool + atlas) in with a
 * dynamic import once the lobby has painted and the main thread has gone
 * idle, so the first paint, LCP and TBT are measured on the DOM menu alone.
 */
function useLazyScene(pick: (m: SceneModule) => ComponentType): ComponentType | null {
  const [Scene, setScene] = useState<ComponentType | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `pick` is a module-level selector
  useEffect(() => {
    let alive = true;
    const cancel = afterPaintWhenIdle(() => {
      import('../scenes.web')
        .then((m) => {
          if (alive) setScene(() => pick(m));
        })
        .catch((err) => {
          console.warn('Menu3D: scene failed to load', err);
        });
    });
    return () => {
      alive = false;
      cancel();
    };
  }, []);
  return Scene;
}

const pickHero = (m: SceneModule) => m.HeroSceneView;

/**
 * Zero-prop hero canvas that fills its positioned parent — the lobby's
 * hero band (`HeroBandSlot`), which is ScrollView content, so the rack
 * + dice scroll with the title on the compositor (`HeroSceneView`).
 *
 * Web-only — `src/three/entry.tsx` exports `null` on native.
 */
export function Menu3DHero() {
  const Scene = useLazyScene(pickHero);
  return Scene ? <Scene /> : null;
}
