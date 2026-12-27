import { describe, expect, it } from 'vitest';
import { claimTermsFor } from './index';
import { MATCH_MESSAGES, type MatchMessages } from './match';
import { tileCode, tileName } from './tiles';

/** One call per entry that takes a value, with something recognisable in it. */
const SAMPLES: { [K in keyof MatchMessages]?: unknown[] } = {
  botLabel: ['strong'],
  handTile: ['◆', { drawn: true, selected: false, canDiscard: true, canReorder: true }],
  discarded: ['◆'],
  logClaim: [{ glyph: '碰', label: '◆' }],
  logGang: ['promoted', { glyph: '碰', label: 'Kong' }],
  labelled: ['◆', 77],
  list: [['◆', '◇']],
  discardsOf: ['◆', 'S'],
  openPlayersWith: [77, true],
  sayChoices: [['◆', '◇']],
  sayClaim: ['◆', { glyph: '碰', label: '◇' }, '□'],
  sayDiscard: ['◆', '□'],
  sayDrew: ['□'],
  sayGang: ['◆', '◇', '□'],
  logOpeningRolls: [true],
  logWon: [77, true],
  nextDealer: ['◆', 'paper'],
  declareGang: [{ glyph: '槓', label: 'Kong' }],
  promoteGang: [{ glyph: '槓', label: 'Kong' }],
  removeBot: [76],
  seat: [76],
  seatBotSkill: [76],
  opens: ['◆'],
  rulesRow: [77, 88],
  rulesRowShort: [77, 88],
  rulesSummary: [77, 88],
  rendererOverridden: ['◆', '◇'],
  offDiscardOrDraw: [77, 88],
  seatWind: ['E'],
  windRound: ['E'],
  seatBadge: [{ name: '◆', wind: 'E', score: 77, isDealer: true, isActive: true }],
  setSeatTo: [76, '◆'],
  summaryRow: [77, 88, 99],
  summaryTotals: [77, 88, 99],
  windSeat: ['S', 76],
  wonBy: [77, { selfDraw: false, from: '◆' }, 'paper'],
  wonInBrief: ['◆', 77, true],
  winTitle: ['◆', 77],
  withTile: ['◆', '◇'],
};
const TAKES_TEXT = new Set([
  'calledClaim',
  'sortDiscardsBy',
  'turnOf',
  'collapse',
  'copyMatchCode',
  'copyWhat',
  'discardedBy',
  'expand',
  'hide',
  'joinMyMatch',
  'kickName',
  'makeNameHost',
  'nameIsYou',
  'shareWhat',
  'show',
  'sortBy',
  'sortCycle',
  'tutorial',
  'tutorialHint',
  'whatCopied',
  'wins',
]);

function render(messages: MatchMessages): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [key, entry] of Object.entries(messages)) {
    if (typeof entry === 'string') out[key] = [entry];
    else if (typeof entry === 'function') {
      const args = SAMPLES[key as keyof MatchMessages] ?? [TAKES_TEXT.has(key) ? '◆' : 77];
      out[key] = [(entry as (...values: unknown[]) => string)(...args)];
    } else out[key] = Object.values(entry);
  }
  return out;
}

const RENDERED = {
  en: render(MATCH_MESSAGES.en),
  'zh-HK': render(MATCH_MESSAGES['zh-HK']),
  'zh-Hans': render(MATCH_MESSAGES['zh-Hans']),
};

describe('match messages', () => {
  it.each(['zh-HK', 'zh-Hans'] as const)('%s leaves nothing in English', (locale) => {
    const english = Object.entries(RENDERED[locale]).flatMap(([key, texts]) =>
      texts
        .filter((text) => /[A-Za-z]{2,}/.test(text.replace(/Wi-Fi|WebGL2|Modern Mahjong/g, '')))
        .map((text) => `${key}: ${text}`),
    );
    expect(english).toEqual([]);
  });

  it.each(['zh-HK', 'zh-Hans'] as const)('%s keeps every value English shows', (locale) => {
    for (const [key, texts] of Object.entries(RENDERED.en)) {
      texts.forEach((text, i) => {
        const values = text.match(/◆|◇|77|88|99/g) ?? [];
        const translated = RENDERED[locale][key]?.[i] ?? '';
        for (const value of values) expect(translated, `${key} shows ${value}`).toContain(value);
      });
    }
  });

  it('never leaves an entry blank, apart from words one language does not need', () => {
    for (const rendered of Object.values(RENDERED)) {
      const blank = Object.entries(rendered).filter(([, texts]) => texts.some((t) => t === ''));
      const optional = new Set(['logWinTail', 'logCalled', 'logDeclared']);
      expect(blank.map(([key]) => key).filter((key) => !optional.has(key))).toEqual([]);
    }
  });

  it('numbers seats from 1', () => {
    expect(Object.values(MATCH_MESSAGES).map((m) => m.seat(0))).toEqual([
      'Seat 1',
      '座位 1',
      '座位 1',
    ]);
  });

  it('names a kong the way the claim buttons do', () => {
    const { en } = MATCH_MESSAGES;
    expect(en.declareGang(claimTermsFor('en', 'mandarin').gang)).toBe('Declare gang');
    expect(en.declareGang(claimTermsFor('en', 'cantonese').gang)).toBe('Declare kong');
    expect(en.promoteGang(claimTermsFor('en', 'cantonese').gang)).toBe('Promote kong');
  });

  it('counts one of a thing as one', () => {
    const { en } = MATCH_MESSAGES;
    expect(en.playerCount(1)).toBe('1 player');
    expect(en.botCount(1)).toBe('1 bot');
    expect(en.readyHandHint(1)).toBe('Ready hand — waiting on 1 tile. Tap for faan preview');
    expect(en.summaryTotals(4, 1, 1)).toBe('4 hands · 1 draw · 1 wind played');
    expect(en.sayTimeLeft(1)).toBe('1 second to decide.');
  });

  it('spells out seat winds in English seatBadge labels for screen readers', () => {
    const { en } = MATCH_MESSAGES;
    expect(
      (['E', 'S', 'W', 'N'] as const).map((wind) =>
        en.seatBadge({ name: 'Ann', wind, score: 120, isDealer: false, isActive: false }),
      ),
    ).toEqual([
      'Ann, East seat, 120 points',
      'Ann, South seat, 120 points',
      'Ann, West seat, 120 points',
      'Ann, North seat, 120 points',
    ]);
    expect(en.seatBadge({ name: 'Ann', wind: 'E', score: 0, isDealer: true, isActive: true })).toBe(
      'Ann, East seat, 0 points, dealer, active turn',
    );
  });
});

describe('the result card', () => {
  const { en, 'zh-HK': hk, 'zh-Hans': hans } = MATCH_MESSAGES;
  const selfDraw = { selfDraw: true, from: null };
  const offYou = { selfDraw: false, from: null };
  const offBot = { selfDraw: false, from: 'Amy' };

  it('words the win and the next dealer for each card in English', () => {
    expect([selfDraw, offYou, offBot].map((how) => en.wonBy(3, how, 'glass'))).toEqual([
      '3 faan · self-draw 自摸',
      '3 faan · ron from you',
      '3 faan · ron from Amy',
    ]);
    expect([selfDraw, offYou, offBot].map((how) => en.wonBy(3, how, 'paper'))).toEqual([
      '3 faan (self-draw 自摸)',
      '3 faan (from you)',
      '3 faan (from Amy)',
    ]);
    expect([en.nextDealer(null, 'glass'), en.nextDealer('Amy', 'paper')]).toEqual([
      'Next dealer · you',
      'Next dealer: Amy',
    ]);
  });

  it('says in Chinese who discarded the tile', () => {
    expect([selfDraw, offYou, offBot].map((how) => hk.wonBy(3, how, 'glass'))).toEqual([
      '3 番 · 自摸',
      '3 番 · 你出沖',
      '3 番 · Amy出沖',
    ]);
    expect(hans.wonBy(3, offBot, 'paper')).toBe('3 番 · Amy点炮');
  });

  it('sums a hand up for a spectator', () => {
    expect([true, false].map((drawn) => en.wonInBrief('Amy', 3, drawn))).toEqual([
      'Amy tsumo · 3 faan',
      'Amy ron · 3 faan',
    ]);
    expect(hk.wonInBrief('Amy', 3, false)).toBe('Amy食糊 · 3 番');
  });
});

describe('the game log', () => {
  it.each([
    ['zh-HK', '食糊', '暗槓'],
    ['zh-Hans', '和牌', '暗杠'],
  ] as const)('%s says what a player declared as one word', (locale, win, gang) => {
    const m = MATCH_MESSAGES[locale];
    const claims = claimTermsFor(locale, 'mandarin');
    expect(m.logDeclared + m.logClaim(claims.hu)).toBe(win);
    expect(m.logDeclared + m.logGang('concealed', claims.gang)).toBe(gang);
  });
});

describe('tile names', () => {
  it('names suits, winds and dragons in each language', () => {
    const six = { kind: 'suit', suit: 'man', rank: 6, copy: 0 } as const;
    const east = { kind: 'honor', honor: 'E', copy: 0 } as const;
    const green = { kind: 'honor', honor: 'F', copy: 0 } as const;
    expect([six, east, green].map((t) => tileName(t, 'en'))).toEqual([
      '6 man',
      'East wind',
      'Green dragon',
    ]);
    expect([six, east, green].map((t) => tileName(t, 'zh-HK'))).toEqual(['六萬', '東', '發']);
    expect([six, east, green].map((t) => tileName(t, 'zh-Hans'))).toEqual(['六万', '东', '发']);
    expect([six, east].map((t) => tileCode(t, 'en'))).toEqual(['6m', 'E']);
    expect([six, east].map((t) => tileCode(t, 'zh-HK'))).toEqual(['六萬', '東']);
  });
});
