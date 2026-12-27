import {
  type GameState,
  type HandResult,
  SEATS,
  type Seat,
  WINDS,
  nextRoundState,
} from '@mahjong/game-logic';
import type { MatchSummary, SeatMatchStats } from '@mahjong/protocol';

/** Per-seat hand results accumulated over a match, for its final standings. */
export interface MatchStats {
  totalHands: number;
  draws: number;
  wins: Record<Seat, number>;
  selfDrawWins: Record<Seat, number>;
  highestFaan: Record<Seat, number>;
}

export function emptyMatchStats(): MatchStats {
  return {
    totalHands: 0,
    draws: 0,
    wins: { 0: 0, 1: 0, 2: 0, 3: 0 },
    selfDrawWins: { 0: 0, 1: 0, 2: 0, 3: 0 },
    highestFaan: { 0: 0, 1: 0, 2: 0, 3: 0 },
  };
}

/** `stats` with one more finished hand counted. */
export function addHandResult(stats: MatchStats, result: HandResult): MatchStats {
  const totalHands = stats.totalHands + 1;
  if (result.kind === 'draw') return { ...stats, totalHands, draws: stats.draws + 1 };
  const { winner, selfDraw, faan } = result;
  return {
    ...stats,
    totalHands,
    wins: { ...stats.wins, [winner]: stats.wins[winner] + 1 },
    selfDrawWins: {
      ...stats.selfDrawWins,
      [winner]: stats.selfDrawWins[winner] + (selfDraw ? 1 : 0),
    },
    highestFaan: { ...stats.highestFaan, [winner]: Math.max(stats.highestFaan[winner], faan) },
  };
}

/** True when a structured match (`east` or `full`) has finished its final wind. */
export function isMatchComplete(state: GameState): boolean {
  return state.phase === 'resolved' && nextRoundState(state).matchComplete;
}

/**
 * Ranked standings & hand statistics once a structured match (`east` / `full`)
 * has completed, or `null` otherwise.
 */
export function buildMatchSummary(
  state: GameState,
  stats: MatchStats,
  seats: Record<Seat, Pick<SeatMatchStats, 'displayName' | 'isBot'>>,
): MatchSummary | null {
  if (!isMatchComplete(state)) return null;
  const wrapped = nextRoundState(state).prevailingWind !== state.prevailingWind;

  const standings: SeatMatchStats[] = SEATS.map((seat) => ({
    seat,
    ...seats[seat],
    score: state.scoreboard[seat],
    wins: stats.wins[seat],
    selfDrawWins: stats.selfDrawWins[seat],
    highestFaan: stats.highestFaan[seat],
  })).sort((a, b) => b.score - a.score || b.wins - a.wins || a.seat - b.seat);

  return {
    matchLength: state.rules.matchLength ?? 'endless',
    totalHands: stats.totalHands,
    draws: stats.draws,
    windsCompleted: WINDS.indexOf(state.prevailingWind) + (wrapped ? 1 : 0),
    standings,
  };
}
