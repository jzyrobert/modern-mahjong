import { act, type ComponentType, createElement, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { REPLAY_MESSAGES } from '../../i18n/replay';
import { buildReplayFixture } from '../../replay/fixture';
import { PlaybackProvider, usePlayback } from '../../replay/playback';
import type { ReplayBookmark, ReplayRecord } from '../../replay/types';
import {
  deriveChapters,
  type ReplayChapter,
  shortChapterResult,
  splitChapterResult,
  useChapters,
} from './chapters';

afterEach(() => vi.unstubAllGlobals());

const { bookmark: en } = REPLAY_MESSAGES.en;
const { bookmark: hk } = REPLAY_MESSAGES['zh-HK'];
const { bookmark: hans } = REPLAY_MESSAGES['zh-Hans'];

describe('chapter results', () => {
  it.each([
    [en.win('Mei Ling', 1, true), 'Mei Ling wins · 1 faan', 'Mei Ling wins', ' 1 faan (self-draw)'],
    [hk.win('美玲', 1, true), '美玲 食糊 · 1 番', '美玲 食糊', ' 1 番（自摸）'],
    [hans.win('美玲', 8, false), '美玲 和牌 · 8 番', '美玲 和牌', ' 8 番'],
  ])('keep the faan of "%s" when the name is cut', (label, short, head, faan) => {
    expect(shortChapterResult(label)).toBe(short);
    expect(splitChapterResult(label)).toEqual({ head, faan });
    expect(splitChapterResult(short)).toEqual({
      head: `${head} ·`,
      faan: faan.replace(/ \(.*|（.*/, ''),
    });
  });

  it.each([en.draw, hk.draw, hans.draw])('leave "%s" alone', (label) => {
    expect(shortChapterResult(label)).toBe(label);
    expect(splitChapterResult(label)).toBeNull();
  });
});

describe('deriveChapters', () => {
  const bookmarks: ReplayBookmark[] = [
    { seq: 0, kind: 'hand-start', label: '' },
    { seq: 4, kind: 'draw', label: hk.draw },
    { seq: 5, kind: 'hand-start', label: '' },
  ];
  const at = (cursor: number, locale: 'en' | 'zh-HK') =>
    deriveChapters(bookmarks, 10, cursor, { windGlyph: '東', r: REPLAY_MESSAGES[locale] }).map(
      ({ label, result }) => [label, result],
    );

  it('names the hands and their results in the language of the app', () => {
    expect(at(6, 'en')).toEqual([
      ['HAND 1', 'Drawn game'],
      ['HAND 2', 'IN PROGRESS'],
    ]);
    expect(at(6, 'zh-HK')).toEqual([
      ['第 1 局', '流局'],
      ['第 2 局', '進行中'],
    ]);
    expect(at(1, 'zh-HK')[1]).toEqual(['第 2 局', '未開始']);
  });

  it('keeps each chapter wind from its starting frame across multi-wind replays', async () => {
    const perSeq = deriveChapters(bookmarks, 10, 6, {
      windGlyph: '南',
      windForSeq: (seq) => (seq < 5 ? '東' : '南'),
      r: REPLAY_MESSAGES.en,
    });
    expect(perSeq.map((c) => c.wind)).toEqual(['東', '南']);

    // End-to-end with PlaybackProvider + useChapters: hand 1 is East, hand 2 is South.
    const base = buildReplayFixture({ seed: 5, hands: 2 });
    const handStartRawIndices = base.frames
      .map((f, idx) => (f.events.some((e) => e.t === 'handStarted') ? idx : -1))
      .filter((idx) => idx >= 0);
    expect(handStartRawIndices.length).toBeGreaterThanOrEqual(2);
    const secondHandStart = handStartRawIndices[1]!;

    const multiWindRecord: ReplayRecord = {
      ...base,
      frames: base.frames.map((frame, idx) => ({
        ...frame,
        state: {
          ...frame.state,
          prevailingWind: idx >= secondHandStart ? 'S' : 'E',
        },
      })),
    };

    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const dom = (await import('react-dom/client' as string)) as {
      createRoot(container: Element): { render(element: ReactElement): void; unmount(): void };
    };
    const root = dom.createRoot(document.createElement('div'));
    let chapters: readonly ReplayChapter[] = [];
    let playback!: ReturnType<typeof usePlayback>;

    function Probe() {
      playback = usePlayback();
      chapters = useChapters();
      return null;
    }

    const Provider = PlaybackProvider as ComponentType<{
      record: ReplayRecord;
      initialCursor?: number;
    }>;

    await act(async () => {
      root.render(
        createElement(
          Provider,
          {
            record: multiWindRecord,
            initialCursor: Number.POSITIVE_INFINITY,
          },
          createElement(Probe),
        ),
      );
    });

    // Cursor sits in South round, yet Hand 1 still shows East while Hand 2 shows South.
    expect(playback.state.prevailingWind).toBe('S');
    expect(chapters.map((c) => c.wind)).toEqual(['東', '南']);

    await act(async () => root.unmount());
  });
});
