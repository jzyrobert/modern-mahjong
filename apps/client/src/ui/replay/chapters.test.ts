import { describe, expect, it } from 'vitest';
import { REPLAY_MESSAGES } from '../../i18n/replay';
import type { ReplayBookmark } from '../../replay/types';
import { deriveChapters, shortChapterResult, splitChapterResult } from './chapters';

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
});
