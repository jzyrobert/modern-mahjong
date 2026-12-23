import { describe, expect, it } from 'vitest';
import { formatHandNotation, parseHandNotation, sameFace, tileId } from '../src/index.js';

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
  });
});
