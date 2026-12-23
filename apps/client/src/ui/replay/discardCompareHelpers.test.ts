import { type DiscardComparisonReason, type Meld, parseHandNotation } from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { buildPuzzleDiscardComparison, formatComparisonReason } from './discardCompareHelpers';

describe('discardCompareHelpers', () => {
  it('localizes all 8 DiscardComparisonReason values across en, zh-HK, and zh-Hans', () => {
    const reasons: DiscardComparisonReason[] = [
      'identical-face',
      'avoids-dead-wait',
      'better-shanten',
      'meets-faan-min',
      'more-live-waits',
      'better-wait-shape',
      'safer-discard',
      'keeps-yakuhai-pair',
    ];
    for (const locale of ['en', 'zh-HK', 'zh-Hans'] as const) {
      for (const reason of reasons) {
        expect(formatComparisonReason(reason, locale).trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('compares optimal vs suboptimal discards on a 14-tile puzzle hand', () => {
    const parsed = parseHandNotation('123m 456p 789s 23m 9s CC');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const optimalTile = parsed.concealed.find(
      (t) => t.kind === 'suit' && t.suit === 'sou' && t.rank === 9,
    )!;
    const suboptimalTile = parsed.concealed.find(
      (t) => t.kind === 'suit' && t.suit === 'man' && t.rank === 2,
    )!;

    const cmp = buildPuzzleDiscardComparison({
      hand: parsed.concealed,
      optimalTile,
      chosenTile: suboptimalTile,
    });
    expect(cmp).not.toBeNull();
    expect(cmp?.preferred).toBe('a');
    expect(cmp?.a.shanten).toBeLessThanOrEqual(cmp!.b.shanten);
    expect(cmp?.reasons.length).toBeGreaterThan(0);
    expect(typeof cmp?.a.nextDrawImprovePct).toBe('number');
    expect(typeof cmp?.b.nextDrawImprovePct).toBe('number');
    expect(cmp!.a.nextDrawImprovePct!).toBeGreaterThan(0);

    // Same-face comparison returns null so identical picks don't show a spurious card.
    expect(
      buildPuzzleDiscardComparison({
        hand: parsed.concealed,
        optimalTile,
        chosenTile: optimalTile,
      }),
    ).toBeNull();
  });

  it('captures opponent exposed-flush danger on defense-folding drills', () => {
    const parsed = parseHandNotation('123p 456s 789s 5m 1p EE 9p');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const man = (rank: 1 | 2 | 3 | 7 | 8 | 9, copy: 0 | 1 | 2 = 0) => ({
      kind: 'suit' as const,
      suit: 'man' as const,
      rank,
      copy,
    });
    const oppMelds: Meld[] = [
      { kind: 'chi', tiles: [man(1), man(2), man(3)], from: 0 },
      { kind: 'chi', tiles: [man(7), man(8), man(9)], from: 0 },
      { kind: 'peng', tiles: [man(9, 0), man(9, 1), man(9, 2)], from: 2 },
    ];
    const safeGenbutsu = parsed.concealed.find(
      (t) => t.kind === 'suit' && t.suit === 'pin' && t.rank === 1,
    )!;
    const dangerousMan = parsed.concealed.find(
      (t) => t.kind === 'suit' && t.suit === 'man' && t.rank === 5,
    )!;

    const cmp = buildPuzzleDiscardComparison({
      hand: parsed.concealed,
      optimalTile: safeGenbutsu,
      chosenTile: dangerousMan,
      opponentMelds: oppMelds,
      opponentDiscards: [safeGenbutsu],
    });
    expect(cmp).not.toBeNull();
    expect(cmp?.a.danger.score).toBeLessThan(cmp!.b.danger.score);
  });
});
