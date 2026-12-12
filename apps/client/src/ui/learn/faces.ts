import type { Honor, Suit, SuitRank, Tile } from '@mahjong/game-logic';

export type Face =
  | `m${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}`
  | `p${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}`
  | `s${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}`
  | 'E'
  | 'S'
  | 'W'
  | 'N'
  | 'Z'
  | 'F'
  | 'B';

export interface FaceFamily {
  readonly id: string;
  readonly name: string;
  readonly hint: string;
  readonly faces: readonly Face[];
}

const SUIT_BY_PREFIX: Record<'m' | 'p' | 's', Suit> = {
  m: 'man',
  p: 'pin',
  s: 'sou',
};

const SUIT_LABEL: Record<Suit, string> = {
  man: 'Characters',
  pin: 'Dots',
  sou: 'Bamboo',
};

const SUIT_SINGULAR: Record<Suit, string> = {
  man: 'Character',
  pin: 'Dot',
  sou: 'Bamboo',
};

const HONOR_NAMES: Record<Honor, string> = {
  E: 'East wind',
  S: 'South wind',
  W: 'West wind',
  N: 'North wind',
  Z: 'Red dragon',
  F: 'Green dragon',
  B: 'White dragon',
};

const MAN_HINTS: Record<SuitRank, string> = {
  1: 'One horizontal bar (一) above 萬/万 — literally 1.',
  2: 'Two stacked horizontal bars (二) above 萬/万 — literally 2.',
  3: 'Three stacked horizontal bars (三) above 萬/万 — literally 3.',
  4: 'Box frame with two hanging strokes inside (四) above 萬/万 — four sides.',
  5: 'Crossed horizontal bars with a right-side hook (五) above 萬/万.',
  6: 'Top dot, crossbar, and two splayed legs below (六) above 萬/万.',
  7: 'Crossed bar with a wide curved hook at the bottom (七) above 萬/万 — like an upside-down 7.',
  8: 'Two angled strokes parting like a tent roof (八) above 萬/万.',
  9: 'Sweeping curved hook crossing a vertical stroke (九) above 萬/万.',
};

const PIN_HINTS: Record<SuitRank, string> = {
  1: 'A single large decorative medallion or lotus wheel in the center.',
  2: 'Two circles stacked vertically.',
  3: 'Three circles arranged in a diagonal line.',
  4: 'Four circles in a 2×2 square.',
  5: 'Five circles in a 2×2 square with one in the center, like a die.',
  6: 'Six circles in two vertical columns of three.',
  7: 'Seven circles, with a slanted row of three above a 2×2 square.',
  8: 'Eight circles in two vertical columns of four.',
  9: 'Nine circles in a full 3×3 grid.',
};

const SOU_HINTS: Record<SuitRank, string> = {
  1: 'A bird (sparrow or peacock) perched on a twig instead of a single stick.',
  2: 'Two vertical bamboo sticks stacked end-to-end.',
  3: 'Three bamboo sticks in a triangle, with one centered above two.',
  4: 'Four bamboo sticks in a 2×2 grid.',
  5: 'Five bamboo sticks at four corners with one stick in the center.',
  6: 'Six bamboo sticks in two rows of three.',
  7: 'Seven bamboo sticks, with one lone stick at the top over two rows of three.',
  8: 'Eight bamboo sticks, with outer vertical pairs framing an M/W chevron in the middle.',
  9: 'Nine bamboo sticks in three rows of three.',
};

const HONOR_HINTS: Record<Honor, string> = {
  E: 'East (東 or 东) shows a stacked box with a central spine and two side legs, or simplified 东 with a hooked cross above two dots.',
  S: 'South (南) has a cross above a wide open gate enclosing a smaller cross.',
  W: 'West (西) has a flat roof bar over a wide box with two bent legs hanging inside.',
  N: 'North (北) looks like two figures standing back-to-back on left and right.',
  Z: 'Red dragon (中) is a single vertical line piercing straight through the middle of a rectangle.',
  F: 'Green dragon (發 or 发) has a dense crest above a bow-and-arrow frame, or simplified 发 with a sweeping diagonal.',
  B: 'White dragon (白) is an empty blue or dark rectangular frame, or a completely blank face (check with the table about spare blanks).',
};

export const FAMILIES: readonly FaceFamily[] = [
  {
    id: 'man',
    name: 'Characters',
    hint: 'Chinese numerals 一–九 stacked above 萬 (or simplified 万) — 4 copies each, 1–9.',
    faces: ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9'],
  },
  {
    id: 'pin',
    name: 'Dots',
    hint: 'Concentric circle medallions counted 2–9, plus a large decorative 1 Dot — 4 copies each.',
    faces: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9'],
  },
  {
    id: 'sou',
    name: 'Bamboo',
    hint: 'Jointed bamboo sticks counted 2–9, plus a bird illustration for 1 Bamboo — 4 copies each.',
    faces: ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9'],
  },
  {
    id: 'winds',
    name: 'Winds',
    hint: 'Four direction characters (East 東/东, South 南, West 西, North 北) — no numbers, 4 copies each.',
    faces: ['E', 'S', 'W', 'N'],
  },
  {
    id: 'dragons',
    name: 'Dragons',
    hint: 'Three special honor tiles (中, 發/发, and the framed or blank White tile) — 4 copies each.',
    faces: ['Z', 'F', 'B'],
  },
] as const;

/** Convert a compact `Face` code (e.g. `'m5'`, `'E'`) into an engine `Tile`. */
export function faceTile(face: Face): Tile {
  if (face.length === 2) {
    const suit = SUIT_BY_PREFIX[face[0] as 'm' | 'p' | 's'];
    const rank = Number(face[1]) as SuitRank;
    return { kind: 'suit', suit, rank, copy: 0 };
  }
  return { kind: 'honor', honor: face as Honor, copy: 0 };
}

/** Human-readable English name for a tile face (e.g. `"5 Characters"`, `"East wind"`). */
export function faceName(face: Face): string {
  const tile = faceTile(face);
  if (tile.kind === 'suit') {
    const label = tile.rank === 1 ? SUIT_SINGULAR[tile.suit] : SUIT_LABEL[tile.suit];
    return `${tile.rank} ${label}`;
  }
  return HONOR_NAMES[tile.honor];
}

/** Short physical recognition cue for identifying a tile without reading Chinese. */
export function faceHint(face: Face): string {
  const tile = faceTile(face);
  if (tile.kind === 'honor') {
    return HONOR_HINTS[tile.honor];
  }
  if (tile.suit === 'man') return MAN_HINTS[tile.rank];
  if (tile.suit === 'pin') return PIN_HINTS[tile.rank];
  return SOU_HINTS[tile.rank];
}
