import type { Meld } from './hand.js';
import {
  type Copy,
  HONORS,
  type Honor,
  SUITS,
  type Suit,
  type SuitRank,
  type Tile,
  faceKey,
  sameFace,
  sortHand,
} from './tiles.js';

export type HandNotationErrorCode =
  | 'EMPTY_INPUT'
  | 'UNEXPECTED_TOKEN'
  | 'UNTERMINATED_GROUP'
  | 'NESTED_GROUP'
  | 'INVALID_HONOR_DIGIT'
  | 'DANGLING_DIGITS'
  | 'INVALID_MELD'
  | 'INVALID_WINNING_TILE'
  | 'TOO_MANY_COPIES';

export interface HandNotationError {
  code: HandNotationErrorCode;
  message: string;
  position: number;
}

export type ParseHandNotationResult =
  | {
      ok: true;
      concealed: Tile[];
      melds: Meld[];
      /** Optional winning tile parsed after a `+` separator (e.g. `"123m456p789s45s88p + 3s"`). */
      winningTile?: Tile;
      /** Every tile across `concealed`, `melds`, and `winningTile` with unique `copy` indices (`0..3`). */
      allTiles: Tile[];
    }
  | {
      ok: false;
      error: HandNotationError;
    };

const NUMERIC_HONORS: readonly Honor[] = ['E', 'S', 'W', 'N', 'Z', 'F', 'B'] as const;

const LETTER_HONORS: Readonly<Record<string, Honor>> = {
  E: 'E',
  S: 'S',
  W: 'W',
  N: 'N',
  C: 'Z',
  Z: 'Z',
  F: 'F',
  B: 'B',
};

const SUIT_LETTERS: Readonly<Record<string, Suit>> = {
  m: 'man',
  p: 'pin',
  s: 'sou',
};

const SUIT_SUFFIX: Readonly<Record<Suit, string>> = {
  man: 'm',
  pin: 'p',
  sou: 's',
};

/**
 * Parse standard compact mahjong hand notation into validated distinct `Tile[]`
 * and optional `Meld[]` (enforcing unique `0..3` copy indices and the 4-copy
 * limit per tile face across the entire hand):
 *
 *   - Suit groups: `123m`, `456p`, `789s` (case-insensitive)
 *   - Honors: `E`/`S`/`W`/`N` (winds), `C`/`Z` (red dragon 中), `F` (發), `B` (白),
 *     plus numeric honor shorthand `1-7z` (`1-4z` = E/S/W/N, `5-7z` = Z/F/B)
 *   - Open melds in square brackets: `[123m]` (chi), `[EEE]` (peng), `[FFFF]` (exposed gang)
 *   - Concealed gangs in parentheses: `(9999m)`
 *   - Optional winning tile after `+`: `"123m456p789s45s88p + 3s"`
 */
export function parseHandNotation(input: string): ParseHandNotationResult {
  const trimmed = input.trim();
  if (trimmed.length === 0) {
    return fail('EMPTY_INPUT', 'Hand notation is empty', 0);
  }

  // Locate optional top-level `+` winning-tile separator (outside brackets).
  let plusIdx = -1;
  let depth = 0;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (ch === '[' || ch === '(') depth++;
    else if (ch === ']' || ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === '+' && depth === 0) {
      if (plusIdx >= 0) {
        return fail('UNEXPECTED_TOKEN', "Only one '+' winning-tile separator is allowed", i);
      }
      plusIdx = i;
    }
  }

  const mainInput = plusIdx >= 0 ? input.slice(0, plusIdx) : input;
  const winInput = plusIdx >= 0 ? input.slice(plusIdx + 1) : null;

  const copyCounts = new Uint8Array(34);
  const concealed: Tile[] = [];
  const melds: Meld[] = [];
  const allTiles: Tile[] = [];

  const allocTile = (
    spec: { kind: 'suit'; suit: Suit; rank: SuitRank } | { kind: 'honor'; honor: Honor },
    position: number,
  ): { ok: true; tile: Tile } | { ok: false; error: HandNotationError } => {
    const probe: Tile =
      spec.kind === 'suit'
        ? { kind: 'suit', suit: spec.suit, rank: spec.rank, copy: 0 }
        : { kind: 'honor', honor: spec.honor, copy: 0 };
    const k = faceKey(probe);
    const nextCopy = copyCounts[k]!;
    if (nextCopy >= 4) {
      const label = spec.kind === 'suit' ? `${spec.rank}${SUIT_SUFFIX[spec.suit]}` : spec.honor;
      return fail('TOO_MANY_COPIES', `More than 4 copies of ${label}`, position);
    }
    copyCounts[k] = nextCopy + 1;
    const tile: Tile =
      spec.kind === 'suit'
        ? { kind: 'suit', suit: spec.suit, rank: spec.rank, copy: nextCopy as Copy }
        : { kind: 'honor', honor: spec.honor, copy: nextCopy as Copy };
    return { ok: true, tile };
  };

  const parseSegment = (
    text: string,
    baseOffset: number,
  ): { ok: true; tiles: Tile[] } | { ok: false; error: HandNotationError } => {
    const out: Tile[] = [];
    const pendingDigits: { digit: number; pos: number }[] = [];

    for (let i = 0; i < text.length; i++) {
      const ch = text[i]!;
      const absPos = baseOffset + i;

      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === ',') {
        if (pendingDigits.length > 0) {
          return fail(
            'DANGLING_DIGITS',
            'Digits without suit suffix before whitespace',
            pendingDigits[0]!.pos,
          );
        }
        continue;
      }

      if (ch >= '1' && ch <= '9') {
        pendingDigits.push({ digit: ch.charCodeAt(0) - 48, pos: absPos });
        continue;
      }

      const lower = ch.toLowerCase();
      const upper = ch.toUpperCase();

      if (pendingDigits.length > 0) {
        if (lower === 'm' || lower === 'p' || lower === 's') {
          const suit = SUIT_LETTERS[lower]!;
          for (const d of pendingDigits) {
            const res = allocTile({ kind: 'suit', suit, rank: d.digit as SuitRank }, d.pos);
            if (!res.ok) return res;
            out.push(res.tile);
          }
          pendingDigits.length = 0;
          continue;
        }
        if (lower === 'z') {
          for (const d of pendingDigits) {
            if (d.digit < 1 || d.digit > 7) {
              return fail(
                'INVALID_HONOR_DIGIT',
                `Numeric honor digit '${d.digit}z' must be between 1 and 7`,
                d.pos,
              );
            }
            const honor = NUMERIC_HONORS[d.digit - 1]!;
            const res = allocTile({ kind: 'honor', honor }, d.pos);
            if (!res.ok) return res;
            out.push(res.tile);
          }
          pendingDigits.length = 0;
          continue;
        }
        return fail(
          'UNEXPECTED_TOKEN',
          `Expected suit suffix (m/p/s/z) after digits, got '${ch}'`,
          absPos,
        );
      }

      const honor = LETTER_HONORS[upper];
      if (honor !== undefined) {
        const res = allocTile({ kind: 'honor', honor }, absPos);
        if (!res.ok) return res;
        out.push(res.tile);
        continue;
      }

      return fail('UNEXPECTED_TOKEN', `Unexpected character '${ch}' in hand notation`, absPos);
    }

    if (pendingDigits.length > 0) {
      return fail(
        'DANGLING_DIGITS',
        'Digits without suit suffix at end of group',
        pendingDigits[0]!.pos,
      );
    }

    return { ok: true, tiles: out };
  };

  let idx = 0;
  while (idx < mainInput.length) {
    const ch = mainInput[idx]!;
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === ',') {
      idx++;
      continue;
    }

    if (ch === '[' || ch === '(') {
      const isConcealedGang = ch === '(';
      const closeCh = isConcealedGang ? ')' : ']';
      const startPos = idx;
      let closeIdx = -1;
      for (let j = idx + 1; j < mainInput.length; j++) {
        const c = mainInput[j]!;
        if (c === '[' || c === '(') {
          return fail('NESTED_GROUP', `Nested '${c}' inside meld group`, j);
        }
        if (c === closeCh) {
          closeIdx = j;
          break;
        }
        if (c === (isConcealedGang ? ']' : ')')) {
          return fail('UNEXPECTED_TOKEN', `Mismatched closing bracket '${c}'`, j);
        }
      }
      if (closeIdx < 0) {
        return fail('UNTERMINATED_GROUP', `Missing closing '${closeCh}' for meld group`, startPos);
      }
      const inner = mainInput.slice(idx + 1, closeIdx);
      const parsed = parseSegment(inner, idx + 1);
      if (!parsed.ok) return parsed;
      const meldRes = classifyParsedMeld(parsed.tiles, isConcealedGang, startPos);
      if (!meldRes.ok) return meldRes;
      melds.push(meldRes.meld);
      allTiles.push(...meldRes.meld.tiles);
      idx = closeIdx + 1;
      continue;
    }

    if (ch === ']' || ch === ')') {
      return fail('UNEXPECTED_TOKEN', `Unexpected closing '${ch}' without opening bracket`, idx);
    }

    // Consume plain concealed run up to the next group delimiter.
    const segStart = idx;
    while (idx < mainInput.length) {
      const c = mainInput[idx]!;
      if (c === '[' || c === '(' || c === ']' || c === ')') break;
      idx++;
    }
    const parsed = parseSegment(mainInput.slice(segStart, idx), segStart);
    if (!parsed.ok) return parsed;
    concealed.push(...parsed.tiles);
    allTiles.push(...parsed.tiles);
  }

  let winningTile: Tile | undefined;
  if (winInput !== null) {
    const parsedWin = parseSegment(winInput, plusIdx + 1);
    if (!parsedWin.ok) return parsedWin;
    if (parsedWin.tiles.length !== 1) {
      return fail(
        'INVALID_WINNING_TILE',
        `Expected exactly 1 winning tile after '+' (got ${parsedWin.tiles.length})`,
        plusIdx + 1,
      );
    }
    winningTile = parsedWin.tiles[0]!;
    allTiles.push(winningTile);
  }

  if (allTiles.length === 0) {
    return fail('EMPTY_INPUT', 'Hand notation contains no tiles', 0);
  }

  return {
    ok: true,
    concealed,
    melds,
    ...(winningTile !== undefined ? { winningTile } : {}),
    allTiles,
  };
}

/**
 * Format concealed tiles, optional melds, and optional winning tile into
 * canonical compact mahjong notation (losslessly round-trippable through
 * `parseHandNotation`):
 *   - Concealed tiles sorted as `123m456p789sESWNZFB`
 *   - Open melds as `[123m]`, `[EEE]`, `[FFFF]`
 *   - Concealed gangs as `(9999m)`
 *   - Optional winning tile as `+ 3s`
 */
export function formatHandNotation(
  tiles: readonly Tile[],
  melds: readonly Meld[] = [],
  winningTile?: Tile,
): string {
  const parts: string[] = [];
  if (tiles.length > 0) {
    parts.push(formatTileGroup(tiles));
  }
  for (const meld of melds) {
    const inner = formatTileGroup(meld.tiles);
    parts.push(meld.kind === 'gang-concealed' ? `(${inner})` : `[${inner}]`);
  }
  const base = parts.join(' ');
  if (winningTile !== undefined) {
    const winStr = formatTileGroup([winningTile]);
    return base.length > 0 ? `${base} + ${winStr}` : `+ ${winStr}`;
  }
  return base;
}

/**
 * Parse and re-format `input` into canonical compact notation suitable for
 * shareable `/calculator?h=...` URLs. Returns `null` if `input` is invalid.
 */
export function normalizeHandNotation(input: string): string | null {
  const parsed = parseHandNotation(input);
  if (!parsed.ok) return null;
  return formatHandNotation(parsed.concealed, parsed.melds, parsed.winningTile);
}

function formatTileGroup(tiles: readonly Tile[]): string {
  const sorted = sortHand(tiles);
  const bySuit: Record<Suit, number[]> = { man: [], pin: [], sou: [] };
  const honorCounts = new Map<Honor, number>();

  for (const t of sorted) {
    if (t.kind === 'suit') {
      bySuit[t.suit].push(t.rank);
    } else {
      honorCounts.set(t.honor, (honorCounts.get(t.honor) ?? 0) + 1);
    }
  }

  let out = '';
  for (const suit of SUITS) {
    const ranks = bySuit[suit];
    if (ranks.length > 0) {
      out += `${ranks.join('')}${SUIT_SUFFIX[suit]}`;
    }
  }
  for (const h of HONORS) {
    const count = honorCounts.get(h) ?? 0;
    if (count > 0) out += h.repeat(count);
  }
  return out;
}

function classifyParsedMeld(
  tiles: readonly Tile[],
  isConcealedGang: boolean,
  position: number,
): { ok: true; meld: Meld } | { ok: false; error: HandNotationError } {
  const sorted = sortHand(tiles);
  if (isConcealedGang) {
    if (sorted.length !== 4 || !sorted.every((t) => sameFace(t, sorted[0]!))) {
      return fail(
        'INVALID_MELD',
        'Concealed gang "(...)" must contain exactly 4 tiles of the same face',
        position,
      );
    }
    return { ok: true, meld: { kind: 'gang-concealed', tiles: sorted } };
  }

  if (sorted.length === 4) {
    if (!sorted.every((t) => sameFace(t, sorted[0]!))) {
      return fail(
        'INVALID_MELD',
        '4-tile open meld "[...]" must be 4 identical tiles (gang)',
        position,
      );
    }
    return { ok: true, meld: { kind: 'gang-exposed', tiles: sorted, from: 2 } };
  }

  if (sorted.length === 3) {
    const [a, b, c] = [sorted[0]!, sorted[1]!, sorted[2]!];
    if (sameFace(a, b) && sameFace(b, c)) {
      return { ok: true, meld: { kind: 'peng', tiles: sorted, from: 2 } };
    }
    if (
      a.kind === 'suit' &&
      b.kind === 'suit' &&
      c.kind === 'suit' &&
      a.suit === b.suit &&
      b.suit === c.suit &&
      b.rank === a.rank + 1 &&
      c.rank === b.rank + 1
    ) {
      return { ok: true, meld: { kind: 'chi', tiles: sorted, from: 3 } };
    }
    return fail(
      'INVALID_MELD',
      '3-tile open meld "[...]" must be a valid sequence (chi) or triplet (peng)',
      position,
    );
  }

  return fail(
    'INVALID_MELD',
    `Open meld "[...]" must contain 3 or 4 tiles (got ${sorted.length})`,
    position,
  );
}

function fail(
  code: HandNotationErrorCode,
  message: string,
  position: number,
): { ok: false; error: HandNotationError } {
  return { ok: false, error: { code, message, position } };
}
