import type { ResolvedRenderer } from '../../three/renderer';

/**
 * Dark "lacquered parlour" palette for the menu + replay library, plus
 * the page-chrome rule built on it. The match surfaces keep the cream
 * `ui/colors.ts` tokens; this module is the home-screen theme only (see
 * the visual language in the Three.js rewrite brief — void gradient,
 * glass panels, gold accent). Pure — no react-native import — so the
 * static HTML shell (`app/+html.tsx`) and vitest can read the tokens;
 * `theme.ts` re-exports everything here alongside the styled recipes.
 */
export const MENU = {
  void0: '#0B1512',
  void1: '#12221D',
  /** Mid-point of the void gradient — used as the flat fallback. */
  voidMid: '#0E1B17',
  text: '#F5EFE0',
  text2: 'rgba(245,239,224,0.74)',
  /** Quietest text that still carries meaning (hints, credits, meta) —
   *  ≥ 4.5:1 on the glass + void grounds. */
  text3: 'rgba(245,239,224,0.60)',
  /** Decorative only: chevrons, icon tints. */
  text4: 'rgba(245,239,224,0.40)',
  hairline: 'rgba(245,239,224,0.12)',
  hairlineSoft: 'rgba(245,239,224,0.07)',
  fill: 'rgba(245,239,224,0.05)',
  fillHi: 'rgba(245,239,224,0.09)',
  jade: '#215440',
  jadeHi: '#28624B',
  gold: '#D8A85A',
  goldHi: '#E7BC72',
  goldInk: '#241E14',
  /** Gold for small meta text (lesson numerals) — ≥ 4.5:1 on glass. */
  goldMuted: 'rgba(216,168,90,0.85)',
  goldTint: 'rgba(216,168,90,0.14)',
  goldEdge: 'rgba(216,168,90,0.38)',
  red: '#b14d3a',
  redHi: '#FFA799',
  redTint: 'rgba(177,77,58,0.16)',
  redEdge: 'rgba(177,77,58,0.45)',
  success: '#3aa066',
  successHi: '#88E5B5',
  successTint: 'rgba(58,160,102,0.16)',
  ivory: '#F5EFE0',
  glassBg: 'rgba(12,25,21,0.88)',
  glassQuiet: 'rgba(12,25,21,0.78)',
  glassSolid: 'rgba(11,21,18,0.95)',
  shadow: '0px 6px 20px rgba(0,0,0,0.24)',
  shadowSoft: '0px 4px 12px rgba(0,0,0,0.18)',
} as const;

/** The classic shells' cream page ground (`ui/colors.ts` `cream`). */
export const CLASSIC_PAGE_BG = '#f1eadc';

export interface PageChrome {
  /** Colour painted behind the app root: html / body, the pre-hydration
   *  shell, the router's screen container, the theme-color meta. */
  background: string;
  /** Status-bar foreground that reads on `background`. */
  statusBar: 'light' | 'dark';
}

/** Which surface a route paints: the dark menu family (`/`, `/replays…`)
 *  or the match, whose shells depend on the renderer. */
export type PageSurface = 'menu' | 'match';

export function pageSurface(pathname: string | null | undefined): PageSurface {
  return pathname?.startsWith('/match') ? 'match' : 'menu';
}

/**
 * Everything the browser paints *around* the app for a route: the
 * lobby and the replay library are the parlour void under *both*
 * renderers (the classic lobby is the same dark backdrop with a DOM
 * fan), so a retracting URL bar or an overscroll on Android Chrome
 * reveals more void there — never the classic cream (round-1 feedback:
 * a cream band under the lobby cards). Only the match keys on the
 * renderer: the classic shells keep their cream, the 3D table is void.
 */
export function pageChrome(surface: PageSurface, renderer: ResolvedRenderer): PageChrome {
  return surface === 'menu' || renderer === '3d'
    ? { background: MENU.void0, statusBar: 'light' }
    : { background: CLASSIC_PAGE_BG, statusBar: 'dark' };
}
