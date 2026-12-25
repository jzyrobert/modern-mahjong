import {
  type Claim,
  DEFAULT_RULES,
  type GameState,
  type ReplayFrameLike,
  analyzeHandTrajectory,
  emptyState,
  generateTacticalPuzzle,
  parseHandNotation,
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
});
