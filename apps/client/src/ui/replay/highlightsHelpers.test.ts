import {
  DEFAULT_RULES,
  type MatchHighlightKind,
  type ReplayFrameLike,
  emptyState,
  reduce,
} from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { getMessages, i18nFor } from '../../i18n';
import {
  buildReplayHighlights,
  formatHighlightKindLabel,
  formatHighlightMeta,
  getHighlightPalette,
} from './highlightsHelpers';

describe('ui/replay/highlightsHelpers', () => {
  it('exposes high-contrast palettes and 3-locale labels for all 5 highlight categories', () => {
    const kinds: readonly MatchHighlightKind[] = [
      'big-hand',
      'clutch-win',
      'tenpai-race',
      'turning-point',
      'bold-fold',
    ];
    for (const kind of kinds) {
      const palette = getHighlightPalette(kind);
      expect(palette.color).toMatch(/^#/);
      expect(palette.bg).toContain('rgba(');
      expect(palette.border).toContain('rgba(');
      for (const locale of ['en', 'zh-HK', 'zh-Hans'] as const) {
        expect(formatHighlightKindLabel(kind, getMessages(locale)).trim().length).toBeGreaterThan(
          0,
        );
      }
    }
  });

  it('extracts ranked highlights and maps raw frame indices onto visible cursors', () => {
    expect(buildReplayHighlights([], [])).toEqual([]);

    const started = reduce(emptyState(DEFAULT_RULES), { t: 'startHand', seed: 19, dealer: 0 });
    const winTile = started.state.hands[0][0]!;
    const resolvedState = {
      ...started.state,
      phase: 'resolved' as const,
      lastResult: {
        kind: 'win' as const,
        winner: 0 as const,
        from: 0 as const,
        tile: winTile,
        selfDraw: true,
        faan: 7,
        breakdown: [{ name: '清一色', english: 'Full Flush', faan: 7, tiles: [] }],
      },
    };
    const frames: ReplayFrameLike[] = [
      { seq: 0, state: started.state, events: started.events },
      { seq: 10, state: started.state, events: [] },
      {
        seq: 20,
        state: resolvedState,
        events: [
          {
            t: 'won',
            seat: 0,
            from: 0,
            tile: winTile,
            selfDraw: true,
            faan: 7,
            breakdown: [{ name: '清一色', english: 'Full Flush', faan: 7, tiles: [] }],
          },
        ],
      },
    ];

    const mapped = buildReplayHighlights(frames, [0, 20], { nameFor: () => 'Siu Yin' });
    expect(mapped.length).toBeGreaterThanOrEqual(1);
    const bigHand = mapped.find((h) => h.kind === 'big-hand');
    expect(bigHand).toBeDefined();
    expect(bigHand!.faan).toBe(7);
    expect(bigHand!.frameIndex).toBe(2);
    expect(bigHand!.visibleCursor).toBe(1);
    expect(bigHand!.detail).toMatch(/^Siu Yin drew \S+ to win \(/);
  });

  it('formats localized hand and faan metadata cleanly', () => {
    expect(formatHighlightMeta({ handNumber: 2, faan: 7 }, i18nFor('en', 'cantonese'))).toBe(
      'Hand 2 · 7 faan',
    );
    expect(formatHighlightMeta({ handNumber: 2, faan: 7 }, i18nFor('zh-HK', 'cantonese'))).toBe(
      '第 2 局 · 7 番',
    );
    expect(formatHighlightMeta({ handNumber: 3 }, i18nFor('zh-Hans', 'cantonese'))).toBe('第 3 局');
  });
});
