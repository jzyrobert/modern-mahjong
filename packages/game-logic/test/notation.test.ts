import { describe, expect, it } from 'vitest';
import {
  type Meld,
  SUITS,
  type Tile,
  buildWall,
  evaluateCustomHand,
  faceKey,
  formatHandNotation,
  mulberry32,
  normalizeHandNotation,
  parseHandNotation,
  sameFace,
  shuffle,
  tileId,
} from '../src/index.js';

describe('parseHandNotation & formatHandNotation', () => {
  it('parses standard compact suit groups and letter honors with unique copy indices', () => {
    const res = parseHandNotation('123m 456p 789s EE ZZZ');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.concealed).toHaveLength(14);
    expect(res.melds).toEqual([]);
    expect(new Set(res.allTiles.map(tileId)).size).toBe(14);
    expect(formatHandNotation(res.concealed)).toBe('123m456p789sEEZZZ');
  });

  it('supports case-insensitive suits, C/Z red dragon alias, and numeric 1-7z honor shorthand', () => {
    const letterRes = parseHandNotation('19M19P19SESWNCFB');
    const numericRes = parseHandNotation('19m19p19s1234567z');
    expect(letterRes.ok).toBe(true);
    expect(numericRes.ok).toBe(true);
    if (!letterRes.ok || !numericRes.ok) return;

    expect(letterRes.concealed).toHaveLength(13);
    expect(numericRes.concealed).toHaveLength(13);
    for (let i = 0; i < 13; i++) {
      expect(sameFace(letterRes.concealed[i]!, numericRes.concealed[i]!)).toBe(true);
    }
    expect(formatHandNotation(letterRes.concealed)).toBe('19m19p19sESWNZFB');
    expect(formatHandNotation(numericRes.concealed)).toBe('19m19p19sESWNZFB');
  });

  it('parses and losslessly round-trips bracketed open melds and parenthesized concealed gangs', () => {
    const input = '45s 88p [123m] [EEE] [FFFF] (9999s)';
    const res = parseHandNotation(input);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.concealed).toHaveLength(4);
    expect(res.melds).toHaveLength(4);
    expect(res.melds[0]?.kind).toBe('chi');
    expect(res.melds[1]?.kind).toBe('peng');
    expect(res.melds[2]?.kind).toBe('gang-exposed');
    expect(res.melds[3]?.kind).toBe('gang-concealed');
    expect(new Set(res.allTiles.map(tileId)).size).toBe(res.allTiles.length);

    const formatted = formatHandNotation(res.concealed, res.melds);
    expect(formatted).toBe('88p45s [123m] [EEE] [FFFF] (9999s)');

    const roundTrip = parseHandNotation(formatted);
    expect(roundTrip.ok).toBe(true);
    if (!roundTrip.ok) return;
    expect(formatHandNotation(roundTrip.concealed, roundTrip.melds)).toBe(formatted);
  });

  it('handles suit suffix "s" immediately followed by South wind "SS"', () => {
    const res = parseHandNotation('789sSS');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.concealed).toHaveLength(5);
    expect(formatHandNotation(res.concealed)).toBe('789sSS');
  });

  it('returns structured errors on empty input, >4 copies, invalid tokens, and malformed melds', () => {
    const empty = parseHandNotation('   ');
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.error.code).toBe('EMPTY_INPUT');

    const fiveCopies = parseHandNotation('11111m');
    expect(fiveCopies.ok).toBe(false);
    if (!fiveCopies.ok) expect(fiveCopies.error.code).toBe('TOO_MANY_COPIES');

    const crossMeldFive = parseHandNotation('1m (1111m)');
    expect(crossMeldFive.ok).toBe(false);
    if (!crossMeldFive.ok) expect(crossMeldFive.error.code).toBe('TOO_MANY_COPIES');

    const badHonorDigit = parseHandNotation('8z');
    expect(badHonorDigit.ok).toBe(false);
    if (!badHonorDigit.ok) expect(badHonorDigit.error.code).toBe('INVALID_HONOR_DIGIT');

    const dangling = parseHandNotation('123');
    expect(dangling.ok).toBe(false);
    if (!dangling.ok) expect(dangling.error.code).toBe('DANGLING_DIGITS');

    const badChar = parseHandNotation('123x');
    expect(badChar.ok).toBe(false);
    if (!badChar.ok) expect(badChar.error.code).toBe('UNEXPECTED_TOKEN');

    const badChi = parseHandNotation('[124m]');
    expect(badChi.ok).toBe(false);
    if (!badChi.ok) expect(badChi.error.code).toBe('INVALID_MELD');

    const badConcealedGang = parseHandNotation('(123m)');
    expect(badConcealedGang.ok).toBe(false);
    if (!badConcealedGang.ok) expect(badConcealedGang.error.code).toBe('INVALID_MELD');

    const unterminated = parseHandNotation('123m [456p');
    expect(unterminated.ok).toBe(false);
    if (!unterminated.ok) expect(unterminated.error.code).toBe('UNTERMINATED_GROUP');

    const nested = parseHandNotation('[[123m]]');
    expect(nested.ok).toBe(false);
    if (!nested.ok) expect(nested.error.code).toBe('NESTED_GROUP');

    const badWinEmpty = parseHandNotation('123m + ');
    expect(badWinEmpty.ok).toBe(false);
    if (!badWinEmpty.ok) expect(badWinEmpty.error.code).toBe('INVALID_WINNING_TILE');

    const badWinMulti = parseHandNotation('123m + 45p');
    expect(badWinMulti.ok).toBe(false);
    if (!badWinMulti.ok) expect(badWinMulti.error.code).toBe('INVALID_WINNING_TILE');

    const doublePlus = parseHandNotation('123m + 4p + 5p');
    expect(doublePlus.ok).toBe(false);
    if (!doublePlus.ok) expect(doublePlus.error.code).toBe('UNEXPECTED_TOKEN');
  });

  it('supports + winning-tile marker and normalizeHandNotation for shareable calculator URLs', () => {
    const parsed = parseHandNotation('45s 123m 88p 789s 456p + 3s');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.concealed).toHaveLength(13);
    expect(parsed.winningTile).toBeDefined();
    expect(sameFace(parsed.winningTile!, { kind: 'suit', suit: 'sou', rank: 3, copy: 0 })).toBe(
      true,
    );
    expect(parsed.allTiles).toHaveLength(14);
    expect(new Set(parsed.allTiles.map(tileId)).size).toBe(14);

    // Feeds directly into evaluateCustomHand for immediate scoring!
    const ev = evaluateCustomHand({
      concealed: parsed.concealed,
      melds: parsed.melds,
      ...(parsed.winningTile ? { winningTile: parsed.winningTile } : {}),
    });
    expect(ev.mode).toBe('win');

    // normalizeHandNotation produces canonical compact URL-safe strings and null on invalid input.
    expect(normalizeHandNotation('  45s  123M 88p 789s 456p + 3S ')).toBe('123m45688p45789s + 3s');
    expect(normalizeHandNotation('123m [EEE] + 5z')).toBe('123m [EEE] + Z');
    expect(normalizeHandNotation('11111m')).toBeNull();
    expect(normalizeHandNotation('')).toBeNull();

    // Enforces 4-copy limit across hand + winningTile!
    const fiveWithWin = parseHandNotation('1111m + 1m');
    expect(fiveWithWin.ok).toBe(false);
    if (!fiveWithWin.ok) expect(fiveWithWin.error.code).toBe('TOO_MANY_COPIES');
  });

  it('round-trips 100 randomized hands (with open melds, concealed gangs, and optional + winningTile)', () => {
    for (let seed = 1; seed <= 100; seed++) {
      const rand = mulberry32(seed * 7919);
      const wall = shuffle(buildWall(), seed * 7919);
      const melds: Meld[] = [];
      const takeByPredicate = (pred: (t: Tile) => boolean, count: number): Tile[] | null => {
        const indices: number[] = [];
        for (let i = 0; i < wall.length && indices.length < count; i++) {
          if (pred(wall[i]!)) indices.push(i);
        }
        if (indices.length < count) return null;
        const taken: Tile[] = [];
        for (let i = indices.length - 1; i >= 0; i--) {
          taken.push(wall.splice(indices[i]!, 1)[0]!);
        }
        return taken;
      };

      const numMelds = Math.floor(rand() * 3); // 0..2 melds
      for (let m = 0; m < numMelds; m++) {
        const kindRoll = rand();
        if (kindRoll < 0.34) {
          const suit = SUITS[Math.floor(rand() * 3)]!;
          const start = 1 + Math.floor(rand() * 7);
          const a = takeByPredicate(
            (t) => t.kind === 'suit' && t.suit === suit && t.rank === start,
            1,
          );
          const b = takeByPredicate(
            (t) => t.kind === 'suit' && t.suit === suit && t.rank === start + 1,
            1,
          );
          const c = takeByPredicate(
            (t) => t.kind === 'suit' && t.suit === suit && t.rank === start + 2,
            1,
          );
          if (a && b && c) melds.push({ kind: 'chi', tiles: [a[0]!, b[0]!, c[0]!], from: 3 });
        } else if (kindRoll < 0.72) {
          const sample = wall[0]!;
          const trip = takeByPredicate((t) => sameFace(t, sample), 3);
          if (trip) melds.push({ kind: 'peng', tiles: trip, from: 2 });
        } else {
          const sample = wall[0]!;
          const quad = takeByPredicate((t) => sameFace(t, sample), 4);
          if (quad) {
            melds.push(
              rand() < 0.5
                ? { kind: 'gang-concealed', tiles: quad }
                : { kind: 'gang-exposed', tiles: quad, from: 2 },
            );
          }
        }
      }

      const concealedCount = 13 - melds.length * 3;
      const concealed = wall.splice(0, concealedCount);
      const winningTile = rand() < 0.5 ? wall.splice(0, 1)[0]! : undefined;

      const formatted = formatHandNotation(concealed, melds, winningTile);
      const parsed = parseHandNotation(formatted);
      expect(parsed.ok, `seed ${seed}: ${formatted}`).toBe(true);
      if (!parsed.ok) continue;

      expect(new Set(parsed.allTiles.map(tileId)).size).toBe(parsed.allTiles.length);
      expect(parsed.concealed.map(faceKey).sort((a, b) => a - b)).toEqual(
        concealed.map(faceKey).sort((a, b) => a - b),
      );
      expect(parsed.melds.map((m) => m.kind)).toEqual(melds.map((m) => m.kind));
      if (winningTile) {
        expect(parsed.winningTile).toBeDefined();
        expect(sameFace(parsed.winningTile!, winningTile)).toBe(true);
      } else {
        expect(parsed.winningTile).toBeUndefined();
      }

      // Canonical idempotence: normalize(formatted) === formatted.
      expect(normalizeHandNotation(formatted)).toBe(formatted);
    }
  });
});
