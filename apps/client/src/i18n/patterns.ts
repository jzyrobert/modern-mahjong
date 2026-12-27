import type { Honor, MeldKind, ScoringRule, ScoringRuleCategory } from '@mahjong/game-logic';
import type { Locale } from './index';
import { tileName } from './tiles';

/** A scoring pattern in one language. Names and texts are keyed by the engine's own pattern name. */
interface PatternText {
  name: string;
  description: string;
  /** Caption under the example hand. */
  note?: string;
}

const ZH_HK: Record<string, PatternText> = {
  自摸: {
    name: '自摸',
    description: '靠自己摸到最後一隻牌食糊，而不是食別人打出的牌。',
    note: '從牌牆摸到。',
  },
  門前清: {
    name: '門前清',
    description: '沒有吃、碰、明槓或加槓，開暗槓亦算門前清。自摸或食別人打出的牌都計算。',
  },
  槓上開花: {
    name: '槓上開花',
    description: '開槓後補牌，剛好摸到食糊的牌。連開兩次或以上槓時改計槓上槓。',
    note: '開槓後從牌牆尾補回來。',
  },
  槓上槓: {
    name: '槓上槓',
    description: '連開兩次或以上槓，中間沒有打過牌，再用最後一次補回來的牌食糊。',
    note: '連開兩次或以上槓，最後一次補牌時食糊。',
  },
  海底撈月: {
    name: '海底撈月',
    description: '摸到牌牆最後一隻牌食糊，或者在牌牆空後食別人打出的牌，不包括槓上補牌及搶槓。',
    note: '摸走這隻之後，牌牆已經空了。',
  },
  搶槓: {
    name: '搶槓',
    description: '別人將碰牌加成槓時，搶那第四隻牌食糊。只有碰後加成的槓才可以搶。',
    note: '別人加槓五筒時搶過來，湊成四五六筒。',
  },
  平和: {
    name: '平糊',
    description: '四組順子加一對眼，而那對眼不是三元牌、圈風或門風。',
  },
  混一色: {
    name: '混一色',
    description: '只有一種花色加上字牌，沒有另外兩種花色。',
  },
  清一色: {
    name: '清一色',
    description: '全部牌都是同一種花色，沒有字牌，也沒有其他花色。已計九蓮寶燈時不再另計。',
  },
  九蓮寶燈: {
    name: '九蓮寶燈',
    description:
      '門前清，集齊同一花色的 1112345678999，再加任何一隻同花色的牌，並取代清一色。這是最罕有的牌型之一。',
  },
  混么九: {
    name: '混么九',
    description: '全部牌都是一、九或字牌，而且最少有一隻一或九及一款字牌。',
  },
  全帶么: {
    name: '全帶么',
    description:
      '一般牌型中，每組牌（包括 123 和 789 順子）和眼都帶有一、九或字牌。已計混么九、清么九或字一色時不再另計。',
  },
  清么九: {
    name: '清么九',
    description: '全部牌都是一和九，沒有字牌，也沒有二至八。',
  },
  字一色: {
    name: '字一色',
    description: '全部牌都是風牌或三元牌，沒有萬、筒、索。',
  },
  三元牌: {
    name: '三元牌',
    description: '中、發或白的刻子（或槓）。每組各計一次，並可與大三元、小三元疊加。',
  },
  小三元: {
    name: '小三元',
    description: '兩組三元牌刻子或槓，加第三款三元牌做眼。每組刻子或槓另計 1 番，合共 7 番。',
  },
  大三元: {
    name: '大三元',
    description: '中、發、白三組刻子或槓齊全。每組另計 1 番，合共 11 番。',
  },
  圈風: {
    name: '圈風',
    description: '當圈風牌的刻子。如果同時是你的門風，兩項都計算。',
    note: '當圈是東風圈。',
  },
  門風: {
    name: '門風',
    description: '你自己門風牌的刻子。如果同時是圈風，兩項都計算（共 2 番）。',
    note: '食糊的一家坐南位。',
  },
  小四喜: {
    name: '小四喜',
    description: '三組風牌刻子或槓，加第四款風牌做眼。圈風和門風仍另計。',
  },
  大四喜: {
    name: '大四喜',
    description: '東、南、西、北四組刻子或槓齊全，加任何一對眼。圈風和門風仍另計。',
  },
  對對和: {
    name: '對對糊',
    description:
      '四組刻子（或槓）加一對眼，沒有順子。已計混么九、清么九、字一色、四槓子或四暗刻時不再另計。',
  },
  七對子: {
    name: '七對子',
    description: '門前清，七個不同的對子，代替四組牌加一對眼。',
  },
  十三幺: {
    name: '十三幺',
    description:
      '一萬、九萬、一筒、九筒、一索、九索，加東、南、西、北、中、發、白，每款一隻，其中一款成對。',
    note: '同時聽十三款牌，摸到哪款，哪款就成對。',
  },
  四暗刻: {
    name: '四暗刻',
    description:
      '四組暗刻或暗槓加一對眼，沒有吃、碰、明槓或加槓。食別人打出的牌時，那隻牌必須用來做眼，否則不計四暗刻，改計對對糊或其他取代牌型，開啟擴展番種時仍計三暗刻。',
    note: '自摸食糊，所以四組刻子都是暗刻。',
  },
  三暗刻: {
    name: '三暗刻',
    description: '一般牌型中有三組暗刻或暗槓，不與四暗刻疊加。需要開啟擴展番種。',
    note: '擴展番種。',
  },
  一條龍: {
    name: '一條龍',
    description: '同一花色的 123、456、789 三組順子齊全。需要開啟擴展番種。',
    note: '擴展番種。',
  },
  全求人: {
    name: '全求人',
    description:
      '四組牌全部靠吃、碰、明槓或加槓組成，不可有暗槓，最後食別人打出的牌做眼。需要開啟擴展番種。',
    note: '擴展番種，食別人打出的牌。',
  },
  無字: {
    name: '無字',
    description: '全部牌都是萬、筒、索，沒有風牌和三元牌。需要開啟擴展番種。',
    note: '擴展番種。',
  },
  四槓子: {
    name: '四槓子',
    description: '四組槓（暗槓、明槓或加槓都可以）加一對眼。',
  },
  天糊: {
    name: '天糊',
    description: '莊家起手的十四隻牌已經食糊，之前沒有人打過牌、吃、碰或開槓。',
  },
  地糊: {
    name: '地糊',
    description: '閒家食莊家打出的第一隻牌，之前沒有人吃、碰或開槓。',
  },
  人糊: {
    name: '人糊',
    description: '閒家第一次摸牌就食糊，之前自己未打過牌，也沒有人吃、碰或開槓。',
  },
};

const ZH_HANS: Record<string, PatternText> = {
  自摸: {
    name: '自摸',
    description: '靠自己摸到最后一张牌和牌，而不是靠别人打出的牌。',
    note: '从牌墙摸到。',
  },
  門前清: {
    name: '门前清',
    description: '没有吃、碰、明杠或加杠，开暗杠也算门前清。自摸或点炮和牌都计算。',
  },
  槓上開花: {
    name: '杠上开花',
    description: '开杠后补牌，刚好摸到和牌的那张。连开两次或以上杠时改计杠上杠。',
    note: '开杠后从牌墙尾补回来。',
  },
  槓上槓: {
    name: '杠上杠',
    description: '连开两次或以上杠，中间没有打过牌，再用最后一次补回来的牌和牌。',
    note: '连开两次或以上杠，最后一次补牌时和牌。',
  },
  海底撈月: {
    name: '海底捞月',
    description: '摸到牌墙最后一张牌和牌，或者在牌墙空后靠别人打出的牌和牌，不包括杠上补牌及抢杠。',
    note: '摸走这张之后，牌墙已经空了。',
  },
  搶槓: {
    name: '抢杠',
    description: '别人把碰牌加成杠时，抢那第四张牌和牌。只有碰后加成的杠才可以抢。',
    note: '别人加杠五筒时抢过来，凑成四五六筒。',
  },
  平和: {
    name: '平和',
    description: '四组顺子加一对将，而那对将不是三元牌、圈风或门风。',
  },
  混一色: {
    name: '混一色',
    description: '只有一种花色加上字牌，没有另外两种花色。',
  },
  清一色: {
    name: '清一色',
    description: '全部牌都是同一种花色，没有字牌，也没有其他花色。已计九莲宝灯时不再另计。',
  },
  九蓮寶燈: {
    name: '九莲宝灯',
    description:
      '门前清，集齐同一花色的 1112345678999，再加任意一张同花色的牌，并取代清一色。这是最罕见的牌型之一。',
  },
  混么九: {
    name: '混幺九',
    description: '全部牌都是一、九或字牌，而且至少有一张一或九及一种字牌。',
  },
  全帶么: {
    name: '全带幺',
    description:
      '标准牌型中，每组牌（包括 123 和 789 顺子）和将都带有一、九或字牌。已计混幺九、清幺九或字一色时不再另计。',
  },
  清么九: {
    name: '清幺九',
    description: '全部牌都是一和九，没有字牌，也没有二至八。',
  },
  字一色: {
    name: '字一色',
    description: '全部牌都是风牌或三元牌，没有万、筒、索。',
  },
  三元牌: {
    name: '三元牌',
    description: '中、发或白的刻子（或杠）。每组各计一次，并可与大三元、小三元叠加。',
  },
  小三元: {
    name: '小三元',
    description: '两组三元牌刻子或杠，加第三种三元牌做将。每组刻子或杠另计 1 番，合共 7 番。',
  },
  大三元: {
    name: '大三元',
    description: '中、发、白三组刻子或杠齐全。每组另计 1 番，合共 11 番。',
  },
  圈風: {
    name: '圈风',
    description: '当圈风牌的刻子。如果同时是你的门风，两项都计算。',
    note: '当圈是东风圈。',
  },
  門風: {
    name: '门风',
    description: '你自己门风牌的刻子。如果同时是圈风，两项都计算（共 2 番）。',
    note: '和牌的一家坐南位。',
  },
  小四喜: {
    name: '小四喜',
    description: '三组风牌刻子或杠，加第四种风牌做将。圈风和门风仍另计。',
  },
  大四喜: {
    name: '大四喜',
    description: '东、南、西、北四组刻子或杠齐全，加任意一对将。圈风和门风仍另计。',
  },
  對對和: {
    name: '对对和',
    description:
      '四组刻子（或杠）加一对将，没有顺子。已计混幺九、清幺九、字一色、四杠子或四暗刻时不再另计。',
  },
  七對子: {
    name: '七对子',
    description: '门前清，七个不同的对子，代替四组牌加一对将。',
  },
  十三幺: {
    name: '十三幺',
    description:
      '一万、九万、一筒、九筒、一索、九索，加东、南、西、北、中、发、白，每种一张，其中一种成对。',
    note: '同时听十三种牌，摸到哪种，哪种就成对。',
  },
  四暗刻: {
    name: '四暗刻',
    description:
      '四组暗刻或暗杠加一对将，没有吃、碰、明杠或加杠。靠别人打出的牌和牌时，那张牌必须用来做将，否则不计四暗刻，改计对对和或其他取代牌型，开启扩展番种时仍计三暗刻。',
    note: '自摸和牌，所以四组刻子都是暗刻。',
  },
  三暗刻: {
    name: '三暗刻',
    description: '标准牌型中有三组暗刻或暗杠，不与四暗刻叠加。需要开启扩展番种。',
    note: '扩展番种。',
  },
  一條龍: {
    name: '一条龙',
    description: '同一花色的 123、456、789 三组顺子齐全。需要开启扩展番种。',
    note: '扩展番种。',
  },
  全求人: {
    name: '全求人',
    description:
      '四组牌全部靠吃、碰、明杠或加杠组成，不能有暗杠，最后靠别人打出的牌做将和牌。需要开启扩展番种。',
    note: '扩展番种，靠别人打出的牌和牌。',
  },
  無字: {
    name: '无字',
    description: '全部牌都是万、筒、索，没有风牌和三元牌。需要开启扩展番种。',
    note: '扩展番种。',
  },
  四槓子: {
    name: '四杠子',
    description: '四组杠（暗杠、明杠或加杠都可以）加一对将。',
  },
  天糊: {
    name: '天和',
    description: '庄家起手的十四张牌已经和牌，之前没有人打过牌、吃、碰或开杠。',
  },
  地糊: {
    name: '地和',
    description: '闲家靠庄家打出的第一张牌和牌，之前没有人吃、碰或开杠。',
  },
  人糊: {
    name: '人和',
    description: '闲家第一次摸牌就和牌，之前自己没打过牌，也没有人吃、碰或开杠。',
  },
};

const CHINESE: Record<Exclude<Locale, 'en'>, Record<string, PatternText>> = {
  'zh-HK': ZH_HK,
  'zh-Hans': ZH_HANS,
};

function textFor(name: string, locale: Locale): PatternText | undefined {
  return locale === 'en' ? undefined : CHINESE[locale]?.[name];
}

/**
 * The Chinese name of a catalog rule or a scored entry. The engine tells wind and dragon triplets
 * apart by the tile's letter (`三元牌 Z`); here that reads as the tile itself (三元牌 中).
 */
export function patternName(entryName: string, locale: Locale): string {
  const [base = '', honor] = entryName.split(' ');
  const name = textFor(base, locale)?.name ?? base;
  if (honor === undefined) return name;
  const tile = { kind: 'honor', honor: honor as Honor, copy: 0 } as const;
  return `${name} ${tileName(tile, locale === 'en' ? 'zh-HK' : locale)}`;
}

/** What a row is headed with: the Chinese name, plus the English one when playing in English. */
export function patternLabel(entry: { name: string; english: string }, locale: Locale): string {
  const name = patternName(entry.name, locale);
  return locale === 'en' ? `${name} · ${entry.english}` : name;
}

export function patternDescription(rule: ScoringRule, locale: Locale): string {
  return textFor(rule.name, locale)?.description ?? rule.description;
}

export function patternNote(rule: ScoringRule, locale: Locale): string | undefined {
  const text = textFor(rule.name, locale);
  return text ? text.note : rule.example.note;
}

interface RulesSheetText {
  intro: string;
  categories: Record<ScoringRuleCategory, { title: string; subtitle: string }>;
  /** A folded category's summary: how many patterns, worth how much. */
  patterns: (count: number, faan: string) => string;
  faan: (value: string | number) => string;
  extended: (label: string, on: boolean) => string;
  melds: Record<MeldKind, string>;
}

/** Everything else the scoring reference says around the patterns. */
export const RULES_SHEET: Record<Locale, RulesSheetText> = {
  en: {
    intro:
      "Hong Kong mahjong scores in faan (番): each pattern below adds its faan to the winning hand's total, and patterns can stack (e.g. 自摸 + 門前清 + 平和 = 3 faan). The lobby's minimum-faan setting is the floor a winning hand must clear.",
    categories: {
      'win-condition': {
        title: 'How you won',
        subtitle: 'Bonuses tied to the moment of winning rather than tile composition.',
      },
      composition: {
        title: 'Suits & terminals',
        subtitle: 'Bonuses for restricting which tiles can appear in the hand.',
      },
      honors: {
        title: 'Dragons & winds',
        subtitle: 'Bonuses driven by triplets of honor tiles.',
      },
      shape: {
        title: 'Shape & structure',
        subtitle: 'Bonuses for non-standard or fully-concealed groupings.',
      },
      blessing: {
        title: 'Blessing hands',
        subtitle: 'Limit hands that fire only in the very first round of play.',
      },
    },
    patterns: (count, faan) => `${count} pattern${count === 1 ? '' : 's'} · ${faan}`,
    faan: (value) => `${value} faan`,
    extended: (label, on) => `${label}: ${on ? 'ON' : 'OFF'}`,
    melds: {
      chi: 'CHI',
      peng: 'PENG',
      'gang-exposed': 'OPEN GANG',
      'gang-concealed': 'CONCEALED GANG',
      'gang-promoted': 'ADDED GANG',
    },
  },
  'zh-HK': {
    intro:
      '港式麻雀以番數計分：以下每個番種各有番數，同時符合的番種可以相加（例如自摸 + 門前清 + 平糊 = 3 番）。食糊的牌必須達到開局前設定的起糊番數。',
    categories: {
      'win-condition': { title: '食糊方式', subtitle: '按食糊的時機計算，與牌型無關。' },
      composition: { title: '花色與么九', subtitle: '按手上只有哪些牌計算。' },
      honors: { title: '三元牌與風牌', subtitle: '按字牌的刻子計算。' },
      shape: { title: '牌型結構', subtitle: '按牌的組合方式計算。' },
      blessing: { title: '天地人糊', subtitle: '只會在開局第一輪出現的極罕牌。' },
    },
    patterns: (count, faan) => `${count} 個番種 · ${faan}`,
    faan: (value) => `${value} 番`,
    extended: (label, on) => `${label}：${on ? '開' : '關'}`,
    melds: {
      chi: '吃',
      peng: '碰',
      'gang-exposed': '明槓',
      'gang-concealed': '暗槓',
      'gang-promoted': '加槓',
    },
  },
  'zh-Hans': {
    intro:
      '港式麻将以番数计分：以下每个番种各有番数，同时符合的番种可以相加（例如自摸 + 门前清 + 平和 = 3 番）。和牌必须达到开局前设定的起和番数。',
    categories: {
      'win-condition': { title: '和牌方式', subtitle: '按和牌的时机计算，与牌型无关。' },
      composition: { title: '花色与幺九', subtitle: '按手上只有哪些牌计算。' },
      honors: { title: '三元牌与风牌', subtitle: '按字牌的刻子计算。' },
      shape: { title: '牌型结构', subtitle: '按牌的组合方式计算。' },
      blessing: { title: '天地人和', subtitle: '只会在开局第一轮出现的极罕见牌。' },
    },
    patterns: (count, faan) => `${count} 个番种 · ${faan}`,
    faan: (value) => `${value} 番`,
    extended: (label, on) => `${label}：${on ? '开' : '关'}`,
    melds: {
      chi: '吃',
      peng: '碰',
      'gang-exposed': '明杠',
      'gang-concealed': '暗杠',
      'gang-promoted': '加杠',
    },
  },
};
