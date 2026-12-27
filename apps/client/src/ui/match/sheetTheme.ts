import type { Seat } from '@mahjong/game-logic';
import { MENU } from '../menu/palette';
import { type Position, SEAT_COLOR } from './seatColor';

/** Shared dialog and panel tokens on both browser tables. */
export interface SheetPalette {
  /** Primary text. */
  text: string;
  /** Secondary text. */
  text2: string;
  /** Muted labels — ≥ 4.5:1 on the glass sheet over a bright felt. */
  text3: string;
  /** Row / card fill. */
  surface: string;
  /** Pressed / hovered fill. */
  surfaceHi: string;
  /** Card border. */
  border: string;
  /** Divider hairline. */
  hairline: string;
  gold: string;
  goldTint: string;
  goldBorder: string;
  /** Text on a solid gold fill. */
  goldInk: string;
  red: string;
  redTint: string;
  redBorder: string;
  success: string;
  /** Felt backing for tile examples. */
  feltCard: string;
  feltCardBorder: string;
  /** Font stack for tile glyphs and Chinese pattern names. */
  serif: string;
}

export const GLASS_SHEET: SheetPalette = {
  text: MENU.text,
  text2: MENU.text2,
  text3: MENU.text3,
  surface: MENU.fill,
  surfaceHi: MENU.fillHi,
  border: MENU.hairline,
  hairline: MENU.hairlineSoft,
  gold: MENU.gold,
  goldTint: MENU.goldTint,
  goldBorder: MENU.goldEdge,
  goldInk: MENU.goldInk,
  red: MENU.redHi,
  redTint: MENU.redTint,
  redBorder: MENU.redEdge,
  success: MENU.successHi,
  feltCard: 'rgba(22,44,32,0.85)',
  feltCardBorder: MENU.hairline,
  serif: 'Noto Serif TC',
};

/** Switch colours inside a glass surface (settings sheet, lobby rules). */
export const GLASS_SWITCH = {
  track: 'rgba(216,168,90,0.85)',
  trackOff: 'rgba(255,255,255,0.18)',
  knob: '#f3ead8',
  knobOn: '#fbf6ea',
} as const;

/** Use the same gold track and ivory knob on both web tables.
 * React Native Web reads activeThumbColor when the switch is on. */
export function glassSwitchProps() {
  return {
    trackColor: { true: GLASS_SWITCH.track, false: GLASS_SWITCH.trackOff },
    thumbColor: GLASS_SWITCH.knob,
    ios_backgroundColor: GLASS_SWITCH.trackOff,
    ...({ activeThumbColor: GLASS_SWITCH.knobOn } as Record<string, string>),
  };
}

/** 11 px uppercase micro-label — the HUD's section / badge typography. */
export function microLabel(color: string) {
  return {
    fontSize: 11,
    lineHeight: 13,
    fontWeight: '700' as const,
    letterSpacing: 2,
    textTransform: 'uppercase' as const,
    color,
  };
}

/**
 * Perimeter position of `seat` as seen from `mySeat` — the user is
 * always at the bottom, the next seat clockwise sits on the right, the
 * seat across at the top, the previous seat on the left. Spectators
 * (`mySeat === null`) see seat 0 at the bottom.
 */
export function seatPositionFrom(mySeat: Seat | null, seat: Seat): Position {
  const offset = (seat - (mySeat ?? 0) + 4) % 4;
  return (['bottom', 'right', 'top', 'left'] as const)[offset] ?? 'bottom';
}

/** Seat accent colour (coral / jade / mauve / sky) relative to `mySeat`. */
export function seatColorFrom(mySeat: Seat | null, seat: Seat): string {
  return SEAT_COLOR[seatPositionFrom(mySeat, seat)];
}
