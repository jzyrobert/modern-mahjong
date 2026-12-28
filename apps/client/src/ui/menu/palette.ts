/**
 * Shared jade, ivory and gold palette for every web surface. Pure data so
 * the static HTML, 2D React Native Web controls and WebGL HUD can share it.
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
  goldPressed: '#C99A4C',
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
  /** Small labels placed directly on a felt skin. */
  captionOnFelt: 'rgba(255,255,255,0.90)',
  glassBg: 'rgba(12,25,21,0.88)',
  glassQuiet: 'rgba(12,25,21,0.78)',
  glassSolid: 'rgba(11,21,18,0.95)',
  shadow: '0px 6px 20px rgba(0,0,0,0.24)',
  shadowSoft: '0px 4px 12px rgba(0,0,0,0.18)',
} as const;
