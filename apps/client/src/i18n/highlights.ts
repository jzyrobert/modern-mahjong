import type {
  DecisionFacts,
  DecisionGrade,
  MatchHighlight,
  MatchHighlightFacts,
  Seat,
} from '@mahjong/game-logic';
import type { ClaimTerms, Locale } from './index';
import { patternName } from './patterns';
import { REPLAY_MESSAGES } from './replay';
import { tileCode } from './tiles';

type Facts<K extends MatchHighlightFacts['kind']> = Extract<MatchHighlightFacts, { kind: K }>;

interface Words {
  clutch: (pattern: string) => string;
  bigHand: (faan: number, limit: boolean) => string;
  drew: (name: string, tile: string) => string;
  won: (name: string, from: string, tile: string) => string;
  /** The hand's patterns when it has none. */
  noPatterns: string;
  worth: (faan: number, patterns: string, points: number) => string;
  race: (players: number) => string;
  raceDetail: (names: string, tiles: number) => string;
  fold: (flush: boolean) => string;
  threat: Record<Facts<'fold'>['threat'], string>;
  foldDetail: (move: {
    name: string;
    thrown: string;
    thrownDanger: number;
    kept: string;
    keptDanger: number;
    threat: string;
  }) => string;
  turningPoint: string;
  tenpaiPivot: string;
  discard: Record<
    Facts<'discard'>['mistake'],
    (move: { tile: string; best: string; shantenLost: number; liveWaits: number }) => string
  >;
  missedWin: (tile: string) => string;
  claim: (tile: string, chosen: string, best: string) => string;
  /** The two above without a verdict; `best` is empty when the move was the best one. */
  threw: (tile: string, best: string) => string;
  chose: (tile: string, chosen: string) => string;
}

const ZH_HK: Words = {
  clutch: (pattern) => `靠「${pattern}」食糊`,
  bigHand: (faan, limit) => (limit ? `爆棚！${faan} 番大牌` : `${faan} 番大牌`),
  drew: (name, tile) => `${name}自摸${tile}食糊`,
  won: (name, from, tile) => `${name}食${from}打出的${tile}`,
  noPatterns: '基本糊',
  worth: (faan, patterns, points) =>
    `，共 ${faan} 番（${patterns}）${points > 0 ? `，贏 ${points} 分` : ''}。`,
  race: (players) => `${players} 家同時叫糊`,
  raceDetail: (names, tiles) => `${names}同時叫糊，合共有 ${tiles} 隻食糊牌未見。`,
  fold: (flush) => (flush ? '避開做一色牌的對手' : '避開危險牌'),
  threat: { flush: '做一色牌威脅', critical: '高危的叫糊威脅', elevated: '叫糊威脅' },
  foldDetail: ({ name, thrown, thrownDanger, kept, keptDanger, threat }) =>
    `面對${threat}，${name}打出${thrown}（危險度 ${thrownDanger}），沒有冒險打${kept}（危險度 ${keptDanger}）。`,
  turningPoint: '全場轉折點',
  tenpaiPivot: '關鍵叫糊',
  discard: {
    'broke-tenpai': ({ tile, best }) => `打出${tile}，拆散了叫糊（最佳：${best}）`,
    'dead-wait': ({ tile }) => `打出${tile}，叫的牌已經全部現身`,
    'unscorable-tenpai': ({ tile }) => `打出${tile}後叫糊，但未達起糊番數`,
    slower: ({ tile, best, shantenLost }) =>
      `打出${tile}，向聽數增加 ${shantenLost}（最佳：${best}）`,
    none: ({ tile, liveWaits }) => `打出${tile}後叫糊，有 ${liveWaits} 隻食糊牌未見`,
  },
  missedWin: (tile) => `錯過了食${tile}的機會`,
  claim: (tile, chosen, best) => `對${tile}選了「${chosen}」，最佳是「${best}」`,
  threw: (tile, best) => `打出${tile}${best && `（最佳：${best}）`}`,
  chose: (tile, chosen) => `對${tile}選了「${chosen}」`,
};

const ZH_HANS: Words = {
  clutch: (pattern) => `靠“${pattern}”和牌`,
  bigHand: (faan, limit) => (limit ? `封顶！${faan} 番大牌` : `${faan} 番大牌`),
  drew: (name, tile) => `${name}自摸${tile}和牌`,
  won: (name, from, tile) => `${name}和了${from}打出的${tile}`,
  noPatterns: '基本和',
  worth: (faan, patterns, points) =>
    `，共 ${faan} 番（${patterns}）${points > 0 ? `，赢 ${points} 分` : ''}。`,
  race: (players) => `${players} 家同时听牌`,
  raceDetail: (names, tiles) => `${names}同时听牌，共有 ${tiles} 张和牌未见。`,
  fold: (flush) => (flush ? '避开做一色牌的对手' : '避开危险牌'),
  threat: { flush: '做一色牌威胁', critical: '高危的听牌威胁', elevated: '听牌威胁' },
  foldDetail: ({ name, thrown, thrownDanger, kept, keptDanger, threat }) =>
    `面对${threat}，${name}打出${thrown}（危险度 ${thrownDanger}），没有冒险打${kept}（危险度 ${keptDanger}）。`,
  turningPoint: '全场转折点',
  tenpaiPivot: '关键听牌',
  discard: {
    'broke-tenpai': ({ tile, best }) => `打出${tile}，拆散了听牌（最佳：${best}）`,
    'dead-wait': ({ tile }) => `打出${tile}，听的牌已经全部现身`,
    'unscorable-tenpai': ({ tile }) => `打出${tile}后听牌，但未达起和番数`,
    slower: ({ tile, best, shantenLost }) =>
      `打出${tile}，向听数增加 ${shantenLost}（最佳：${best}）`,
    none: ({ tile, liveWaits }) => `打出${tile}后听牌，有 ${liveWaits} 张和牌未见`,
  },
  missedWin: (tile) => `错过了和${tile}的机会`,
  claim: (tile, chosen, best) => `对${tile}选了“${chosen}”，最佳是“${best}”`,
  threw: (tile, best) => `打出${tile}${best && `（最佳：${best}）`}`,
  chose: (tile, chosen) => `对${tile}选了“${chosen}”`,
};

/** A replay highlight's two lines in the user's language. The engine words the English ones. */
export function highlightText(
  highlight: Pick<MatchHighlight, 'seat' | 'headline' | 'detail' | 'facts'>,
  locale: Locale,
  claims: ClaimTerms,
  nameFor: (seat: Seat) => string,
): { headline: string; detail: string } {
  if (locale === 'en') return highlight;
  const words = locale === 'zh-HK' ? ZH_HK : ZH_HANS;
  const { facts } = highlight;
  const name = nameFor(highlight.seat);
  switch (facts.kind) {
    case 'win': {
      const tile = tileCode(facts.tile, locale);
      const patterns = facts.topPatterns
        .map((p) => `${patternName(p.name, locale)} ${p.faan} 番`)
        .join('、');
      const how = facts.selfDraw
        ? words.drew(name, tile)
        : words.won(name, nameFor(facts.from), tile);
      return {
        headline: facts.clutchPattern
          ? words.clutch(patternName(facts.clutchPattern, locale))
          : words.bigHand(facts.faan, facts.limit),
        detail: how + words.worth(facts.faan, patterns || words.noPatterns, facts.scoreSwing),
      };
    }
    case 'tenpai-race':
      return {
        headline: words.race(facts.seats.length),
        detail: words.raceDetail(facts.seats.map(nameFor).join('、'), facts.liveWaits),
      };
    case 'fold':
      return {
        headline: words.fold(facts.threat === 'flush'),
        detail: words.foldDetail({
          name,
          thrown: tileCode(facts.discarded, locale),
          thrownDanger: facts.discardedDanger,
          kept: tileCode(facts.avoided, locale),
          keptDanger: facts.avoidedDanger,
          threat: `${nameFor(facts.threatSeat)}的${words.threat[facts.threat]}`,
        }),
      };
    case 'discard':
    case 'claim':
      return {
        headline:
          facts.kind === 'discard' && facts.mistake === 'none'
            ? words.tenpaiPivot
            : words.turningPoint,
        detail: `${name}：${momentText({ summary: '', facts }, locale, claims)}。`,
      };
  }
}

/** A key moment in one line; `summary` is the engine's English. */
export function momentText(
  { summary, facts }: { summary: string; facts: DecisionFacts },
  locale: Locale,
  claims: ClaimTerms,
): string {
  if (locale === 'en') return summary;
  const words = locale === 'zh-HK' ? ZH_HK : ZH_HANS;
  const tile = tileCode(facts.tile, locale);
  if (facts.kind === 'claim') {
    return facts.missedWin
      ? words.missedWin(tile)
      : words.claim(tile, claims[facts.chosen].label, claims[facts.best].label);
  }
  return words.discard[facts.mistake]({
    tile,
    best: tileCode(facts.best, locale),
    shantenLost: facts.shantenLost,
    liveWaits: facts.liveWaits,
  });
}

/** What a tick on the replay timeline marks; `label` is the engine's English. */
export function markerText(
  { label, grade, facts }: { label: string; grade: DecisionGrade; facts: DecisionFacts },
  locale: Locale,
  claims: ClaimTerms,
): string {
  if (locale === 'en') return label;
  const words = locale === 'zh-HK' ? ZH_HK : ZH_HANS;
  const tile = tileCode(facts.tile, locale);
  const optimal = grade === 'optimal';
  const said =
    facts.kind === 'discard'
      ? words.threw(tile, optimal ? '' : tileCode(facts.best, locale))
      : optimal
        ? words.chose(tile, claims[facts.chosen].label)
        : words.claim(tile, claims[facts.chosen].label, claims[facts.best].label);
  return `${REPLAY_MESSAGES[locale].grade[grade]}：${said}`;
}
