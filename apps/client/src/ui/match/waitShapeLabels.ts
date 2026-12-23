import type { WaitShapeKind } from '@mahjong/game-logic';
import type { Locale } from '../../i18n';

const LABELS: Record<Locale, Record<WaitShapeKind, string>> = {
  en: {
    ryanmen: '兩面 Two-sided',
    kanchan: '嵌張 Middle',
    penchan: '邊張 Edge',
    shanpon: '雙碰 Dual-pair',
    tanki: '單釣 Single',
    multi: '多面 Multi-way',
    'seven-pairs': '七對子 Seven pairs',
    'thirteen-orphans': '十三幺 Thirteen orphans',
  },
  'zh-HK': {
    ryanmen: '兩面聽',
    kanchan: '嵌張',
    penchan: '邊張',
    shanpon: '雙碰',
    tanki: '單釣',
    multi: '多面聽',
    'seven-pairs': '七對子',
    'thirteen-orphans': '十三幺',
  },
  'zh-Hans': {
    ryanmen: '两面听',
    kanchan: '嵌张',
    penchan: '边张',
    shanpon: '双碰',
    tanki: '单钓',
    multi: '多面听',
    'seven-pairs': '七对子',
    'thirteen-orphans': '十三幺',
  },
};

/**
 * Format an educational wait-shape badge for `TenpaiPreview` and `CoachingHintBar`
 * in the active display locale (`en`, `zh-HK`, `zh-Hans`).
 */
export function formatWaitShapeBadge(kind: WaitShapeKind, locale: Locale): string {
  return LABELS[locale][kind];
}
