import {
  analyzeHandTrajectory,
  type Claim,
  type ClaimComparisonReport,
  DEFAULT_RULES,
  emptyState,
  type GameState,
  generateTacticalPuzzle,
  parseHandNotation,
  type ReplayFrameLike,
} from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { getMessages } from '../../i18n';
import { MATCH_MESSAGES } from '../../i18n/match';
import {
  buildPuzzleClaimComparison,
  findGuessableClaimMove,
  findReplayClaimComparison,
  formatClaimActionLabel,
  formatClaimSnapshotShanten,
  gradeReplayClaimGuess,
  localizeClaimComparison,
} from './claimCompareHelpers';

describe('ui/replay/claimCompareHelpers', () => {
  it('builds a ClaimComparisonReport for suboptimal puzzle picks and returns null for optimal picks', () => {
    const puzzle = generateTacticalPuzzle('2026-12-23', { kind: 'claim-or-pass' });
    expect(buildPuzzleClaimComparison(puzzle, puzzle.optimalClaim.kind)).toBeNull();

    const wrongKind = puzzle.legalClaims.find((k) => k !== puzzle.optimalClaim.kind);
    expect(wrongKind).toBeDefined();
    if (!wrongKind) return;

    const report = buildPuzzleClaimComparison(puzzle, wrongKind);
    expect(report).not.toBeNull();
    expect(report!.isSameAction).toBe(false);
    expect(report!.chosen.action.kind).toBe(wrongKind);
    expect(report!.optimal.action.kind).toBe(puzzle.optimalClaim.kind);
    expect(report!.reasons.length).toBeGreaterThan(0);
  });

  it('formats localized claim action labels and shanten summaries across all 3 locales', () => {
    const actions: Claim[] = [{ kind: 'hu' }, { kind: 'gang' }, { kind: 'peng' }, { kind: 'pass' }];
    for (const locale of ['en', 'zh-HK', 'zh-Hans'] as const) {
      for (const action of actions) {
        expect(formatClaimActionLabel(action, locale).trim().length).toBeGreaterThan(0);
      }
    }

    const en = getMessages('en');
    expect(
      formatClaimSnapshotShanten(
        {
          action: { kind: 'hu' },
          shanten: -1,
          ukeire: 0,
          bestDiscard: null,
          tenpaiGrade: null,
          isConcealed: true,
          fitsFaanStrategy: true,
        },
        en,
        MATCH_MESSAGES.en,
      ),
    ).toBe('Win');
    expect(
      formatClaimSnapshotShanten(
        {
          action: { kind: 'peng' },
          shanten: 0,
          ukeire: 4,
          bestDiscard: null,
          tenpaiGrade: null,
          isConcealed: false,
          fitsFaanStrategy: true,
        },
        en,
        MATCH_MESSAGES.en,
      ),
    ).toBe(en.calcTenpaiLabel);
    expect(
      formatClaimSnapshotShanten(
        {
          action: { kind: 'pass' },
          shanten: 2,
          ukeire: 10,
          bestDiscard: null,
          tenpaiGrade: null,
          isConcealed: true,
          fitsFaanStrategy: true,
        },
        en,
        MATCH_MESSAGES.en,
      ),
    ).toBe('Shanten: 2');
  });

  it('finds suboptimal claim decisions in replay frames and grades Guess-my-move claim picks', () => {
    // Seat 0 holds a tenpai hand waiting on 1m/4m; seat 3 discards 4m -> passing misses Hu!
    const parsed = parseHandNotation('123m 456p 789s 23m CC');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const discarded4m = {
      kind: 'suit' as const,
      suit: 'man' as const,
      rank: 4 as const,
      copy: 0 as const,
    };
    const filler = {
      kind: 'suit' as const,
      suit: 'sou' as const,
      rank: 1 as const,
      copy: 3 as const,
    };
    const base = emptyState({ ...DEFAULT_RULES, faanMin: 0 });
    const preState: GameState = {
      ...base,
      phase: 'awaitingClaims',
      dealer: 0,
      turn: 3,
      hands: {
        ...base.hands,
        0: parsed.concealed,
      },
      discards: {
        ...base.discards,
        3: [discarded4m],
      },
      discardOrder: [{ tile: discarded4m, from: 3 }],
      lastDiscard: { tile: discarded4m, from: 3 },
      pendingClaims: {
        discard: { tile: discarded4m, from: 3 },
        submitted: {},
        deadlineMs: 0,
      },
      wall: [filler, filler],
      deadWall: [filler],
    };
    const postState: GameState = {
      ...preState,
      phase: 'turn',
      turn: 0,
      lastDiscard: undefined,
      pendingClaims: undefined,
    };

    const frames: ReplayFrameLike[] = [
      { seq: 0, state: preState, events: [] },
      {
        seq: 1,
        state: postState,
        events: [{ t: 'claimsResolved', result: { kind: 'pass' } }],
      },
    ];
    const trajectory = analyzeHandTrajectory(frames, 0, { includeClaims: true });
    expect(trajectory.claimDecisions).toHaveLength(1);

    const visibleSeqs = [0, 1];
    const found = findReplayClaimComparison(frames, visibleSeqs, 1, 0, trajectory.claimDecisions);
    expect(found).not.toBeNull();
    expect(found!.report.optimal.action.kind).toBe('hu');
    expect(found!.report.chosen.action.kind).toBe('pass');

    const guessable = findGuessableClaimMove(frames, visibleSeqs, 0, 0, trajectory.claimDecisions);
    expect(guessable).not.toBeNull();
    expect(guessable!.legalClaims).toContain('hu');
    expect(guessable!.legalClaims).toContain('pass');

    const wrongGuess = gradeReplayClaimGuess(guessable!, 'pass');
    expect(wrongGuess).not.toBeNull();
    expect(wrongGuess!.comparison).not.toBeNull();
    expect(wrongGuess!.comparison!.optimal.action.kind).toBe('hu');

    const rightGuess = gradeReplayClaimGuess(guessable!, 'hu');
    expect(rightGuess).not.toBeNull();
    expect(rightGuess!.analysis.grade).toBe('optimal');
    expect(rightGuess!.comparison).toBeNull();
  });

  it('honors Cantonese vs Mandarin terminology in formatClaimActionLabel across all 3 locales', () => {
    const chi: Claim = {
      kind: 'chi',
      with: [
        { kind: 'suit', suit: 'man', rank: 2, copy: 0 },
        { kind: 'suit', suit: 'man', rank: 3, copy: 0 },
      ],
    };
    expect(formatClaimActionLabel(chi, 'en', 'mandarin')).toBe('Chi (吃)');
    expect(formatClaimActionLabel(chi, 'en', 'cantonese')).toBe('Sheung (上)');
    expect(formatClaimActionLabel({ kind: 'peng' }, 'en', 'cantonese')).toBe('Pung (碰)');
    expect(formatClaimActionLabel({ kind: 'gang' }, 'en', 'cantonese')).toBe('Kong (槓)');
    expect(formatClaimActionLabel({ kind: 'hu' }, 'en', 'cantonese')).toBe('Sik Wu (食糊)');
    expect(formatClaimActionLabel({ kind: 'pass' }, 'en', 'cantonese')).toBe('Pass (過)');

    expect(formatClaimActionLabel(chi, 'zh-HK', 'mandarin')).toBe('吃');
    expect(formatClaimActionLabel(chi, 'zh-HK', 'cantonese')).toBe('上');
    expect(formatClaimActionLabel({ kind: 'hu' }, 'zh-HK', 'mandarin')).toBe('食糊');
    expect(formatClaimActionLabel({ kind: 'hu' }, 'zh-HK', 'cantonese')).toBe('食糊');

    expect(formatClaimActionLabel(chi, 'zh-Hans', 'mandarin')).toBe('吃');
    expect(formatClaimActionLabel(chi, 'zh-Hans', 'cantonese')).toBe('上');
    expect(formatClaimActionLabel({ kind: 'hu' }, 'zh-Hans', 'mandarin')).toBe('和牌');
    expect(formatClaimActionLabel({ kind: 'hu' }, 'zh-Hans', 'cantonese')).toBe('食糊');
  });

  it('localizes ClaimComparisonReport reasons across en, zh-HK, and zh-Hans without raw English leaks', () => {
    const discarded = {
      kind: 'suit' as const,
      suit: 'man' as const,
      rank: 4 as const,
      copy: 0 as const,
    };
    const chiAction: Claim = {
      kind: 'chi',
      with: [
        { kind: 'suit', suit: 'man', rank: 2, copy: 0 },
        { kind: 'suit', suit: 'man', rank: 3, copy: 0 },
      ],
    };

    // 1. Missed winning claim (Hu vs Pass)
    const huReport: ClaimComparisonReport = {
      seat: 0,
      discardedTile: discarded,
      isSameAction: false,
      shantenDelta: -1,
      ukeireDelta: -4,
      optimal: {
        action: { kind: 'hu' },
        shanten: -1,
        ukeire: 0,
        bestDiscard: null,
        tenpaiGrade: null,
        isConcealed: true,
        fitsFaanStrategy: true,
      },
      chosen: {
        action: { kind: 'pass' },
        shanten: 0,
        ukeire: 4,
        bestDiscard: null,
        tenpaiGrade: null,
        isConcealed: true,
        fitsFaanStrategy: true,
      },
      reasons: ['Takes an immediate winning hand (Hu) instead of passing up the win.'],
    };

    const huEnCantonese = localizeClaimComparison(huReport, 'en', 'cantonese');
    expect(huEnCantonese.reasons[0]).toContain('(Sik Wu)');
    expect(huEnCantonese.reasons[0]).not.toContain('(Hu)');

    for (const locale of ['zh-HK', 'zh-Hans'] as const) {
      const localized = localizeClaimComparison(huReport, locale, 'cantonese');
      expect(localized.reasons.length).toBeGreaterThan(0);
      for (const reason of localized.reasons) {
        expect(reason).not.toMatch(/[A-Za-z]{2,}/);
      }
      // Idempotent if localized twice
      expect(localizeClaimComparison(localized, locale, 'cantonese').reasons).toEqual(
        localized.reasons,
      );
    }

    // 2. Concealed hand + below-faan-min dead tenpai trap + fallback Cantonese chi
    const concealedTrapReport: ClaimComparisonReport = {
      seat: 0,
      discardedTile: discarded,
      isSameAction: false,
      shantenDelta: 1,
      ukeireDelta: 8,
      optimal: {
        action: { kind: 'pass' },
        shanten: 1,
        ukeire: 12,
        bestDiscard: null,
        tenpaiGrade: null,
        isConcealed: true,
        fitsFaanStrategy: true,
      },
      chosen: {
        action: chiAction,
        shanten: 0,
        ukeire: 4,
        bestDiscard: null,
        tenpaiGrade: {
          grade: 'dead',
          totalLiveCopies: 4,
          scorableLiveCopies: 0,
          maxFaan: 2,
          minScorableFaan: null,
          waitShape: null,
          reasons: ['below-faan-min'],
        },
        isConcealed: false,
        fitsFaanStrategy: false,
      },
      reasons: [
        'Avoids opening into an unscorable tenpai trap below the 3-faan minimum.',
        'Preserves concealed-hand bonus (門前清) and defensive flexibility instead of opening early.',
        'Keeps a viable path to the 3-faan minimum instead of opening into low faan.',
      ],
    };

    const hkTrap = localizeClaimComparison(concealedTrapReport, 'zh-HK', 'cantonese');
    expect(hkTrap.reasons).toHaveLength(3);
    expect(hkTrap.reasons[0]).toContain('3 番');
    expect(hkTrap.reasons[1]).toContain('門前清');
    expect(hkTrap.reasons[2]).toContain('3 番');
    for (const reason of hkTrap.reasons) {
      expect(reason).not.toMatch(/[A-Za-z]{2,}/);
    }
    // Idempotent with faanMin preserved
    expect(localizeClaimComparison(hkTrap, 'zh-HK', 'cantonese').reasons).toEqual(hkTrap.reasons);

    const hansTrap = localizeClaimComparison(concealedTrapReport, 'zh-Hans', 'mandarin');
    expect(hansTrap.reasons).toHaveLength(3);
    expect(hansTrap.reasons[0]).toContain('3 番');
    expect(hansTrap.reasons[1]).toContain('门前清');
    for (const reason of hansTrap.reasons) {
      expect(reason).not.toMatch(/[A-Za-z]{2,}/);
    }

    // 3. Fallback efficiency reason honors Cantonese terminology
    const fallbackReport: ClaimComparisonReport = {
      seat: 0,
      discardedTile: discarded,
      isSameAction: false,
      shantenDelta: 0,
      ukeireDelta: 0,
      optimal: {
        action: chiAction,
        shanten: 2,
        ukeire: 10,
        bestDiscard: null,
        tenpaiGrade: null,
        isConcealed: false,
        fitsFaanStrategy: true,
      },
      chosen: {
        action: { kind: 'pass' },
        shanten: 2,
        ukeire: 10,
        bestDiscard: null,
        tenpaiGrade: null,
        isConcealed: false,
        fitsFaanStrategy: true,
      },
      reasons: ['Prefer chi over pass for stronger overall hand efficiency.'],
    };

    expect(localizeClaimComparison(fallbackReport, 'en', 'cantonese').reasons[0]).toContain(
      'Prefer Sheung over Pass',
    );
    expect(localizeClaimComparison(fallbackReport, 'zh-HK', 'cantonese').reasons[0]).toContain(
      '「上」',
    );
    expect(localizeClaimComparison(fallbackReport, 'zh-HK', 'mandarin').reasons[0]).toContain(
      '「吃」',
    );
    expect(localizeClaimComparison(fallbackReport, 'zh-Hans', 'cantonese').reasons[0]).toContain(
      '“上”',
    );
  });
});
