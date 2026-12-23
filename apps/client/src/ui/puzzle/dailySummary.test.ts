import { describe, expect, it } from 'vitest';
import { getMessages } from '../../i18n';
import { DAILY_MODES } from '../../state/puzzle-streak';
import { dailySummary } from './dailySummary';

describe('daily result sharing', () => {
  it('uses challenge order regardless of solve order and shares no puzzle data', () => {
    const result = dailySummary(
      { dateKey: '2026-12-23', completed: ['daily-score', 'daily-waits'], streak: 8 },
      getMessages('en'),
    );
    expect(result.split('\n')).toEqual([
      'HK Mahjong · Daily Puzzle · 2026-12-23',
      '⬜🟩⬜🟩  2/4',
      'Streak · 8',
      'https://modern-mahjong.pages.dev/puzzle',
    ]);
  });
  it.each(['en', 'zh-HK', 'zh-Hans'] as const)('shares a localized sweep in %s', (locale) => {
    const t = getMessages(locale);
    const result = dailySummary({ dateKey: '2026-12-23', completed: DAILY_MODES, streak: 12 }, t);
    expect(result).toContain(t.puzzleBrand);
    expect(result).toContain('🟩🟩🟩🟩  4/4');
    expect(result).toContain(`${t.puzzleStreak} · 12`);
  });
});
