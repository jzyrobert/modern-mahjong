import {
  type Claim,
  type DiscardDrill,
  type DrillCategoryId,
  type WaitReadingDrill,
  type YakuhaiTimingDrill,
  faceKey,
} from '@mahjong/game-logic';
import type { Locale } from '../../i18n';
import type { ClaimPuzzleGrade } from './claimPuzzleHelpers';

export interface LocalizedDrillCategory {
  title: string;
  description: string;
}

const DRILL_CATEGORY_COPY: Record<Locale, Record<DrillCategoryId, LocalizedDrillCategory>> = {
  en: {
    'wait-reading': {
      title: 'Wait Reading',
      description:
        'Identify every winning wait tile and wait shape on complex multi-way tenpai hands.',
    },
    'flush-building': {
      title: 'Flush Building',
      description:
        'Spot off-suit floaters to preserve half-flush (混一色) and full-flush (清一色) paths.',
    },
    'yakuhai-timing': {
      title: 'Yakuhai Timing',
      description:
        'Decide when to call a value dragon/wind peng versus passing low-faan open claims.',
    },
    'seven-pairs': {
      title: 'Seven Pairs',
      description: 'Keep pairs intact and shed singletons to reach 七對子 cleanly.',
    },
    'defense-folding': {
      title: 'Defense Folding',
      description:
        'Choose the safest genbutsu discards against a threatening opponent showing an exposed flush.',
    },
  },
  'zh-HK': {
    'wait-reading': {
      title: '叫糊判斷',
      description: '於複雜的多面叫糊手牌中找出所有食糊牌與叫糊型態。',
    },
    'flush-building': {
      title: '做一色牌',
      description: '辨識雜色浮牌，保留混一色與清一色進張路線。',
    },
    'yakuhai-timing': {
      title: '番子碰牌',
      description: '判斷何時應該碰番子，何時忍手不碰低番牌。',
    },
    'seven-pairs': {
      title: '七對子效率',
      description: '保留對子結構並捨去孤張，順利叫糊七對子。',
    },
    'defense-folding': {
      title: '防守棄糊',
      description: '對手明顯在做一色牌時，跟打對方打過的牌，放棄食糊。',
    },
  },
  'zh-Hans': {
    'wait-reading': {
      title: '听牌判断',
      description: '在复杂多面听手牌中找出所有和牌与听牌形态。',
    },
    'flush-building': {
      title: '做一色牌',
      description: '识别杂色浮牌，保留混一色与清一色听牌路线。',
    },
    'yakuhai-timing': {
      title: '字牌碰牌',
      description: '判断何时应该碰箭牌或风牌，何时忍手不碰低番牌。',
    },
    'seven-pairs': {
      title: '七对子效率',
      description: '保留对子结构并舍去孤张，顺利听七对子。',
    },
    'defense-folding': {
      title: '防守弃和',
      description: '对手明显在做一色牌时，跟打对方打过的牌，放弃和牌。',
    },
  },
};

export function formatDrillCategory(id: DrillCategoryId, locale: Locale): LocalizedDrillCategory {
  return DRILL_CATEGORY_COPY[locale][id];
}

/** Deterministic per-day, per-index seed string for consecutive Skill Drills. */
export function drillSeedKey(dateKey: string, index: number): string {
  return `${dateKey}-${Math.max(1, Math.floor(index))}`;
}

export function gradeDiscardDrill(
  drill: DiscardDrill,
  pickedFaceKey: number,
): { isOptimal: boolean } {
  const isOptimal = drill.optimalTiles.some((t) => faceKey(t) === pickedFaceKey);
  return { isOptimal };
}

export function gradeWaitReadingDrill(
  drill: WaitReadingDrill,
  selectedFaceKeys: readonly number[],
): { isExact: boolean } {
  const expected = new Set(drill.waits.map(faceKey));
  const chosen = new Set(selectedFaceKeys);
  const isExact = expected.size === chosen.size && [...expected].every((k) => chosen.has(k));
  return { isExact };
}

export function gradeYakuhaiDrill(
  drill: YakuhaiTimingDrill,
  pickedKind: Claim['kind'],
): ClaimPuzzleGrade {
  const optimalKind = drill.optimalClaim.kind;
  const pickedOption = drill.analysis.options.find((opt) => opt.claim.kind === pickedKind) ?? null;
  return {
    isOptimal: pickedKind === optimalKind,
    optimalKind,
    pickedOption,
  };
}
