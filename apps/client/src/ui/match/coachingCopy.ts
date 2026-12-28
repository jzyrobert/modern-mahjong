import {
  faanCapOf,
  type OpeningHandPlan,
  type RuleConfig,
  type Suit,
  type Tile,
  type TurnCoachingHint,
} from '@mahjong/game-logic';
import { getMessages, type Locale, type MessageCatalog } from '../../i18n';
import { tileName } from '../../i18n/tiles';
import { waitLimitLabel } from './tenpaiPreviewHelpers';

type PlanCopyKind =
  | 'full-flush'
  | 'half-flush'
  | 'yakuhai-plus'
  | 'pinfu-concealed'
  | Exclude<OpeningHandPlan['recommendedPlan'], 'flush-push' | 'flexible-standard'>;

/** What the solo coach says, wherever the sentence has a value inside it. */
interface CoachingCopy {
  or: string;
  tsumoBadge: string;
  tenpaiBadge(live: number): string;
  qualifyingBadge(n: number, total: number): string;
  shantenBadge(shanten: number, live: number): string;
  summary: {
    win(tile: string, faan?: number): string;
    ready(discard: string, waits: string): string;
    exhausted(discard: string): string;
    belowMinimum(discard: string, faanMin: number): string;
    improve(discard: string, shanten: number): string;
  };
  /** `value` is the flush suit or the value honors; other plans ignore it.
   *  `yakuhai-plus` and `pinfu-concealed` are for tables with a minimum of
   *  3 faan or more, where a quick, cheap hand can't win. */
  plans: Record<PlanCopyKind, (faan: number, value: string, faanMin: number) => string>;
}

const COPY: Record<Locale, CoachingCopy> = {
  en: {
    or: ' or ',
    tsumoBadge: 'Self-draw',
    tenpaiBadge: (live) => `Ready · ${live} unseen`,
    qualifyingBadge: (n, total) => `${n} of ${total} qualify`,
    shantenBadge: (shanten, live) => `${shanten} to ready · ${live} unseen`,
    summary: {
      win: (tile, faan) => `Win on ${tile}${faan === undefined ? '' : ` for ${faan} faan`}.`,
      ready: (discard, waits) => `Discard ${discard}. Wait for ${waits}.`,
      exhausted: (discard) => `Discard ${discard}. All copies of the tiles you need are visible.`,
      belowMinimum: (discard, n) =>
        `After discarding ${discard}, no wait currently reaches ${n} faan.`,
      improve: (discard, steps) =>
        `Discard ${discard} to stay ${steps} ${steps === 1 ? 'step' : 'steps'} from ready.`,
    },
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
    or: '或',
    tsumoBadge: '自摸',
    tenpaiBadge: (live) => `叫糊 · ${live} 隻未見`,
    qualifyingBadge: (n, total) => `${n}/${total} 隻夠番`,
    shantenBadge: (shanten, live) => `${shanten} 向聽 · ${live} 隻未見`,
    summary: {
      win: (tile, faan) => `摸到${tile}，可以食糊${faan === undefined ? '' : `（${faan} 番）`}！`,
      ready: (discard, waits) => `打${discard}即可叫糊，聽${waits}。`,
      exhausted: (discard) => `打${discard}後，所聽的牌已全部見晒。`,
      belowMinimum: (discard, n) => `打${discard}可叫糊，但未夠 ${n} 番起糊。`,
      improve: (discard, shanten) => `打${discard}，保持 ${shanten} 向聽。`,
    },
    plans: {
      'full-flush': (faan, suit) =>
        `想做大牌，可試${suit}清一色，最多約 ${faan} 番。先打其他花色。`,
      'half-flush': (faan, suit) =>
        `想做大牌，可試${suit}混一色，最多約 ${faan} 番。先打其他花色，留住字牌。`,
      'seven-pairs': (faan) =>
        `開局可考慮七對子，最多約 ${faan} 番。留住所有對子，不要上牌或碰牌。`,
      'yakuhai-speed': (faan, honors) =>
        `開局靠${honors}快攻，最多約 ${faan} 番。不要拆開，未夠三隻就碰。`,
      'yakuhai-plus': (faan, honors, faanMin) =>
        `開局以${honors}做底，最多約 ${faan} 番。單靠字牌難夠 ${faanMin} 番，要加埋一色或對對糊。`,
      'pinfu-flow': (faan) => `開局可考慮平糊，最多約 ${faan} 番。先打孤張字牌和么九牌。`,
      'pinfu-concealed': (faan, _, faanMin) =>
        `開局可考慮平糊，最多約 ${faan} 番。不要上牌或碰牌，多數要自摸才夠 ${faanMin} 番。`,
      'all-triplets': (faan) => `開局可考慮對對糊，最多約 ${faan} 番。留住對子，有得碰就碰。`,
    },
  },
  'zh-Hans': {
    or: '或',
    tsumoBadge: '自摸',
    tenpaiBadge: (live) => `听牌 · ${live} 张未见`,
    qualifyingBadge: (n, total) => `${n}/${total} 张够番`,
    shantenBadge: (shanten, live) => `${shanten} 向听 · ${live} 张未见`,
    summary: {
      win: (tile, faan) => `摸到${tile}，可以和牌${faan === undefined ? '' : `（${faan} 番）`}！`,
      ready: (discard, waits) => `打${discard}即可听牌，听${waits}。`,
      exhausted: (discard) => `打${discard}后，所听的牌已全部可见。`,
      belowMinimum: (discard, n) => `打${discard}可听牌，但不够 ${n} 番起和。`,
      improve: (discard, shanten) => `打${discard}，保持 ${shanten} 向听。`,
    },
    plans: {
      'full-flush': (faan, suit) =>
        `想做大牌，可试${suit}清一色，最多约 ${faan} 番。先打其他花色。`,
      'half-flush': (faan, suit) =>
        `想做${suit}混一色，最多约 ${faan} 番。先打其他花色，留住字牌。`,
      'seven-pairs': (faan) =>
        `开局可考虑七对子，最多约 ${faan} 番。留住所有对子，不要吃牌或碰牌。`,
      'yakuhai-speed': (faan, honors) =>
        `开局靠${honors}快攻，最多约 ${faan} 番。不要拆开，不够三张就碰。`,
      'yakuhai-plus': (faan, honors, faanMin) =>
        `开局以${honors}打底，最多约 ${faan} 番。单靠字牌难够 ${faanMin} 番，要加上一色或对对和。`,
      'pinfu-flow': (faan) => `开局可考虑平和，最多约 ${faan} 番。先打孤张字牌和幺九牌。`,
      'pinfu-concealed': (faan, _, faanMin) =>
        `开局可考虑平和，最多约 ${faan} 番。不要吃牌或碰牌，多半要自摸才够 ${faanMin} 番。`,
      'all-triplets': (faan) => `开局可考虑对对和，最多约 ${faan} 番。留住对子，能碰就碰。`,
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
  if (hint.kind === 'tenpai') {
    const eligible = hint.waits.reduce((n, w) => n + (w.meetsFaanMin ? w.remainingCopies : 0), 0);
    if (eligible < hint.ukeire) return copy.qualifyingBadge(eligible, hint.ukeire);
  }
  return hint.shanten === 0
    ? copy.tenpaiBadge(hint.ukeire)
    : copy.shantenBadge(hint.shanten, hint.ukeire);
}

export function formatCoachingSummary(
  hint: TurnCoachingHint,
  { faanMin }: Pick<RuleConfig, 'faanMin'>,
  locale: Locale,
): string {
  const { summary, or } = COPY[locale];
  const tile = (t: Tile) => tileName(t, locale);
  // Waits belong to the first discard. A tie on unseen copies can wait on different faces.
  const discard = hint.recommendedTiles
    .slice(0, hint.kind === 'tenpai' ? 1 : 2)
    .map(tile)
    .join(or);
  switch (hint.kind) {
    case 'tsumo':
      return summary.win(discard, hint.selfDrawFaan);
    case 'discard':
      return summary.improve(discard, hint.shanten);
    case 'tenpai': {
      const unseen = hint.waits.filter((wait) => wait.remainingCopies > 0);
      if (!unseen.length) return summary.exhausted(discard);
      const qualifying = unseen.filter((wait) => faanMin === 0 || wait.meetsFaanMin);
      if (!qualifying.length) return summary.belowMinimum(discard, faanMin);
      const names = qualifying.slice(0, 4).map((wait) => tile(wait.face));
      if (qualifying.length > names.length) names.push(`+${qualifying.length - names.length}`);
      const waits = names.join(locale === 'en' ? (names.length === 2 ? or : ', ') : '、');
      const action = summary.ready(discard, waits);
      const limit = waitLimitLabel(qualifying, faanMin, getMessages(locale));
      return limit ? action + (locale === 'en' ? ` ${limit}.` : `${limit}。`) : action;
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
  const { plans, or } = COPY[locale];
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
      const honors = plan.yakuhaiPairs.map((honor) =>
        tileName({ kind: 'honor', honor, copy: 0 }, locale),
      );
      return plans[faanMin >= 3 ? 'yakuhai-plus' : 'yakuhai-speed'](faan, honors.join(or), faanMin);
    }
    default:
      return plans[plan.recommendedPlan](faan, '', faanMin);
  }
}
