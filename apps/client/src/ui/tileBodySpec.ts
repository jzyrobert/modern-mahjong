import type { TileBackSkin } from '../state/game';
import { TILE_BACK_SKINS } from './match/skins';

export interface GradientStopSpec {
  readonly offset: string;
  readonly stopColor: string;
}

export interface BevelStopSpec extends GradientStopSpec {
  readonly stopOpacity: string;
}

export interface TileBodyGradientSpec {
  readonly sideY1: '0' | '1';
  readonly sideY2: '0' | '1';
  readonly sideStops: readonly GradientStopSpec[];
  readonly surfaceStops: readonly GradientStopSpec[];
  readonly bevelStops: readonly BevelStopSpec[];
}

const SIDE_STOPS: readonly GradientStopSpec[] = [
  { offset: '0%', stopColor: '#d8ccb1' },
  { offset: '100%', stopColor: '#a89572' },
];

const FACE_STOPS_STANDARD: readonly GradientStopSpec[] = [
  { offset: '0%', stopColor: '#fcfaf2' },
  { offset: '60%', stopColor: '#f4eede' },
  { offset: '100%', stopColor: '#e3dac6' },
];

const FACE_STOPS_HIGH_CONTRAST: readonly GradientStopSpec[] = [
  { offset: '0%', stopColor: '#ffffff' },
  { offset: '60%', stopColor: '#fbf9f2' },
  { offset: '100%', stopColor: '#ece6d6' },
];

const BEVEL_STOPS: readonly BevelStopSpec[] = [
  { offset: '0%', stopColor: '#ffffff', stopOpacity: '0.28' },
  { offset: '8%', stopColor: '#ffffff', stopOpacity: '0' },
  { offset: '92%', stopColor: '#000000', stopOpacity: '0' },
  { offset: '100%', stopColor: '#000000', stopOpacity: '0.22' },
];

const BACK_STOPS_CACHE: Record<TileBackSkin, readonly GradientStopSpec[]> = {
  cream: [
    { offset: '0%', stopColor: TILE_BACK_SKINS.cream.top },
    { offset: '100%', stopColor: TILE_BACK_SKINS.cream.bottom },
  ],
  blue: [
    { offset: '0%', stopColor: TILE_BACK_SKINS.blue.top },
    { offset: '100%', stopColor: TILE_BACK_SKINS.blue.bottom },
  ],
  plum: [
    { offset: '0%', stopColor: TILE_BACK_SKINS.plum.top },
    { offset: '100%', stopColor: TILE_BACK_SKINS.plum.bottom },
  ],
  mint: [
    { offset: '0%', stopColor: TILE_BACK_SKINS.mint.top },
    { offset: '100%', stopColor: TILE_BACK_SKINS.mint.bottom },
  ],
};

/**
 * Resolve the exact 3 SVG gradients needed for a single `TileBody` instance
 * (active surface face OR back + active side direction + NE-light bevel).
 * Previously every tile mounted 5 `<LinearGradient>` definitions (both face &
 * back and both side directions), wasting ~40% of gradient DOM/Skia nodes
 * across 136 tiles on classic 2D & mobile.
 */
export function resolveTileBodyGradients(opts: {
  faceDown: boolean;
  shadowEdge: 'bottom' | 'top';
  tileBackId: TileBackSkin;
  highContrast: boolean;
}): TileBodyGradientSpec {
  return {
    sideY1: opts.shadowEdge === 'top' ? '1' : '0',
    sideY2: opts.shadowEdge === 'top' ? '0' : '1',
    sideStops: SIDE_STOPS,
    surfaceStops: opts.faceDown
      ? BACK_STOPS_CACHE[opts.tileBackId]
      : opts.highContrast
        ? FACE_STOPS_HIGH_CONTRAST
        : FACE_STOPS_STANDARD,
    bevelStops: BEVEL_STOPS,
  };
}
