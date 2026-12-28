import {
  analyzeOpeningHand,
  emptyState,
  type GameState,
  getTurnCoachingHint,
  parseHandNotation,
  type RuleConfig,
  reduce,
  simulateDiscardOutcome,
} from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { getMessages, LOCALE_OPTIONS } from '../../i18n';
import { formatCoachingBadge, formatCoachingSummary, formatOpeningPlan } from './coachingCopy';
import { buildOpeningPlanLine } from './coachingHelpers';

const LOCALES = LOCALE_OPTIONS.map((option) => option.value);
const CHINESE = LOCALES.filter((locale) => locale !== 'en');

function tiles(notation: string) {
  const parsed = parseHandNotation(notation);
  if (!parsed.ok) throw new Error(`bad test hand: ${notation}`);
  return parsed.concealed;
}

function openingState(notation: string, rules: Partial<RuleConfig> = {}): GameState {
  const dealt = reduce(emptyState(), { t: 'startHand', seed: 19, dealer: 0 }).state;
  return {
    ...dealt,
    rules: { ...dealt.rules, ...rules },
    hands: { ...dealt.hands, 0: tiles(notation) },
  };
}

/** After a discard, so 天糊, 地糊 and 人糊 no longer lift every wait over the minimum. */
function laterState(notation: string, rules: Partial<RuleConfig> = {}): GameState {
  const state = openingState(notation, rules);
  const discards = tiles('9m 9s');
  return { ...state, discards: { ...state.discards, 0: discards, 1: discards } };
}

const coach = { seat: 0, kind: 'discard' } as const;

const HANDS = {
  'flush-push': '1357899s EESWN 3m 7p',
  'yakuhai-speed': '1m 4m 7m 2p 5p 8p 3s 6s 9s ZZ SW N',
  'pinfu-flow': '2356m 3478p 45678s N',
  'seven-pairs': '1144m 5588p 99s 2s 6s 7m E',
  'all-triplets': '111m 555p 88s 2s 4p 7m 9p E N',
} as const;

describe('formatOpeningPlan', () => {
  it.each(Object.entries(HANDS))('has a line in every language for %s', (kind, notation) => {
    const state = openingState(notation);
    expect(analyzeOpeningHand(state.hands[0], { rules: state.rules }).recommendedPlan).toBe(kind);
    const lines = LOCALES.map((locale) => buildOpeningPlanLine(state, coach, locale));
    expect(new Set(lines).size).toBe(LOCALES.length);
    for (const line of lines) expect(line).toMatch(/\d/);
  });

  it('offers a flush as an alternative, because the fastest discard is often an honor', () => {
    const state = openingState(HANDS['flush-push']);
    const fastest = getTurnCoachingHint(state, 0).recommendedTiles;
    expect(fastest.some((tile) => tile.kind === 'honor')).toBe(true);
    expect(buildOpeningPlanLine(state, coach, 'en')).toMatch(/^Or go bigger: half flush in Bamboo/);
  });

  it('says nothing when no plan stands out', () => {
    const state = openingState('1m 4m 7m 2p 5p 8p 3s 6s 9s E S W N Z');
    const plan = analyzeOpeningHand(state.hands[0], { rules: state.rules });
    expect(plan.recommendedPlan).toBe('flexible-standard');
    expect(formatOpeningPlan(plan, state.rules, 'en')).toBeNull();
  });

  it('never promises more than the table cap', () => {
    expect(buildOpeningPlanLine(openingState(HANDS['flush-push']), coach, 'en')).toContain(
      '7 faan',
    );
    expect(
      buildOpeningPlanLine(openingState(HANDS['flush-push'], { faanMax: 5 }), coach, 'en'),
    ).toContain('5 faan');
  });

  it('plans for hands that can reach the minimum of the table', () => {
    const at = (kind: keyof typeof HANDS, faanMin: RuleConfig['faanMin']) =>
      LOCALES.map((locale) =>
        buildOpeningPlanLine(openingState(HANDS[kind], { faanMin }), coach, locale),
      );
    for (const line of at('yakuhai-speed', 3)) expect(line).toMatch(/3/);
    expect(at('yakuhai-speed', 3)[0]).toContain('Add a flush or all triplets');
    expect(at('yakuhai-speed', 1)[0]).toContain('quick win');
    expect(at('pinfu-flow', 3)[0]).toContain('draw the winning tile yourself');
    expect(at('pinfu-flow', 5)).toEqual(LOCALES.map(() => null));
  });

  it('goes away once the player is ready, discards or claims', () => {
    const state = openingState(HANDS['flush-push']);
    const [first, ...rest] = state.hands[0];
    const discarded = { ...state, discards: { ...state.discards, 0: [first!] } };
    const claimed: GameState = {
      ...state,
      melds: { ...state.melds, 0: [{ kind: 'peng', tiles: rest.slice(0, 3), from: 1 }] },
    };
    expect(buildOpeningPlanLine(discarded, coach, 'en')).toBeNull();
    expect(buildOpeningPlanLine(state, { seat: 0, kind: 'tenpai' }, 'en')).toBeNull();
    expect(buildOpeningPlanLine(claimed, coach, 'en')).toBeNull();
  });
});

describe('coaching summary and badge', () => {
  const discard = openingState(HANDS['pinfu-flow']);
  const tenpai = laterState('123m 456p 789s 11s 45m 9p');

  it('distinguishes useful unseen copies from wall draws and spells out the honors', () => {
    const dealt = openingState('9m 145568p 13579s EF');
    const state = {
      ...dealt,
      wall: dealt.wall.slice(0, 68),
      discards: { ...dealt.discards, 1: tiles('1m') },
    };
    const hint = getTurnCoachingHint(state, 0);
    expect(hint.ukeire).toBe(75);
    expect(hint.ukeire).toBeGreaterThan(state.wall.length);
    expect(formatCoachingBadge(hint, 'en')).toBe('4 to ready · 75 unseen');
    for (const discard of hint.recommendedTiles) {
      expect(simulateDiscardOutcome(state, 0, discard).totalImprovingCopies).toBe(hint.ukeire);
    }
    const honors = { ...hint, recommendedTiles: tiles('FE') };
    expect(formatCoachingSummary(honors, state.rules, 'en')).toBe(
      'Discard Green dragon or East wind to stay 4 steps from ready.',
    );
  });

  it('names the discard whose waits are shown when different discards tie', () => {
    const state = openingState('123456789m 2225p 5s');
    const hint = getTurnCoachingHint(state, 0);
    expect(hint.recommendedTiles).toHaveLength(2);
    expect(formatCoachingSummary(hint, state.rules, 'en')).toBe('Discard 5 pin. Wait for 5 sou.');
    expect(formatCoachingSummary(hint, state.rules, 'zh-HK')).toBe('打五筒即可叫糊，聽五索。');
  });

  it('excludes exhausted waits and distinguishes the table minimum from hand shape', () => {
    const hint = getTurnCoachingHint(tenpai, 0);
    const waits = hint.waits.map((w, i) => ({
      ...w,
      meetsFaanMin: i === 1,
      ronFaan: i === 1 ? 3 : 0,
      tsumoFaan: i === 1 ? 4 : 1,
    }));
    expect(formatCoachingBadge({ ...hint, waits }, 'en')).toBe('3 of 7 qualify');
    expect(formatCoachingSummary({ ...hint, waits }, { faanMin: 3 }, 'en')).toBe(
      'Discard 9 pin. Wait for 3 man.',
    );
    waits[1]!.remainingCopies = 0;
    expect(formatCoachingSummary({ ...hint, waits }, { faanMin: 3 }, 'en')).toBe(
      'After discarding 9 pin, no wait currently reaches 3 faan.',
    );
    waits[0]!.remainingCopies = 0;
    expect(formatCoachingSummary({ ...hint, waits }, { faanMin: 3 }, 'en')).toContain('All copies');
  });

  it('identifies when the only qualifying waits need a self-draw', () => {
    const state = openingState('123m456p789sZZ88p9p', { faanMin: 3 });
    const hint = getTurnCoachingHint(state, 0);
    expect(formatCoachingBadge(hint, 'en')).toBe('2 of 4 qualify');
    for (const locale of LOCALES) {
      expect(formatCoachingSummary(hint, state.rules, locale)).toContain(
        getMessages(locale).tenpaiSelfDrawOnly,
      );
    }
  });

  it('keeps the self-draw score when localizing the winning tile', () => {
    const state = openingState('123m 456p 789s 111s FF');
    const hint = getTurnCoachingHint(state, 0);
    expect(hint.kind).toBe('tsumo');
    expect(formatCoachingSummary(hint, state.rules, 'en')).toBe(
      `Win on Green dragon for ${hint.selfDrawFaan} faan.`,
    );
  });

  it('explains how far the discard is from ready and distinguishes unseen copies from the wall', () => {
    const hint = getTurnCoachingHint(discard, 0);
    expect(formatCoachingSummary(hint, discard.rules, 'en')).toContain('from ready');
    expect(formatCoachingBadge(hint, 'en')).toBe(
      `${hint.shanten} to ready · ${hint.ukeire} unseen`,
    );
  });

  it('names tiles and waits in Chinese', () => {
    const hint = getTurnCoachingHint(tenpai, 0);
    expect(hint.kind).toBe('tenpai');
    expect(formatCoachingSummary(hint, tenpai.rules, 'zh-HK')).toBe(
      '打九筒即可叫糊，聽六萬、三萬。',
    );
    expect(formatCoachingSummary(hint, tenpai.rules, 'zh-Hans')).toBe(
      '打九筒即可听牌，听六万、三万。',
    );
    expect(formatCoachingBadge(hint, 'zh-HK')).toBe(`叫糊 · ${hint.ukeire} 隻未見`);
  });

  it('warns in Chinese when no wait reaches the table minimum', () => {
    const ready = getTurnCoachingHint(tenpai, 0);
    const waits = ready.waits.map((wait) => ({ ...wait, meetsFaanMin: false }));
    const hint = { ...ready, waits };
    expect(formatCoachingSummary(hint, { faanMin: 5 }, 'zh-HK')).toContain('但未夠 5 番起糊');
    expect(formatCoachingSummary(hint, { faanMin: 5 }, 'zh-Hans')).toContain('但不够 5 番起和');
    expect(formatCoachingSummary(hint, { faanMin: 0 }, 'zh-HK')).not.toContain('番');
  });

  it('leaves no English words in the Chinese lines', () => {
    for (const locale of CHINESE) {
      for (const notation of [...Object.values(HANDS), '123m 456p 789s 11s 45m 9p']) {
        const state = openingState(notation);
        const hint = getTurnCoachingHint(state, 0);
        const text = [
          formatCoachingSummary(hint, state.rules, locale),
          formatCoachingBadge(hint, locale),
          buildOpeningPlanLine(state, coach, locale) ?? '',
        ].join('');
        expect(text).not.toMatch(/[A-Za-z]/);
      }
    }
  });
});
