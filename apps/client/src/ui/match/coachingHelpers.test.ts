import { emptyState, reduce } from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { buildPracticeHint, shouldShowPracticeHint } from './coachingHelpers';

describe('coachingHelpers', () => {
  const started = reduce(emptyState(), { t: 'startHand', seed: 19, dealer: 0 }).state;

  it('gates practice hints strictly to solo + opt-in + human active discard turn', () => {
    expect(
      shouldShowPracticeHint({
        enabled: true,
        isSolo: true,
        tutorialActive: false,
        state: started,
        seat: 0,
      }),
    ).toBe(true);

    // Off by default when opt-in toggle is false.
    expect(
      shouldShowPracticeHint({
        enabled: false,
        isSolo: true,
        tutorialActive: false,
        state: started,
        seat: 0,
      }),
    ).toBe(false);

    // Never shown in online/LAN multiplayer.
    expect(
      shouldShowPracticeHint({
        enabled: true,
        isSolo: false,
        tutorialActive: false,
        state: started,
        seat: 0,
      }),
    ).toBe(false);

    // Never shown during tutorials.
    expect(
      shouldShowPracticeHint({
        enabled: true,
        isSolo: true,
        tutorialActive: true,
        state: started,
        seat: 0,
      }),
    ).toBe(false);

    // Never shown on another seat's turn.
    expect(
      shouldShowPracticeHint({
        enabled: true,
        isSolo: true,
        tutorialActive: false,
        state: started,
        seat: 1,
      }),
    ).toBe(false);
  });

  it('produces a structured TurnCoachingHint with summary and recommended tile(s)', () => {
    const hint = buildPracticeHint(started, 0);
    expect(['tsumo', 'tenpai', 'discard']).toContain(hint.kind);
    expect(hint.recommendedTiles.length).toBeGreaterThan(0);
    expect(hint.summary.length).toBeGreaterThan(0);
  });
});
