import { analyzeDiscardDecision } from './analysis.js';
import { removeFirstFace } from './hand.js';
import { ukeire } from './heuristic.js';
import {
  type TenpaiWaitEntry,
  type WaitShapeInfo,
  classifyWaitShape,
  scoreHand,
  tenpaiWaitBreakdown,
} from './scoring.js';
import { isWinning, shanten, specialShapeOptionsFromRules } from './shanten.js';
import { type GameState, SEATS, type Seat } from './state.js';
import { type Tile, tileLabel } from './tiles.js';

export type CoachingHintKind = 'tsumo' | 'tenpai' | 'discard' | 'wait';

export interface TurnCoachingHint {
  seat: Seat;
  kind: CoachingHintKind;
  /** Winning tile for `'tsumo'`, optimal discard(s) for `'tenpai'`/`'discard'`, `[]` for `'wait'`. */
  recommendedTiles: Tile[];
  /** Resulting shanten after following the recommendation (`-1` when declaring `'tsumo'`). */
  shanten: number;
  /** Remaining live accepting copies for the recommended/current hand. */
  ukeire: number;
  /** Beginner-friendly tactical summary explaining the move. */
  summary: string;
  /** Wait breakdown when the hand is (or reaches) tenpai, ordered by live copies desc. */
  waits: TenpaiWaitEntry[];
  /** Classified wait shape when the hand is (or reaches) tenpai. */
  waitShape?: WaitShapeInfo;
}

/**
 * Compute an interactive, beginner-friendly coaching hint for `seat` given the
 * live table state:
 *   - `'tsumo'`: immediate legal self-draw win meeting `rules.faanMin`
 *   - `'tenpai'`: discard reaching/holding tenpai with wait breakdown & faan preview
 *   - `'discard'`: best efficiency discard for 1+-shanten hands
 *   - `'wait'`: status & live wait summary when waiting outside `seat`'s discard step
 */
export function getTurnCoachingHint(state: GameState, seat: Seat): TurnCoachingHint {
  const hand = state.hands[seat];
  const exposedMelds = state.melds[seat].length;
  const special = specialShapeOptionsFromRules(state.rules);

  if (state.phase === 'resolved') {
    const currentShanten = hand.length > 0 ? shanten({ hand, exposedMelds, ...special }) : 8;
    return {
      seat,
      kind: 'wait',
      recommendedTiles: [],
      shanten: currentShanten,
      ukeire: 0,
      summary: 'Hand complete.',
      waits: [],
    };
  }

  if (hand.length === 0) {
    return {
      seat,
      kind: 'wait',
      recommendedTiles: [],
      shanten: 8,
      ukeire: 0,
      summary: 'Waiting for hand to start.',
      waits: [],
    };
  }

  // Active discard turn for `seat` after drawing (or claiming).
  if (state.phase === 'turn' && state.turn === seat && state.hasDrawn && hand.length > 0) {
    // 1. Check for legal self-draw win (requires a real draw, winning shape, and >= faanMin).
    if (
      state.drewThisTurn &&
      isWinning({
        hand,
        exposedMelds,
        ...special,
      })
    ) {
      const winningTile = hand[hand.length - 1]!;
      const scored = scoreHand({ state, winner: seat, winningTile, selfDraw: true });
      if (scored.faan >= state.rules.faanMin) {
        const topPatterns = scored.breakdown
          .slice(0, 3)
          .map((b) => b.name)
          .join(', ');
        return {
          seat,
          kind: 'tsumo',
          recommendedTiles: [winningTile],
          shanten: -1,
          ukeire: 0,
          summary: `Declare Tsumo on ${tileLabel(winningTile)} for ${scored.faan} faan (${topPatterns}).`,
          waits: [],
        };
      }
    }

    // 2. Rank discards against live public visibility.
    const analysis = analyzeDiscardDecision(state, seat, hand[0]!);
    const best = analysis.bestScore;
    const recommendedTiles = analysis.bestDiscards;
    const discardNames = recommendedTiles.slice(0, 2).map(tileLabel).join(' or ');

    if (best.shanten === 0) {
      const postHand = removeFirstFace(hand, best.tile);
      const previewState: GameState = {
        ...state,
        hands: { ...state.hands, [seat]: postHand },
      };
      const waits = sortWaits(tenpaiWaitBreakdown(previewState, seat));
      const waitShape = classifyWaitShape({ hand: postHand, exposedMelds, ...special });
      const waitNames = waits
        .slice(0, 4)
        .map((w) => tileLabel(w.face))
        .join(', ');
      const anyQualifies = waits.some((w) => w.meetsFaanMin);
      const faanNote =
        state.rules.faanMin > 0 && !anyQualifies
          ? ` (needs ≥ ${state.rules.faanMin} faan to score)`
          : '';
      return {
        seat,
        kind: 'tenpai',
        recommendedTiles,
        shanten: 0,
        ukeire: best.ukeire,
        summary: `Discard ${discardNames} for tenpai waiting on ${waitNames} (${best.ukeire} live copies)${faanNote}.`,
        waits,
        ...(waitShape ? { waitShape } : {}),
      };
    }

    const yakuhaiNote = best.yakuhaiPairs > 0 ? ' while keeping your value pair' : '';
    return {
      seat,
      kind: 'discard',
      recommendedTiles,
      shanten: best.shanten,
      ukeire: best.ukeire,
      summary: `Discard ${discardNames} to stay ${best.shanten}-shanten with ${best.ukeire} live improving tiles${yakuhaiNote}.`,
      waits: [],
    };
  }

  // Waiting outside `seat`'s discard step.
  const currentShanten = shanten({ hand, exposedMelds, ...special });
  if (currentShanten === 0) {
    const waits = sortWaits(tenpaiWaitBreakdown(state, seat));
    const waitShape = classifyWaitShape({ hand, exposedMelds, ...special });
    const live = waits.reduce((acc, w) => acc + w.remainingCopies, 0);
    const waitNames = waits
      .slice(0, 4)
      .map((w) => tileLabel(w.face))
      .join(', ');
    return {
      seat,
      kind: 'wait',
      recommendedTiles: [],
      shanten: 0,
      ukeire: live,
      summary: `Ready (tenpai) waiting on ${waitNames} (${live} live copies).`,
      waits,
      ...(waitShape ? { waitShape } : {}),
    };
  }

  const visible = collectVisibleTiles(state, seat);
  const liveUkeire = currentShanten >= 0 ? ukeire({ hand, exposedMelds, ...special, visible }) : 0;
  return {
    seat,
    kind: 'wait',
    recommendedTiles: [],
    shanten: currentShanten,
    ukeire: liveUkeire,
    summary:
      currentShanten >= 0
        ? `${currentShanten}-shanten with ${liveUkeire} live improving tiles — waiting for your turn.`
        : 'Hand complete.',
    waits: [],
  };
}

function sortWaits(waits: readonly TenpaiWaitEntry[]): TenpaiWaitEntry[] {
  return [...waits].sort((a, b) => {
    if (b.remainingCopies !== a.remainingCopies) return b.remainingCopies - a.remainingCopies;
    return Math.max(b.ronFaan, b.tsumoFaan) - Math.max(a.ronFaan, a.tsumoFaan);
  });
}

function collectVisibleTiles(state: GameState, seat: Seat): Tile[] {
  const out: Tile[] = [];
  for (const s of SEATS) {
    for (const d of state.discards[s]) out.push(d);
    for (const m of state.melds[s]) {
      if (m.kind === 'gang-concealed' && s !== seat) continue;
      for (const t of m.tiles) out.push(t);
    }
  }
  return out;
}
