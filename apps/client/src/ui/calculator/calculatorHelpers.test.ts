import { type Tile, formatHandNotation, parseHandNotation } from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import {
  CALCULATOR_PALETTE_GROUPS,
  CALCULATOR_PRESETS,
  DEFAULT_CALCULATOR_CONTEXT,
  appendTileToHand,
  canAddTileFace,
  countTileFaceCopies,
  effectiveHandTileCount,
  evaluateCalculatorNotation,
  formatCalculatorWind,
  removeConcealedTileAt,
} from './calculatorHelpers';

describe('calculatorHelpers', () => {
  it('exposes all 34 unique tile faces across the 4 palette groups', () => {
    const total = CALCULATOR_PALETTE_GROUPS.reduce((sum, g) => sum + g.tiles.length, 0);
    expect(total).toBe(34);
  });

  it('evaluates all four built-in HK Mahjong presets as winning hands with expected yaku', () => {
    const expectedYaku: Record<string, string> = {
      'full-flush': '清一色',
      'small-three-dragons': '小三元',
      'big-three-dragons': '大三元',
      'thirteen-orphans': '十三幺',
    };

    for (const preset of CALCULATOR_PRESETS) {
      const ev = evaluateCalculatorNotation(preset.notation, DEFAULT_CALCULATOR_CONTEXT);
      expect(ev.kind, preset.id).toBe('ok');
      if (ev.kind === 'ok') {
        expect(ev.result.mode, preset.id).toBe('win');
        if (ev.result.mode === 'win') {
          expect(ev.result.faan).toBeGreaterThanOrEqual(5);
          const names = ev.result.entries.map((e) => e.name);
          expect(names, preset.id).toContain(expectedYaku[preset.id]);
        }
      }
    }
  });

  it('evaluates 13-tile tenpai hands in waiting mode with waits, shape, and yaku targets', () => {
    const ev = evaluateCalculatorNotation('123m 456p 789s 23m CC', DEFAULT_CALCULATOR_CONTEXT);
    expect(ev.kind).toBe('ok');
    if (ev.kind === 'ok') {
      expect(ev.result.mode).toBe('waiting');
      if (ev.result.mode === 'waiting') {
        expect(ev.result.shanten).toBe(0);
        expect(ev.result.waitShape?.kind).toBe('ryanmen');
        expect(ev.result.waitBreakdown.length).toBe(2);
      }
    }
  });

  it('evaluates 14-tile non-winning hands in discard mode with ranked ukeire recommendations', () => {
    const ev = evaluateCalculatorNotation('123m 456p 789s 23m 9s CC', DEFAULT_CALCULATOR_CONTEXT);
    expect(ev.kind).toBe('ok');
    if (ev.kind === 'ok') {
      expect(ev.result.mode).toBe('discard');
      if (ev.result.mode === 'discard') {
        expect(ev.result.shanten).toBe(0);
        expect(ev.result.ranked.length).toBeGreaterThan(0);
        expect(ev.result.ranked[0]?.shanten).toBe(0);
        expect(ev.result.ranked[0]?.ukeire).toBeGreaterThan(0);
      }
    }
  });

  it('applies hk-exponential payout and extendedYaku toggles cleanly', () => {
    const linear = evaluateCalculatorNotation('123m 456m 789m 222m 55m', {
      ...DEFAULT_CALCULATOR_CONTEXT,
      hkExponential: false,
      extendedYaku: false,
    });
    const exp = evaluateCalculatorNotation('123m 456m 789m 222m 55m', {
      ...DEFAULT_CALCULATOR_CONTEXT,
      hkExponential: true,
      extendedYaku: true,
    });
    expect(linear.kind).toBe('ok');
    expect(exp.kind).toBe('ok');
    if (
      linear.kind === 'ok' &&
      linear.result.mode === 'win' &&
      exp.kind === 'ok' &&
      exp.result.mode === 'win'
    ) {
      expect(exp.result.faan).toBeGreaterThan(linear.result.faan);
      expect(exp.result.winnerPoints).toBeGreaterThan(linear.result.winnerPoints);
    }
  });

  it('enforces the 4-copy per-face limit and 14-tile cap when appending tiles', () => {
    const oneMan: Tile = { kind: 'suit', suit: 'man', rank: 1, copy: 0 };
    let hand: Tile[] = [];
    for (let i = 0; i < 4; i++) {
      expect(canAddTileFace(hand, [], oneMan)).toBe(true);
      const next = appendTileToHand(hand, [], oneMan);
      expect(next).not.toBeNull();
      hand = next!;
    }
    expect(canAddTileFace(hand, [], oneMan)).toBe(false);
    expect(appendTileToHand(hand, [], oneMan)).toBeNull();
    expect(countTileFaceCopies(hand, []).size).toBe(1);

    // Removing a tile re-enables adding and preserves round-trip notation.
    const trimmed = removeConcealedTileAt(hand, 1);
    expect(trimmed).toHaveLength(3);
    expect(canAddTileFace(trimmed, [], oneMan)).toBe(true);
    expect(formatHandNotation(trimmed)).toBe('111m');

    // Exposed melds count as 3 effective tiles toward the 14-tile limit.
    const parsedWithMeld = parseHandNotation('123m 456p 789s EE [CCC]');
    expect(parsedWithMeld.ok).toBe(true);
    if (parsedWithMeld.ok) {
      expect(effectiveHandTileCount(parsedWithMeld.concealed, parsedWithMeld.melds)).toBe(14);
      expect(canAddTileFace(parsedWithMeld.concealed, parsedWithMeld.melds, oneMan)).toBe(false);
    }
  });

  it('handles blank input and malformed notation gracefully', () => {
    expect(evaluateCalculatorNotation('   ', DEFAULT_CALCULATOR_CONTEXT)).toEqual({
      kind: 'empty',
    });
    const bad = evaluateCalculatorNotation('11111m', DEFAULT_CALCULATOR_CONTEXT);
    expect(bad.kind).toBe('error');
  });

  it('formats wind labels across all 3 locales', () => {
    expect(formatCalculatorWind('E', 'en')).toContain('East');
    expect(formatCalculatorWind('E', 'zh-HK')).toBe('東');
    expect(formatCalculatorWind('E', 'zh-Hans')).toBe('东');
  });
});
