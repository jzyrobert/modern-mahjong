import type { ReplayMessages } from '../../i18n/replay';
import type { ReplayHeader } from '../../replay/types';
import { winnerOf } from '../../replay/winner';

/**
 * Walk a chronological list of replay headers and report personal
 * win/loss/draw counts plus the longest winning streak.
 *
 * `headers` comes back from `listHeaders()` most-recent-first; the
 * function reverses internally so the streak counter walks in true
 * chronological order. Spectator-localSeat matches are skipped
 * entirely (the user wasn't a participant). Draws (no-winner matches)
 * count toward `draws` and break any in-progress streak, matching how
 * most sports-style trackers handle ties.
 */
export function summarise(headers: readonly ReplayHeader[]): {
  wins: number;
  losses: number;
  draws: number;
  streak: number;
} {
  let wins = 0;
  let losses = 0;
  let draws = 0;
  let bestStreak = 0;
  let currentStreak = 0;
  const chrono = [...headers].reverse();
  for (const h of chrono) {
    if (h.localSeat === 'spectator') continue;
    const winner = winnerOf(h);
    if (winner === null) {
      draws++;
      currentStreak = 0;
    } else if (winner.seat === h.localSeat) {
      wins++;
      currentStreak++;
      if (currentStreak > bestStreak) bestStreak = currentStreak;
    } else {
      losses++;
      currentStreak = 0;
    }
  }
  return { wins, losses, draws, streak: bestStreak };
}

/**
 * Compose the bullet-separated subtitle shown in `ReplayLibrary`'s
 * header. Skips zero-count segments and the streak suffix below 2 so
 * the line never reads "0 wins, 0 losses, 0 draws" or "longest streak 1".
 */
export function summaryLine(
  count: number,
  summary: { wins: number; losses: number; draws: number; streak: number },
  r: ReplayMessages,
): string {
  if (count === 0) return r.noneSaved;
  const segments: string[] = [];
  if (summary.wins > 0) segments.push(r.wins(summary.wins));
  if (summary.losses > 0) segments.push(r.losses(summary.losses));
  if (summary.draws > 0) segments.push(r.draws(summary.draws));
  const winsLossesPart = segments.length === 0 ? null : segments.join(r.comma);
  const streakPart = summary.streak >= 2 ? r.longestStreak(summary.streak) : null;
  return [r.savedMatches(count), winsLossesPart, streakPart]
    .filter((s): s is string => s !== null)
    .join(' · ');
}
