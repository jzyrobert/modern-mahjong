import type { MessageCatalog } from '../../i18n';
import { DAILY_MODES, type DailyMode } from '../../state/puzzle-streak';

export interface DailyProgress {
  dateKey: string;
  completed: readonly DailyMode[];
  streak: number;
}

// Always share the public route, even from native, localhost, or a private preview.
export function dailySummary({ dateKey, completed, streak }: DailyProgress, t: MessageCatalog) {
  const solved = DAILY_MODES.filter((mode) => completed.includes(mode));
  const grid = DAILY_MODES.map((mode) => (solved.includes(mode) ? '🟩' : '⬜')).join('');
  return [
    `${t.puzzleBrand} · ${t.dailyPuzzle} · ${dateKey}`,
    `${grid}  ${solved.length}/${DAILY_MODES.length}`,
    `${t.puzzleStreak} · ${streak}`,
    'https://modern-mahjong.pages.dev/puzzle',
  ].join('\n');
}
