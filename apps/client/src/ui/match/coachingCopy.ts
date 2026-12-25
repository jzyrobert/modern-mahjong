import {
  type OpeningHandPlan,
  type RuleConfig,
  type Suit,
  type Tile,
  type TurnCoachingHint,
  faanCapOf,
  tileLabel,
} from '@mahjong/game-logic';
import { type Locale, type MessageCatalog, getMessages } from '../../i18n';
import { faceName } from '../learn/faces';

type PlanCopyKind =
  | 'full-flush'
  | 'half-flush'
  | 'yakuhai-plus'
  | 'pinfu-concealed'
  | Exclude<OpeningHandPlan['recommendedPlan'], 'flush-push' | 'flexible-standard'>;

/** What the solo coach says, wherever the sentence has a value inside it. */
interface CoachingCopy {
  tile(tile: Tile): string;
  or: string;
  tsumoBadge: string;
  tenpaiBadge(live: number): string;
  shantenBadge(shanten: number, live: number): string;
  /** Absent in English, where the engine's own summary is used. */
  summary?: {
    win(tile: string): string;
    ready(discard: string, waits: string): string;
    belowMinimum(faanMin: number): string;
    improve(discard: string, shanten: number): string;
  };
  /** `value` is the flush suit or the value honors; other plans ignore it.
   *  `yakuhai-plus` and `pinfu-concealed` are for tables with a minimum of
   *  3 faan or more, where a quick, cheap hand can't win. */
  plans: Record<PlanCopyKind, (faan: number, value: string, faanMin: number) => string>;
}

const RANKS = '一二三四五六七八九';
const HONOR_ORDER = 'ESWNZFB';

function chineseTileName(suits: Record<Suit, string>, honors: string): (tile: Tile) => string {
  return (tile) =>
    tile.kind === 'suit'
      ? `${RANKS[tile.rank - 1]}${suits[tile.suit]}`
      : honors[HONOR_ORDER.indexOf(tile.honor)]!;
}

const COPY: Record<Locale, CoachingCopy> = {
  en: {
    tile: (tile) => (tile.kind === 'honor' ? faceName(tile.honor) : tileLabel(tile)),
    or: ' or ',
    tsumoBadge: 'TSUMO',
    tenpaiBadge: (live) => `Tenpai · ${live} live`,
    shantenBadge: (shanten, live) => `${shanten}-shanten · ${live} live`,
    plans: {
      'full-flush': (faan, suit) =>
        `Or go bigger: full flush in ${suit}, up to about ${faan} faan. Let go of the other suits first.`,
      'half-flush': (faan, suit) =>
        `Or go bigger: half flush in ${suit}, up to about ${faan} faan. Let go of the other suits first and keep your honors.`,
      'seven-pairs': (faan) =>
        `Opening plan: seven pairs, up to about ${faan} faan. Keep every pair and claim nothing.`,
      'yakuhai-speed': (faan, honors) =>
        `Opening plan: a quick win with ${honors}, up to about ${faan} faan. Keep them together, and claim a third if you need one.`,
      'yakuhai-plus': (faan, honors, faanMin) =>
        `Opening plan: build on ${honors}, up to about ${faan} faan. Add a flush or all triplets, because honors alone rarely reach ${faanMin} faan.`,
      'pinfu-flow': (faan) =>
        `Opening plan: all sequences, up to about ${faan} faan. Let go of lone honors and end tiles first.`,
      'pinfu-concealed': (faan, _, faanMin) =>
        `Opening plan: all sequences, up to about ${faan} faan. Claim nothing: to reach ${faanMin} faan you will probably have to draw the winning tile yourself.`,
      'all-triplets': (faan) =>
        `Opening plan: all triplets, up to about ${faan} faan. Keep your pairs and claim a third tile when you can.`,
    },
  },
  'zh-HK': {
    tile: chineseTileName({ man: '萬', pin: '筒', sou: '索' }, '東南西北中發白'),
    or: '或',
    tsumoBadge: '自摸',
    tenpaiBadge: (live) => `叫糊 · 餘 ${live} 張`,
    shantenBadge: (shanten, live) => `${shanten} 向聽 · 有效牌 ${live} 張`,
    summary: {
      win: (tile) => `摸到${tile}，可以食糊！`,
      ready: (discard, waits) => `打${discard}即可叫糊，聽${waits}。`,
      belowMinimum: (faanMin) => `但未夠 ${faanMin} 番起糊。`,
      improve: (discard, shanten) => `打${discard}，保持 ${shanten} 向聽。`,
    },
    plans: {
      'full-flush': (faan, suit) => `想做大牌：${suit}清一色，最多約 ${faan} 番。先打其他花色。`,
      'half-flush': (faan, suit) =>
        `想做大牌：${suit}混一色，最多約 ${faan} 番。先打其他花色，留住番子。`,
      'seven-pairs': (faan) => `開局方向：七對子，最多約 ${faan} 番。留住所有對子，不要吃碰。`,
      'yakuhai-speed': (faan, honors) =>
        `開局方向：靠${honors}快攻，最多約 ${faan} 番。不要拆開，未夠三張就碰。`,
      'yakuhai-plus': (faan, honors, faanMin) =>
        `開局方向：以${honors}做底，最多約 ${faan} 番。單靠番子難夠 ${faanMin} 番，要加埋一色或對對糊。`,
      'pinfu-flow': (faan) => `開局方向：平糊，最多約 ${faan} 番。先打孤張番子和么九牌。`,
      'pinfu-concealed': (faan, _, faanMin) =>
        `開局方向：平糊，最多約 ${faan} 番。不要吃碰，多數要自摸才夠 ${faanMin} 番。`,
      'all-triplets': (faan) => `開局方向：對對糊，最多約 ${faan} 番。留住對子，有得碰就碰。`,
    },
  },
  'zh-Hans': {
    tile: chineseTileName({ man: '万', pin: '筒', sou: '索' }, '东南西北中发白'),
    or: '或',
    tsumoBadge: '自摸',
    tenpaiBadge: (live) => `听牌 · 余 ${live} 张`,
    shantenBadge: (shanten, live) => `${shanten} 向听 · 有效牌 ${live} 张`,
    summary: {
      win: (tile) => `摸到${tile}，可以和牌！`,
      ready: (discard, waits) => `打${discard}即可听牌，听${waits}。`,
      belowMinimum: (faanMin) => `但不够 ${faanMin} 番起和。`,
      improve: (discard, shanten) => `打${discard}，保持 ${shanten} 向听。`,
    },
    plans: {
      'full-flush': (faan, suit) => `想做大牌：${suit}清一色，最多约 ${faan} 番。先打其他花色。`,
      'half-flush': (faan, suit) =>
        `想做大牌：${suit}混一色，最多约 ${faan} 番。先打其他花色，留住字牌。`,
      'seven-pairs': (faan) => `开局方向：七对子，最多约 ${faan} 番。留住所有对子，不要吃碰。`,
      'yakuhai-speed': (faan, honors) =>
        `开局方向：靠${honors}快攻，最多约 ${faan} 番。不要拆开，不够三张就碰。`,
      'yakuhai-plus': (faan, honors, faanMin) =>
        `开局方向：以${honors}打底，最多约 ${faan} 番。单靠字牌难够 ${faanMin} 番，要加上一色或对对和。`,
      'pinfu-flow': (faan) => `开局方向：平和，最多约 ${faan} 番。先打孤张字牌和幺九牌。`,
      'pinfu-concealed': (faan, _, faanMin) =>
        `开局方向：平和，最多约 ${faan} 番。不要吃碰，多半要自摸才够 ${faanMin} 番。`,
      'all-triplets': (faan) => `开局方向：对对和，最多约 ${faan} 番。留住对子，能碰就碰。`,
    },
  },
};

const SUIT_MESSAGE = {
  man: 'tilesFamilyMan',
  pin: 'tilesFamilyPin',
  sou: 'tilesFamilySou',
} as const satisfies Record<Suit, keyof MessageCatalog>;

export function formatCoachingBadge(hint: TurnCoachingHint, locale: Locale): string {
  const copy = COPY[locale];
  if (hint.kind === 'tsumo') return copy.tsumoBadge;
  return hint.shanten === 0
    ? copy.tenpaiBadge(hint.ukeire)
    : copy.shantenBadge(hint.shanten, hint.ukeire);
}

export function formatCoachingSummary(
  hint: TurnCoachingHint,
  { faanMin }: Pick<RuleConfig, 'faanMin'>,
  locale: Locale,
): string {
  const { summary, tile, or } = COPY[locale];
  if (!summary) return hint.summary;
  const discard = hint.recommendedTiles.slice(0, 2).map(tile).join(or);
  switch (hint.kind) {
    case 'tsumo':
      return summary.win(discard);
    case 'discard':
      return summary.improve(discard, hint.shanten);
    case 'tenpai': {
      const waits = hint.waits.slice(0, 4).map((wait) => tile(wait.face));
      const scores = faanMin === 0 || hint.waits.some((wait) => wait.meetsFaanMin);
      return (
        summary.ready(discard, waits.join('、')) + (scores ? '' : summary.belowMinimum(faanMin))
      );
    }
    case 'wait':
      return hint.summary;
  }
}

/**
 * One line of strategy for a fresh hand, or `null` when no plan stands out or
 * the best one could not reach the table's minimum.
 *
 * The coach's recommended discard is the fastest one. For a flush that is
 * usually an honor the plan wants to keep, so a flush is worded as the bigger,
 * slower alternative. The other plans agree with the recommended discard.
 */
export function formatOpeningPlan(
  plan: OpeningHandPlan,
  rules: Pick<RuleConfig, 'faanMin' | 'faanMax'>,
  locale: Locale,
): string | null {
  const { plans, tile, or } = COPY[locale];
  const { faanMin } = rules;
  const faan = Math.min(plan.estimatedFaanCeiling, faanCapOf(rules) ?? Number.POSITIVE_INFINITY);
  if (faan < faanMin) return null;
  switch (plan.recommendedPlan) {
    case 'flexible-standard':
      return null;
    case 'flush-push': {
      if (!plan.dominantSuit) return null;
      const suit = getMessages(locale)[SUIT_MESSAGE[plan.dominantSuit]];
      return plans[plan.honorCount === 0 ? 'full-flush' : 'half-flush'](faan, suit, faanMin);
    }
    case 'pinfu-flow':
      return plans[faanMin >= 3 ? 'pinfu-concealed' : 'pinfu-flow'](faan, '', faanMin);
    case 'yakuhai-speed': {
      const honors = plan.yakuhaiPairs.map((honor) => tile({ kind: 'honor', honor, copy: 0 }));
      return plans[faanMin >= 3 ? 'yakuhai-plus' : 'yakuhai-speed'](faan, honors.join(or), faanMin);
    }
    default:
      return plans[plan.recommendedPlan](faan, '', faanMin);
  }
}
