import type { Locale } from '../../i18n';

// Name the decision a player faces without giving away the engine's optimal call.
const tactics = new Map<string, Record<Locale, string>>([
  ['tenpai-entry', { en: 'Reaching tenpai', 'zh-HK': '達到叫糊', 'zh-Hans': '进入听牌' }],
  ['wait-upgrade', { en: 'Improving waits', 'zh-HK': '改善叫糊牌型', 'zh-Hans': '改善听口' }],
  ['shanten-efficiency', { en: 'Hand efficiency', 'zh-HK': '牌效率', 'zh-Hans': '牌效率' }],
  ['two-sided-wait', { en: 'Two-sided wait', 'zh-HK': '兩面叫糊', 'zh-Hans': '两面听' }],
  ['dual-pair-wait', { en: 'Dual-pair wait', 'zh-HK': '雙碰叫糊', 'zh-Hans': '双碰听' }],
  ['complex-multi-wait', { en: 'Multi-way wait', 'zh-HK': '多面叫糊', 'zh-Hans': '多面听' }],
  ['three-way-wait', { en: 'Three-way wait', 'zh-HK': '三面叫糊', 'zh-Hans': '三面听' }],
  ['tenpai-waits', { en: 'Reading waits', 'zh-HK': '叫糊判斷', 'zh-Hans': '听牌判断' }],
  ['winning-ron', { en: 'Win conditions', 'zh-HK': '食糊條件', 'zh-Hans': '和牌条件' }],
  ['flush-kong', { en: 'Kong in a flush', 'zh-HK': '一色牌開槓', 'zh-Hans': '一色牌开杠' }],
  ['exposed-kong', { en: 'Kong timing', 'zh-HK': '開槓時機', 'zh-Hans': '开杠时机' }],
  ['yakuhai-peng', { en: 'Value honors', 'zh-HK': '番子取捨', 'zh-Hans': '字牌取舍' }],
  ['tempo-peng', { en: 'Triplet timing', 'zh-HK': '碰牌時機', 'zh-Hans': '碰牌时机' }],
  ['flush-chi', { en: 'Flush sequences', 'zh-HK': '一色牌順子', 'zh-Hans': '一色牌顺子' }],
  ['tempo-chi', { en: 'Sequence timing', 'zh-HK': '吃牌時機', 'zh-Hans': '吃牌时机' }],
  ['faan-discipline-pass', { en: 'Minimum faan', 'zh-HK': '起糊番數', 'zh-Hans': '起和番数' }],
  ['concealed-pass', { en: 'Concealed value', 'zh-HK': '門清價值', 'zh-Hans': '门清价值' }],
  ['limit-hand', { en: 'Limit hands', 'zh-HK': '爆棚牌型', 'zh-Hans': '封顶牌型' }],
  [
    'situational-scoring',
    { en: 'Situational bonuses', 'zh-HK': '特殊食糊加番', 'zh-Hans': '特殊和牌加番' },
  ],
  ['flush-composition', { en: 'Flush scoring', 'zh-HK': '一色牌計番', 'zh-Hans': '一色牌计番' }],
  ['honor-scoring', { en: 'Honor scoring', 'zh-HK': '字牌計番', 'zh-Hans': '字牌计番' }],
  ['hand-shape-scoring', { en: 'Hand structure', 'zh-HK': '牌型計番', 'zh-Hans': '牌型计番' }],
  ['blessing-scoring', { en: 'Opening bonuses', 'zh-HK': '開局加番', 'zh-Hans': '开局加番' }],
  ['half-flush-cut', { en: 'Half flush', 'zh-HK': '混一色', 'zh-Hans': '混一色' }],
  ['seven-pairs-tenpai', { en: 'Seven pairs', 'zh-HK': '七對子', 'zh-Hans': '七对子' }],
  ['genbutsu-fold', { en: 'Safer discards', 'zh-HK': '跟打熟張', 'zh-Hans': '跟打熟张' }],
]);

export function tacticalLabel(tag: string | undefined, locale: Locale) {
  return tag ? tactics.get(tag)?.[locale] : undefined;
}
