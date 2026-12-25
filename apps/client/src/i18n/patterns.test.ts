import { SCORING_RULES, searchScoringRules } from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import {
  RULES_SHEET,
  patternDescription,
  patternLabel,
  patternName,
  patternNote,
} from './patterns';

const CHINESE = ['zh-HK', 'zh-Hans'] as const;
/** Characters that differ between the two scripts, all common in mahjong terms. */
const TRADITIONAL_ONLY =
  /[萬門東發開關對槓條龍順為從頭連搶風與張個種數計莊無會麼變這裡聽時間過帶齊寶蓮燈撈]/;
const SIMPLIFIED_ONLY =
  /[万门东发开关对杠条龙顺为从头连抢风与张个种数计庄无会么变这里听时间过带齐宝莲灯捞]/;

describe('scoring patterns in Chinese', () => {
  it.each(CHINESE)('%s names, explains and captions every rule without English', (locale) => {
    for (const rule of SCORING_RULES) {
      const text = [patternDescription(rule, locale), patternNote(rule, locale) ?? ''];
      expect(text[0], rule.name).not.toBe(rule.description);
      expect(text[1] !== '', `${rule.name} caption`).toBe(rule.example.note !== undefined);
      expect([patternLabel(rule, locale), ...text].join(' ')).not.toMatch(/[A-Za-z]/);
    }
  });

  it('writes each script in its own characters', () => {
    const all = (locale: (typeof CHINESE)[number]) =>
      [
        ...SCORING_RULES.flatMap((rule) => [
          patternName(rule.name, locale),
          patternDescription(rule, locale),
          patternNote(rule, locale) ?? '',
        ]),
        JSON.stringify(RULES_SHEET[locale]),
      ].join('\n');
    // 么九 is the usual Hong Kong spelling, so 么 alone does not mark simplified text.
    expect(all('zh-HK').replaceAll('么', '')).not.toMatch(SIMPLIFIED_ONLY);
    expect(all('zh-Hans')).not.toMatch(TRADITIONAL_ONLY);
  });

  it('finds every rule by the name it is shown under', () => {
    for (const rule of SCORING_RULES) {
      for (const locale of ['en', ...CHINESE] as const) {
        const shown = patternName(rule.name, locale);
        expect(searchScoringRules(shown), `${shown} (${locale})`).toContain(rule);
      }
    }
  });
});

describe('patternName', () => {
  it('shows the tile of a wind or dragon triplet, not its letter', () => {
    const entries = ['三元牌 Z', '三元牌 F', '三元牌 B', '圈風 E', '門風 N'];
    expect(entries.map((name) => patternName(name, 'en'))).toEqual([
      '三元牌 中',
      '三元牌 發',
      '三元牌 白',
      '圈風 東',
      '門風 北',
    ]);
    expect(entries.map((name) => patternName(name, 'zh-Hans'))).toEqual([
      '三元牌 中',
      '三元牌 发',
      '三元牌 白',
      '圈风 东',
      '门风 北',
    ]);
  });

  it('adds the English name only when playing in English', () => {
    const entry = { name: '對對和', english: 'all triplets' };
    expect(patternLabel(entry, 'en')).toBe('對對和 · all triplets');
    expect(patternLabel(entry, 'zh-HK')).toBe('對對糊');
    expect(patternLabel(entry, 'zh-Hans')).toBe('对对和');
  });
});
