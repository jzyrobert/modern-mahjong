import type { MatchHighlightFacts, Seat, Tile } from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { highlightText, markerText, momentText } from './highlights';
import { type Locale, claimTermsFor } from './index';

const NAMES = ['甲', '乙', '丙', '丁'];
const say = (facts: MatchHighlightFacts, locale: Locale) =>
  highlightText(
    { seat: 0, headline: 'Headline', detail: 'Detail', facts },
    locale,
    claimTermsFor(locale, 'mandarin'),
    (seat: Seat) => NAMES[seat]!,
  );

const FIVE_MAN: Tile = { kind: 'suit', suit: 'man', rank: 5, copy: 0 };
const NORTH: Tile = { kind: 'honor', honor: 'N', copy: 0 };
const WIN = {
  kind: 'win',
  from: 2,
  selfDraw: false,
  tile: FIVE_MAN,
  faan: 7,
  limit: false,
  topPatterns: [{ name: '清一色', english: 'full flush', faan: 7, tiles: [] }],
  scoreSwing: 128,
} as const satisfies MatchHighlightFacts;
const FOLD = {
  kind: 'fold',
  discarded: NORTH,
  discardedDanger: 9,
  avoided: FIVE_MAN,
  avoidedDanger: 68,
  threatSeat: 1,
  threat: 'flush',
} as const satisfies MatchHighlightFacts;
const DISCARD = {
  kind: 'discard',
  tile: FIVE_MAN,
  best: NORTH,
  mistake: 'slower',
  shantenLost: 2,
  liveWaits: 6,
} as const satisfies MatchHighlightFacts;
const CLAIM = {
  kind: 'claim',
  tile: FIVE_MAN,
  chosen: 'chi',
  best: 'pass',
  missedWin: false,
} as const satisfies MatchHighlightFacts;

const EVERY: MatchHighlightFacts[] = [
  WIN,
  { ...WIN, selfDraw: true, limit: true, topPatterns: [], scoreSwing: 0 },
  { ...WIN, clutchPattern: '搶槓' },
  { kind: 'tenpai-race', seats: [0, 1, 3], liveWaits: 10 },
  FOLD,
  { ...FOLD, threat: 'critical' },
  { ...FOLD, threat: 'elevated' },
  DISCARD,
  { ...DISCARD, mistake: 'broke-tenpai' },
  { ...DISCARD, mistake: 'dead-wait' },
  { ...DISCARD, mistake: 'unscorable-tenpai' },
  { ...DISCARD, mistake: 'none' },
  CLAIM,
  { ...CLAIM, missedWin: true },
];

describe('highlightText', () => {
  it('keeps the engine’s own words in English', () => {
    expect(say(WIN, 'en')).toMatchObject({ headline: 'Headline', detail: 'Detail' });
  });

  it.each(['zh-HK', 'zh-Hans'] as const)('leaves nothing in English in %s', (locale) => {
    for (const facts of EVERY) {
      const { headline, detail } = say(facts, locale);
      expect(headline).not.toBe('');
      expect(headline + detail).not.toMatch(/[A-Za-z]|undefined/);
      expect(detail).toContain('甲');
    }
  });

  it.each(['zh-HK', 'zh-Hans'] as const)('words a decision by itself in %s', (locale) => {
    const claims = claimTermsFor(locale, 'mandarin');
    for (const facts of EVERY) {
      if (facts.kind !== 'discard' && facts.kind !== 'claim') continue;
      expect(momentText({ summary: 'Summary', facts }, locale, claims)).not.toMatch(/[A-Za-z]/);
      for (const grade of ['optimal', 'good', 'inaccuracy', 'mistake'] as const) {
        const text = markerText({ label: 'Label', grade, facts }, locale, claims);
        expect(text).not.toMatch(/[A-Za-z]|undefined/);
        expect(/最佳(：|是)/.test(text.slice(3))).toBe(grade !== 'optimal');
      }
    }
  });

  it('keeps the engine’s summary and label in English', () => {
    const claims = claimTermsFor('en', 'mandarin');
    expect(momentText({ summary: 'Summary', facts: CLAIM }, 'en', claims)).toBe('Summary');
    expect(markerText({ label: 'Label', grade: 'good', facts: CLAIM }, 'en', claims)).toBe('Label');
  });

  it('says who did what', () => {
    expect(say(WIN, 'zh-HK')).toEqual({
      headline: '7 番大牌',
      detail: '甲食丙打出的五萬，共 7 番（清一色 7 番），贏 128 分。',
    });
    expect(say({ ...WIN, clutchPattern: '搶槓' }, 'zh-Hans').headline).toBe('靠“抢杠”和牌');
    expect(say(FOLD, 'zh-Hans').detail).toBe(
      '面对乙的做一色牌威胁，甲打出北（危险度 9），没有冒险打五万（危险度 68）。',
    );
    expect(say(DISCARD, 'zh-HK').detail).toBe('甲：打出五萬，向聽數增加 2（最佳：北）。');
    expect(say(CLAIM, 'zh-HK').detail).toBe('甲：對五萬選了「吃」，最佳是「過」。');
  });
});
