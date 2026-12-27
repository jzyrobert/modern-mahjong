import { type YakuTarget, emptyState, parseHandNotation, reduce } from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { getMessages } from '../../i18n';
import {
  buildPracticeHint,
  formatCoachingTenpaiGrade,
  formatYakuTargets,
  shouldShowPracticeHint,
} from './coachingHelpers';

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

  it('formats top yaku targets across en, zh-HK, and zh-Hans locales', () => {
    const targets: YakuTarget[] = [
      {
        id: 'half-flush',
        nameZh: '混一色',
        nameEn: 'Half Flush',
        targetFaan: 3,
        tilesNeeded: 3,
        progressPct: 72,
        fitsOpenMelds: true,
      },
      {
        id: 'all-triplets',
        nameZh: '對對和',
        nameEn: 'All Triplets',
        targetFaan: 3,
        tilesNeeded: 4,
        progressPct: 58,
        fitsOpenMelds: true,
      },
      {
        id: 'yakuhai',
        nameZh: '番子',
        nameEn: 'Value Honor',
        targetFaan: 1,
        tilesNeeded: 1,
        progressPct: 67,
        fitsOpenMelds: true,
      },
    ];

    expect(formatYakuTargets(undefined, 'en')).toEqual([]);
    expect(formatYakuTargets(targets, 'en', 2)).toEqual([
      '混一色 Half Flush (3 faan · 72%)',
      '對對和 All Triplets (3 faan · 58%)',
    ]);
    expect(formatYakuTargets(targets, 'zh-HK', 2)).toEqual([
      '混一色（3 番 · 72%）',
      '對對糊（3 番 · 58%）',
    ]);
    expect(formatYakuTargets(targets, 'zh-Hans', 2)).toEqual([
      '混一色（3 番 · 72%）',
      '对对和（3 番 · 58%）',
    ]);
  });

  it('formats inline coaching tenpai grades when a live turn reaches tenpai', () => {
    expect(formatCoachingTenpaiGrade(undefined, getMessages('en'))).toBeNull();

    const parsed = parseHandNotation('123m 456p 789s 23m 9s CC');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const tenpaiTurn = {
      ...started,
      hands: {
        ...started.hands,
        0: parsed.concealed,
      },
      discards: { 0: [], 1: [], 2: [], 3: [] },
    };
    const hint = buildPracticeHint(tenpaiTurn, 0);
    expect(hint.kind).toBe('tenpai');
    expect(hint.tenpaiGrade).toBeDefined();
    expect(formatCoachingTenpaiGrade(hint.tenpaiGrade, getMessages('en'))).toBe('Strong · 7 live');
    expect(formatCoachingTenpaiGrade(hint.tenpaiGrade, getMessages('zh-HK'))).toBe(
      '強勢叫糊 · 7 隻有效牌',
    );
    expect(formatCoachingTenpaiGrade(hint.tenpaiGrade, getMessages('zh-Hans'))).toBe(
      '强势听牌 · 7 张有效牌',
    );
  });
});
