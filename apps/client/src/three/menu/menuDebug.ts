import type { ScreenRect } from './layout';

/**
 * `globalThis.__MAHJONG_MENU_DEBUG__` — the menu hero's diagnostics
 * for the verifier and the `three-menu` spec.
 *
 * The hero (`HeroScene`, the canvas inside the lobby's hero band that
 * scrolls with the title) registers a *provider*. Its rects are
 * exposed as getters that add the hero canvas's live client rect at
 * read time, so `rack` / `band` / `diceRects` / `rackGoal` are window
 * CSS px wherever the page has scrolled to — without the scene having
 * to render (or even know) when the page scrolls.
 *
 * Everything is in window CSS px, matching Playwright's `boundingBox`.
 */
export interface MenuDebug {
  /** Keep-out factor per die (1 = clear of every rect). */
  dice: number[];
  /** How many times the dice keep-out pass ran, and how many DOM rects
   *  it saw the last time. */
  dicePlaceRuns: number;
  dicePlaceRects: number;
  /** Projected disc per die, CSS px. */
  diceRects: { x: number; y: number; r: number }[];
  /** The hero rack's live projected footprint (tiles + dice). */
  rack: ScreenRect;
  /** The hero tiles' own footprint. */
  rackTiles: ScreenRect;
  /** The hero band the rack is fitted into — the hero canvas's rect. */
  band: ScreenRect | null;
  /** Where the pure layout maths expects the settled rack (tiles +
   *  dice) to project — the live `rack` converges on it. */
  rackGoal: ScreenRect | null;
  /** How many times the hero camera's `setViewOffset` has been
   *  re-applied since build. Only a resize / band re-fit may bump it:
   *  a scroll moves the canvas itself and must leave this alone. */
  viewOffsetApplies: number;
  /** How many times the hero has re-laid its rack out (camera ease +
   *  tile tweens) since build. A viewport height change with the same
   *  width — the URL bar — must not bump it. */
  heroRelayouts: number;
  /** How many hero scenes this page has built (1 = never remounted). */
  heroBuilds: number;
}

declare global {
  // eslint-disable-next-line no-var
  var __MAHJONG_MENU_DEBUG__: MenuDebug | undefined;
}

/** What the hero scene exposes; rects are *canvas-local* CSS px. */
export interface HeroDebugProvider {
  canvasRect(): ScreenRect;
  rack(): ScreenRect;
  rackTiles(): ScreenRect;
  rackGoal(): ScreenRect | null;
  diceRects(): { x: number; y: number; r: number }[];
  dice(): number[];
  dicePlaceRuns(): number;
  dicePlaceRects(): number;
  viewOffsetApplies(): number;
  relayouts(): number;
  heroBuilds(): number;
}

let hero: HeroDebugProvider | null = null;

function shifted(r: ScreenRect, by: ScreenRect): ScreenRect {
  return { x: r.x + by.x, y: r.y + by.y, w: r.w, h: r.h };
}

function rebuild(): void {
  if (!hero) {
    globalThis.__MAHJONG_MENU_DEBUG__ = undefined;
    return;
  }
  const h = hero;
  globalThis.__MAHJONG_MENU_DEBUG__ = {
    get dice() {
      return h.dice();
    },
    get dicePlaceRuns() {
      return h.dicePlaceRuns();
    },
    get dicePlaceRects() {
      return h.dicePlaceRects();
    },
    get diceRects() {
      const c = h.canvasRect();
      return h.diceRects().map((r) => ({ x: r.x + c.x, y: r.y + c.y, r: r.r }));
    },
    get rack() {
      return shifted(h.rack(), h.canvasRect());
    },
    get rackTiles() {
      return shifted(h.rackTiles(), h.canvasRect());
    },
    get band() {
      return h.canvasRect();
    },
    get rackGoal() {
      const g = h.rackGoal();
      return g ? shifted(g, h.canvasRect()) : null;
    },
    get viewOffsetApplies() {
      return h.viewOffsetApplies();
    },
    get heroRelayouts() {
      return h.relayouts();
    },
    get heroBuilds() {
      return h.heroBuilds();
    },
  };
}

/** Hero scene: register (or, with `null`, withdraw) its provider. */
export function setHeroDebugProvider(next: HeroDebugProvider | null): void {
  hero = next;
  rebuild();
}

/** Test seam. */
export function resetMenuDebugForTests(): void {
  hero = null;
  rebuild();
}
