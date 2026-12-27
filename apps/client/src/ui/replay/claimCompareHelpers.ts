import {
  analyzeClaimDecision,
  type Claim,
  type ClaimAnalysis,
  type ClaimComparisonReport,
  type ClaimOrPassPuzzle,
  type ClaimOutcomeSnapshot,
  canScoredHu,
  chiOptions,
  compareClaimDecision,
  emptyState,
  type GameState,
  legalClaimsFor,
  type ReplayFrameLike,
  type Seat,
  sameFace,
  type TenpaiGrade,
  type Tile,
  type TrajectoryClaimDecision,
} from '@mahjong/game-logic';
import {
  claimTermsFor,
  getMessages,
  type Locale,
  type MessageCatalog,
  type Terminology,
} from '../../i18n';
import type { MatchMessages } from '../../i18n/match';
import { formatTenpaiGradeLabel } from '../match/tenpaiPreviewHelpers';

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

const MANDARIN_HU_LABELS: Record<'zh-HK' | 'zh-Hans', string> = {
  'zh-HK': '食糊',
  'zh-Hans': '和牌',
};

const TENPAI_GRADE_RANK: Readonly<Record<TenpaiGrade, number>> = {
  dead: 0,
  weak: 1,
  playable: 2,
  strong: 3,
  elite: 4,
};

interface ClaimReasonCopy {
  sameAction: string;
  takeWin: (winLabel: string) => string;
  deadBelowMin: (faanMin: number | null) => string;
  deadNoLive: string;
  entersTenpai: (grade: string, live: number, chosenShanten: number) => string;
  strongerTenpai: (optGrade: string, live: number, chosenGrade: string) => string;
  fasterShanten: (optShanten: number, chosenShanten: number) => string;
  preservesConcealed: string;
  keepsFaanPath: (faanMin: number | null) => string;
  moreUkeire: (optUkeire: number, chosenUkeire: number) => string;
  preferOverall: (optLabel: string, chosenLabel: string) => string;
}

const CLAIM_REASON_COPY: Record<'zh-HK' | 'zh-Hans', ClaimReasonCopy> = {
  'zh-HK': {
    sameAction: '與最佳決定一致。',
    takeWin: (winLabel) => `立即${winLabel}，不要錯過贏牌機會。`,
    deadBelowMin: (faanMin) =>
      faanMin !== null
        ? `避免副露後叫糊卻未達 ${faanMin} 番起糊要求。`
        : '避免副露後叫糊卻未達起糊番數。',
    deadNoLive: '避免陷入絕張叫糊（剩餘 0 隻有效牌）。',
    entersTenpai: (grade, live, chosenShanten) =>
      `直接進入${grade}（${live} 隻有效牌），勝過留在 ${chosenShanten} 向聽。`,
    strongerTenpai: (optGrade, live, chosenGrade) =>
      `形成更佳的${optGrade}（${live} 隻有效牌），勝過${chosenGrade}。`,
    fasterShanten: (optShanten, chosenShanten) =>
      `向聽數推進至 ${optShanten} 向聽（對比 ${chosenShanten} 向聽）。`,
    preservesConcealed: '保留門前清優勢與防守彈性，避免過早副露。',
    keepsFaanPath: (faanMin) =>
      faanMin !== null
        ? `保留達成 ${faanMin} 番起糊的路線，避免副露後番數不足。`
        : '保留符合起糊番數的路線，避免副露後番數不足。',
    moreUkeire: (optUkeire, chosenUkeire) =>
      `保留更多有效進牌（${optUkeire} 隻對比 ${chosenUkeire} 隻）。`,
    preferOverall: (optLabel, chosenLabel) =>
      `整體牌效而言，「${optLabel}」優於「${chosenLabel}」。`,
  },
  'zh-Hans': {
    sameAction: '与最佳决定一致。',
    takeWin: (winLabel) => `立即${winLabel}，不要错过赢牌机会。`,
    deadBelowMin: (faanMin) =>
      faanMin !== null
        ? `避免副露后听牌却未达 ${faanMin} 番起和要求。`
        : '避免副露后听牌却未达起和番数。',
    deadNoLive: '避免陷入死听（剩余 0 张有效牌）。',
    entersTenpai: (grade, live, chosenShanten) =>
      `直接进入${grade}（${live} 张有效牌），胜过停在 ${chosenShanten} 向听。`,
    strongerTenpai: (optGrade, live, chosenGrade) =>
      `形成更好的${optGrade}（${live} 张有效牌），胜过${chosenGrade}。`,
    fasterShanten: (optShanten, chosenShanten) =>
      `向听数推进至 ${optShanten} 向听（对比 ${chosenShanten} 向听）。`,
    preservesConcealed: '保留门前清优势与防守弹性，避免过早副露。',
    keepsFaanPath: (faanMin) =>
      faanMin !== null
        ? `保留达成 ${faanMin} 番起和的路线，避免副露后番数不足。`
        : '保留符合起和番数的路线，避免副露后番数不足。',
    moreUkeire: (optUkeire, chosenUkeire) =>
      `保留更多有效进张（${optUkeire} 张对比 ${chosenUkeire} 张）。`,
    preferOverall: (optLabel, chosenLabel) => `整体牌效而言，“${optLabel}”优于“${chosenLabel}”。`,
  },
};

const EN_CANTONESE_FORMATTERS = {
  en: (report: ClaimComparisonReport): string[] => {
    const terms = claimTermsFor('en', 'cantonese');
    const optName = terms[report.optimal.action.kind].label;
    const chosenName = terms[report.chosen.action.kind].label;
    const fallbackPattern = new RegExp(
      `^Prefer ${report.optimal.action.kind} over ${report.chosen.action.kind}\\b`,
    );
    return report.reasons.map((reason) =>
      reason
        .replace(/\(Hu\)/g, `(${terms.hu.label})`)
        .replace(fallbackPattern, `Prefer ${optName} over ${chosenName}`),
    );
  },
};

function extractFaanMinFromReasons(reasons: readonly string[]): number | null {
  for (const reason of reasons) {
    const match = /(\d+)(?:-faan| 番)/.exec(reason);
    if (match?.[1]) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  return null;
}

/**
 * Localized label for a claim action (`pass` / `chi` / `peng` / `gang` / `hu`),
 * honoring the active Cantonese vs Mandarin claim terminology setting.
 */
export function formatClaimActionLabel(
  claim: Claim,
  locale: Locale,
  terminology: Terminology = 'mandarin',
): string {
  const term = claimTermsFor(locale, terminology)[claim.kind];
  if (locale === 'en') {
    return `${term.label} (${term.glyph})`;
  }
  if (claim.kind === 'hu' && terminology === 'mandarin') {
    return MANDARIN_HU_LABELS[locale];
  }
  return term.label;
}

/**
 * Localize a `ClaimComparisonReport`'s tactical reasons into `locale` while
 * honoring the active Cantonese vs Mandarin claim terminology setting.
 * Idempotent: calling it on an already-localized report preserves all structured
 * snapshots and produces the same localized reasons.
 */
export function localizeClaimComparison(
  report: ClaimComparisonReport,
  locale: Locale,
  terminology: Terminology = 'mandarin',
): ClaimComparisonReport {
  if (locale === 'en') {
    if (terminology !== 'cantonese') return report;
    return { ...report, reasons: EN_CANTONESE_FORMATTERS.en(report) };
  }

  const copy = CLAIM_REASON_COPY[locale];
  const catalog = getMessages(locale);
  const { optimal, chosen, isSameAction } = report;
  const faanMin = extractFaanMinFromReasons(report.reasons);
  const reasons: string[] = [];

  if (isSameAction) {
    reasons.push(copy.sameAction);
  } else {
    if (optimal.action.kind === 'hu') {
      reasons.push(copy.takeWin(formatClaimActionLabel(optimal.action, locale, terminology)));
    }

    if (chosen.tenpaiGrade?.grade === 'dead' && optimal.tenpaiGrade?.grade !== 'dead') {
      if (chosen.tenpaiGrade.reasons.includes('below-faan-min')) {
        reasons.push(copy.deadBelowMin(faanMin));
      } else {
        reasons.push(copy.deadNoLive);
      }
    }

    if (optimal.shanten === 0 && optimal.tenpaiGrade && optimal.tenpaiGrade.grade !== 'dead') {
      const optGradeLabel = formatTenpaiGradeLabel(optimal.tenpaiGrade.grade, catalog);
      if (chosen.shanten > 0) {
        reasons.push(
          copy.entersTenpai(optGradeLabel, optimal.tenpaiGrade.scorableLiveCopies, chosen.shanten),
        );
      } else if (
        chosen.tenpaiGrade &&
        TENPAI_GRADE_RANK[optimal.tenpaiGrade.grade] > TENPAI_GRADE_RANK[chosen.tenpaiGrade.grade]
      ) {
        const chosenGradeLabel = formatTenpaiGradeLabel(chosen.tenpaiGrade.grade, catalog);
        reasons.push(
          copy.strongerTenpai(
            optGradeLabel,
            optimal.tenpaiGrade.scorableLiveCopies,
            chosenGradeLabel,
          ),
        );
      }
    } else if (optimal.shanten >= 0 && optimal.shanten < chosen.shanten) {
      reasons.push(copy.fasterShanten(optimal.shanten, chosen.shanten));
    }

    if (optimal.isConcealed && !chosen.isConcealed) {
      reasons.push(copy.preservesConcealed);
    }

    if (!chosen.fitsFaanStrategy && optimal.fitsFaanStrategy) {
      reasons.push(copy.keepsFaanPath(faanMin));
    }

    if (optimal.ukeire > chosen.ukeire && optimal.shanten <= chosen.shanten) {
      reasons.push(copy.moreUkeire(optimal.ukeire, chosen.ukeire));
    }

    if (reasons.length === 0) {
      reasons.push(
        copy.preferOverall(
          formatClaimActionLabel(optimal.action, locale, terminology),
          formatClaimActionLabel(chosen.action, locale, terminology),
        ),
      );
    }
  }

  return { ...report, reasons };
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
