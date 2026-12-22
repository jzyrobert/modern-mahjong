import type { ReplayHeader } from './types';
import { winnerOf } from './winner';

export type ReplayFilter = 'all' | 'wins' | 'draws' | 'saved';

export const REPLAY_FILTERS: ReadonlyArray<{ id: ReplayFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'wins', label: 'Wins' },
  { id: 'draws', label: 'Draws' },
  { id: 'saved', label: 'Saved' },
];

/**
 * Filter replay library headers by outcome filter chip and free-text query
 * (matches player display names, match code, join kind, or formatted date).
 */
export function filterReplayHeaders(
  headers: readonly ReplayHeader[],
  filter: ReplayFilter,
  query: string,
): ReplayHeader[] {
  const q = query.trim().toLowerCase();
  return headers.filter((h) => {
    if (filter === 'wins') {
      const winner = winnerOf(h);
      if (winner === null || winner.seat !== h.localSeat) return false;
    } else if (filter === 'draws') {
      if (winnerOf(h) !== null) return false;
    } else if (filter === 'saved') {
      // Saved completed matches (at least 1 hand played or explicit room code).
      if (h.handsPlayed <= 0 && !h.matchCode) return false;
    }

    if (!q) return true;
    if (h.matchCode.toLowerCase().includes(q)) return true;
    if (h.joinKind.toLowerCase().includes(q)) return true;
    if (h.localDisplayName.toLowerCase().includes(q)) return true;
    for (const p of Object.values(h.players)) {
      if (p?.displayName?.toLowerCase().includes(q)) return true;
    }
    return false;
  });
}
