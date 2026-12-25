import {
  type Claim,
  type ClaimAnalysis,
  type ClaimComparisonReport,
  type ClaimOrPassPuzzle,
  type ClaimOutcomeSnapshot,
  type GameState,
  type ReplayFrameLike,
  type Seat,
  type Tile,
  type TrajectoryClaimDecision,
  analyzeClaimDecision,
  canScoredHu,
  chiOptions,
  compareClaimDecision,
  emptyState,
  legalClaimsFor,
  sameFace,
} from '@mahjong/game-logic';
import type { Locale, MessageCatalog } from '../../i18n';
import type { MatchMessages } from '../../i18n/match';

export interface ReplayClaimComparisonMatch {
  seq: number;
  report: ClaimComparisonReport;
}

export interface GuessableClaimMove {
  preState: GameState;
  seat: Seat;
  discardedTile: Tile;
  legalClaims: Claim['kind'][];
  actualAnalysis: ClaimAnalysis;
}

const CLAIM_ACTION_LABELS: Record<Locale, Record<Claim['kind'], string>> = {
  en: {
    hu: 'Win (糊)',
    gang: 'Gang (槓)',
    peng: 'Peng (碰)',
    chi: 'Chi (吃)',
    pass: 'Pass (過)',
  },
  'zh-HK': {
    hu: '食糊',
    gang: '槓',
    peng: '碰',
    chi: '吃',
    pass: '過',
  },
  'zh-Hans': {
    hu: '和牌',
    gang: '杠',
    peng: '碰',
    chi: '吃',
    pass: '过',
  },
};

/** Localized label for a claim action (`pass` / `chi` / `peng` / `gang` / `hu`). */
export function formatClaimActionLabel(claim: Claim, locale: Locale): string {
  return CLAIM_ACTION_LABELS[locale][claim.kind];
}

/** Format shanten status for a `ClaimOutcomeSnapshot`. */
export function formatClaimSnapshotShanten(
  snapshot: ClaimOutcomeSnapshot,
  t: Pick<MessageCatalog, 'compareWinBadge' | 'calcTenpaiLabel' | 'compareShantenCol'>,
  m: Pick<MatchMessages, 'labelled'>,
): string {
  if (snapshot.shanten < 0) return t.compareWinBadge;
  if (snapshot.shanten === 0) return t.calcTenpaiLabel;
  return m.labelled(t.compareShantenCol, snapshot.shanten);
}

/**
 * Resolve a concrete `Claim` object for a chosen claim kind on a given state,
 * hand, and discarded tile (selecting the highest-ranked `chi` option when
 * multiple chi sequences exist).
 */
export function resolveClaimForKind(
  kind: Claim['kind'],
  hand: readonly Tile[],
  discardedTile: Tile,
  options?: readonly { claim: Claim }[],
): Claim | null {
  const fromOptions = options?.find((o) => o.claim.kind === kind)?.claim;
  if (fromOptions) return fromOptions;
  if (kind === 'pass') return { kind: 'pass' };
  if (kind === 'hu') return { kind: 'hu' };
  if (kind === 'peng') return { kind: 'peng' };
  if (kind === 'gang') return { kind: 'gang' };
  const chis = chiOptions(hand, discardedTile);
  const firstChi = chis[0];
  return firstChi ? { kind: 'chi', with: firstChi } : null;
}

/**
 * Build a side-by-side `ClaimComparisonReport` for a graded `'claim-or-pass'`
 * puzzle when the player's picked action differs from `puzzle.optimalClaim`.
 */
export function buildPuzzleClaimComparison(
  puzzle: ClaimOrPassPuzzle,
  pickedKind: Claim['kind'],
): ClaimComparisonReport | null {
  if (pickedKind === puzzle.optimalClaim.kind) return null;
  const chosenClaim = resolveClaimForKind(
    pickedKind,
    puzzle.hand,
    puzzle.discardedTile,
    puzzle.analysis.options,
  );
  if (!chosenClaim) return null;

  const filler: Tile = { kind: 'suit', suit: 'sou', rank: 9, copy: 3 };
  const base = emptyState(puzzle.rules);
  const state: GameState = {
    ...base,
    phase: 'awaitingClaims',
    dealer: 0,
    prevailingWind: 'E',
    turn: puzzle.discardFrom,
    hasDrawn: false,
    drewThisTurn: false,
    hands: {
      ...base.hands,
      0: [...puzzle.hand],
    },
    melds: { ...base.melds, 0: puzzle.melds ?? [] },
    discards: {
      ...base.discards,
      [puzzle.discardFrom]: [puzzle.discardedTile],
    },
    discardOrder: [{ tile: puzzle.discardedTile, from: puzzle.discardFrom }],
    lastDiscard: { tile: puzzle.discardedTile, from: puzzle.discardFrom },
    wall: Array.from({ length: 20 }, () => filler),
    deadWall: Array.from({ length: 8 }, () => filler),
  };

  try {
    return compareClaimDecision(state, 0, puzzle.discardedTile, chosenClaim, puzzle.optimalClaim);
  } catch {
    return null;
  }
}

/**
 * Find a suboptimal claim decision (`inaccuracy` / `mistake`) matching the
 * current replay cursor and build its side-by-side `ClaimComparisonReport`.
 */
export function findReplayClaimComparison(
  rawFrames: readonly ReplayFrameLike[],
  visibleSeqs: readonly number[],
  cursor: number,
  seat: Seat,
  claimDecisions: readonly TrajectoryClaimDecision[],
): ReplayClaimComparisonMatch | null {
  if (claimDecisions.length === 0) return null;
  const rawIdx = visibleSeqs[cursor];
  if (rawIdx === undefined) return null;

  const curRaw = rawFrames[rawIdx];
  const nextRaw = rawFrames[rawIdx + 1];
  const candidateSeqs = new Set<number>();
  if (curRaw) candidateSeqs.add(curRaw.seq);
  if (nextRaw) candidateSeqs.add(nextRaw.seq);

  const matched = claimDecisions.find(
    (cd) =>
      candidateSeqs.has(cd.seq) &&
      (cd.analysis.grade === 'inaccuracy' || cd.analysis.grade === 'mistake'),
  );
  if (!matched) return null;

  const decisionFrameIdx = rawFrames.findIndex((f) => f.seq === matched.seq);
  if (decisionFrameIdx <= 0) return null;
  const preState = rawFrames[decisionFrameIdx - 1]?.state;
  if (!preState || preState.phase !== 'awaitingClaims' || !preState.lastDiscard) return null;

  try {
    const report = compareClaimDecision(
      preState,
      seat,
      matched.analysis.discardedTile,
      matched.analysis.actualClaim,
      matched.analysis.bestClaim,
    );
    return report.isSameAction ? null : { seq: matched.seq, report };
  } catch {
    return null;
  }
}

/**
 * Detect whether the current replay cursor sits on (or just resolved) a
 * non-trivial claim window for `seat` so Guess-my-move can also quiz claims.
 */
export function findGuessableClaimMove(
  rawFrames: readonly ReplayFrameLike[],
  visibleSeqs: readonly number[],
  cursor: number,
  seat: Seat,
  claimDecisions: readonly TrajectoryClaimDecision[],
): GuessableClaimMove | null {
  const rawIdx = visibleSeqs[cursor];
  if (rawIdx === undefined) return null;

  const curRaw = rawFrames[rawIdx];
  const nextRaw = rawFrames[rawIdx + 1];
  const candidateSeqs = new Set<number>();
  if (curRaw) candidateSeqs.add(curRaw.seq);
  if (nextRaw) candidateSeqs.add(nextRaw.seq);

  const matched = claimDecisions.find((cd) => candidateSeqs.has(cd.seq));
  if (!matched) return null;

  const decisionFrameIdx = rawFrames.findIndex((f) => f.seq === matched.seq);
  if (decisionFrameIdx <= 0) return null;
  const preState = rawFrames[decisionFrameIdx - 1]?.state;
  if (
    !preState ||
    preState.phase !== 'awaitingClaims' ||
    !preState.lastDiscard ||
    preState.lastDiscard.from === seat ||
    !sameFace(preState.lastDiscard.tile, matched.analysis.discardedTile)
  ) {
    return null;
  }

  const legal = legalClaimsFor(preState, seat);
  const canWin = canScoredHu(preState, seat, preState.lastDiscard.tile);
  const legalClaims: Claim['kind'][] = canWin ? ['hu', ...legal] : [...legal];
  if (legalClaims.length < 2) return null;

  return {
    preState,
    seat,
    discardedTile: preState.lastDiscard.tile,
    legalClaims,
    actualAnalysis: matched.analysis,
  };
}

/**
 * Grade a guessed claim kind inside replay Guess-my-move and optionally produce
 * a `ClaimComparisonReport` when the guess is suboptimal.
 */
export function gradeReplayClaimGuess(
  move: GuessableClaimMove,
  guessedKind: Claim['kind'],
): { analysis: ClaimAnalysis; comparison: ClaimComparisonReport | null } | null {
  const guessedClaim = resolveClaimForKind(
    guessedKind,
    move.preState.hands[move.seat],
    move.discardedTile,
    move.actualAnalysis.options,
  );
  if (!guessedClaim) return null;

  try {
    const analysis = analyzeClaimDecision(move.preState, move.seat, guessedClaim);
    const isSuboptimal =
      analysis.grade === 'inaccuracy' ||
      analysis.grade === 'mistake' ||
      guessedClaim.kind !== analysis.bestClaim.kind;
    const comparison = isSuboptimal
      ? compareClaimDecision(
          move.preState,
          move.seat,
          move.discardedTile,
          guessedClaim,
          analysis.bestClaim,
        )
      : null;
    return {
      analysis,
      comparison: comparison && !comparison.isSameAction ? comparison : null,
    };
  } catch {
    return null;
  }
}
