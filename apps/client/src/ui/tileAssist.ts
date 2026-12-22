import { HONORS, type Tile } from '@mahjong/game-logic';

export type CornerTone = 'red' | 'green' | 'ink';

export interface CornerIndex {
  text: string;
  tone: CornerTone;
}

const SUIT_CODE = {
  man: { suffix: 'M', tone: 'red' as const },
  pin: { suffix: 'P', tone: 'ink' as const },
  sou: { suffix: 'S', tone: 'green' as const },
};

const HONOR_INDEX: Record<(typeof HONORS)[number], CornerIndex> = {
  E: { text: 'E', tone: 'ink' },
  S: { text: 'S', tone: 'ink' },
  W: { text: 'W', tone: 'ink' },
  N: { text: 'N', tone: 'ink' },
  Z: { text: 'C', tone: 'red' },
  F: { text: 'F', tone: 'green' },
  B: { text: 'B', tone: 'ink' },
};

/**
 * Western corner index for high-contrast / accessible tile assist mode:
 * `1M`–`9M`, `1P`–`9P`, `1S`–`9S`, `E/S/W/N`, and `C/F/B` (Red/Green/White dragons).
 */
export function tileCornerIndex(tile: Tile): CornerIndex {
  if (tile.kind === 'suit') {
    const info = SUIT_CODE[tile.suit];
    return { text: `${tile.rank}${info.suffix}`, tone: info.tone };
  }
  return HONOR_INDEX[tile.honor];
}

/**
 * Corner index directly from a 3D face-atlas cell index (`0..33`:
 * `0..8` man, `9..17` pin, `18..26` sou, `27..33` E/S/W/N/Z/F/B).
 */
export function tileCornerIndexForCell(cell: number): CornerIndex | null {
  if (!Number.isInteger(cell) || cell < 0 || cell >= 34) return null;
  if (cell < 9) return { text: `${cell + 1}M`, tone: 'red' };
  if (cell < 18) return { text: `${cell - 8}P`, tone: 'ink' };
  if (cell < 27) return { text: `${cell - 17}S`, tone: 'green' };
  const honor = HONORS[cell - 27];
  return honor ? HONOR_INDEX[honor] : null;
}

export const CORNER_TONE_HEX: Record<CornerTone, string> = {
  red: '#b51e10',
  green: '#0d5e2c',
  ink: '#111111',
};
