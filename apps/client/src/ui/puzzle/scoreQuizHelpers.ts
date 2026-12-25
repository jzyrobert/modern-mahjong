import { type PatternQuiz, faanCapOf, generatePatternQuiz } from '@mahjong/game-logic';
import type { Locale } from '../../i18n';
import { MATCH_MESSAGES } from '../../i18n/match';
import { buildCalculatorPathFromHand, formatCalculatorWind } from '../calculator/calculatorHelpers';

export interface ScoreQuizGrade {
  isCorrect: boolean;
  pickedFaan: number;
  correctFaan: number;
}

/** Deterministic daily `"Score the Hand!"` quiz for a YYYY-MM-DD date key. */
export function buildDailyScoreQuiz(dateKey: string): PatternQuiz {
  return generatePatternQuiz(`${dateKey}:score`);
}

/** Deterministic practice `"Score the Hand!"` quiz for `(dateKey, counter)`. */
export function buildPracticeScoreQuiz(dateKey: string, counter: number): PatternQuiz {
  return generatePatternQuiz(`rand-score-${dateKey}-${counter}`);
}

/** Grade a user's selected faan choice against `quiz.correctFaan`. */
export function gradeScoreQuizChoice(quiz: PatternQuiz, pickedFaan: number): ScoreQuizGrade {
  return {
    isCorrect: pickedFaan === quiz.correctFaan,
    pickedFaan,
    correctFaan: quiz.correctFaan,
  };
}

const CONTEXT_LABELS: Record<
  Locale,
  {
    selfDraw: string;
    ron: string;
    prevailing: string;
    seat: string;
    robbingKong: string;
    lastTile: string;
    kongBloom: string;
    doubleKong: string;
    extended: string;
    limit: (cap: number) => string;
  }
> = {
  en: {
    selfDraw: 'Self-draw (自摸)',
    ron: 'Discard win (榮和)',
    prevailing: 'Round',
    seat: 'Seat',
    robbingKong: 'Robbing kong (搶槓)',
    lastTile: 'Last tile (海底撈月)',
    kongBloom: 'Kong replacement (槓上開花)',
    doubleKong: 'Double kong (槓上槓)',
    extended: 'Extended HK yaku',
    limit: (cap) => `${cap}-faan limit`,
  },
  'zh-HK': {
    selfDraw: '自摸',
    ron: '出沖食糊',
    prevailing: '圈風',
    seat: '門風',
    robbingKong: '搶槓',
    lastTile: '海底撈月',
    kongBloom: '槓上開花',
    doubleKong: '槓上槓',
    extended: '擴展港式番種',
    limit: (cap) => `${cap} 番封頂`,
  },
  'zh-Hans': {
    selfDraw: '自摸',
    ron: '点炮和牌',
    prevailing: '圈风',
    seat: '门风',
    robbingKong: '抢杠',
    lastTile: '海底捞月',
    kongBloom: '杠上开花',
    doubleKong: '杠上杠',
    extended: '扩展港式番种',
    limit: (cap) => `${cap} 番封顶`,
  },
};

/** Format concise context badges describing the win conditions of a `PatternQuiz`. */
export function buildScoreQuizContextBadges(quiz: PatternQuiz, locale: Locale): string[] {
  const L = CONTEXT_LABELS[locale];
  const m = MATCH_MESSAGES[locale];
  const badges: string[] = [
    quiz.selfDraw ? L.selfDraw : L.ron,
    m.labelled(L.prevailing, formatCalculatorWind(quiz.prevailingWind, locale)),
    m.labelled(L.seat, formatCalculatorWind(quiz.seatWind, locale)),
  ];
  if (quiz.robbingKong) badges.push(L.robbingKong);
  if (quiz.lastTile) badges.push(L.lastTile);
  if (quiz.gangReplacementCount >= 2) badges.push(L.doubleKong);
  else if (quiz.gangReplacementCount === 1) badges.push(L.kongBloom);
  if (quiz.rules.extendedYaku) badges.push(L.extended);
  const cap = faanCapOf(quiz.rules);
  if (cap !== null) badges.push(L.limit(cap));
  return badges;
}

/** Build the `/calculator?h=...` deep-link path matching this quiz hand and context. */
export function buildScoreQuizCalculatorPath(quiz: PatternQuiz): string {
  return buildCalculatorPathFromHand({
    concealed: quiz.concealed,
    melds: quiz.melds,
    winningTile: quiz.winningTile,
    selfDraw: quiz.selfDraw,
    seatWind: quiz.seatWind,
    prevailingWind: quiz.prevailingWind,
    rules: quiz.rules,
    lastTile: quiz.lastTile,
    robbingKong: quiz.robbingKong,
    gangReplacementCount: quiz.gangReplacementCount,
  });
}
