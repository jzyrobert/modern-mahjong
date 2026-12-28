import type { Lesson } from '../types';
import { LESSON_COMPLETE } from './_shared';

/**
 * Winning lesson — the user is dealt a hand that's already
 * complete (4 melds + a pair) at seed=174502 / dealer=0. They
 * declare tsumo immediately, see the win celebration, and the
 * lesson ends.
 *
 * The dealt hand at this seed:
 *   3m 4s 2m 6s 8s 7s 1m 5s 9m 4m 5m 9m 3s 6m
 *   = man: 1m-2m-3m, 4m-5m-6m, 9m-9m
 *   + sou: 3s-4s-5s, 6s-7s-8s
 *   = 4 melds + 1 pair → standard winning shape.
 *
 * Tutorials pin `faanMin: 0` explicitly in `joinSoloTutorial` so this
 * faan-0 win is always legal regardless of the user's lobby
 * preferences. A user who's dialed the floor up via the RulePanel
 * (e.g. `faanMin: 3`) would otherwise see this lesson's winning shape
 * rejected — the lesson's job is to show the shape, not to enforce
 * any specific HK ruleset.
 */
export const winLesson: Lesson = {
  id: 'win',
  title: {
    en: 'Winning a hand',
    'zh-HK': '怎樣食糊',
    'zh-Hans': '怎么和牌',
  },
  blurb: {
    en: 'Win on your opening hand.',
    'zh-HK': '起手就湊齊的牌，直接自摸食糊。',
    'zh-Hans': '起手就凑齐的牌，直接自摸和牌。',
  },
  seed: 174502,
  dealer: 0,
  // No bot scripts needed — the user wins on their first action
  // (tsumo) before any bot turn fires.
  botScripts: {},
  steps: [
    {
      id: 'intro',
      caption: {
        title: {
          en: 'Winning a hand',
          'zh-HK': '怎樣食糊',
          'zh-Hans': '怎么和牌',
        },
        body: {
          en: 'Most winning hands have four sets and a pair. A set can be a run, three identical tiles or four of a kind. Seven pairs and thirteen orphans have their own shapes.',
          'zh-HK':
            '大多數食糊牌都是四組牌加一對眼。一組牌可以是順子、三隻一樣的刻子，或者四隻一樣的槓。七對子和十三幺則有自己的牌型。',
          'zh-Hans':
            '大多数和牌都是四组牌加一对将。一组牌可以是顺子、三张一样的刻子，或者四张一样的杠。七对子和十三幺则有自己的牌型。',
        },
      },
    },
    {
      id: 'declare',
      caption: {
        title: {
          en: "You're already winning!",
          'zh-HK': '你已經可以食糊了！',
          'zh-Hans': '你已经可以和牌了！',
        },
        body: {
          en: 'All 14 tiles already fit together. Select “Declare win” to finish the hand and see how many faan it scores.',
          'zh-HK': '這 14 隻牌已經全部湊齊。按「自摸食糊」完成這一局，看看計了幾多番。',
          'zh-Hans': '这 14 张牌已经全部凑齐。点“自摸和牌”完成这一局，看看计了多少番。',
        },
      },
      targetId: 'tsumo-button',
      // Auto-advance once the hand resolves with seat 0 as winner.
      // `lastResult` is populated by `declareWin`; phase flips to
      // `'resolved'` and stays there until the next hand starts.
      completedWhen: (state) => state.lastResult?.kind === 'win' && state.lastResult.winner === 0,
    },
    {
      id: 'complete',
      caption: {
        title: LESSON_COMPLETE,
        body: {
          en: 'You won as dealer with your opening 14 tiles. That rare start earns 天糊. Look for it in the scoring breakdown.',
          'zh-HK': '你做莊，起手 14 隻牌就食糊了。這種罕見的開局會計「天糊」，可以在計分板中看到。',
          'zh-Hans': '你坐庄，起手 14 张牌就和牌了。这种罕见的开局会计“天和”，可以在计分板中看到。',
        },
      },
    },
  ],
};
