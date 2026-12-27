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
    en: 'Declare tsumo on a pre-built winning deal.',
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
          en: "You win mahjong by completing 4 sets and a pair, totalling 14 tiles. A 'set' is either three of a kind (peng) or three consecutive numbers in the same suit (chi).",
          'zh-HK':
            '湊齊四組牌加一對眼，一共 14 隻，就可以食糊。一組牌可以是三隻一樣的刻子，或者同一花色三隻連續的順子。',
          'zh-Hans':
            '凑齐四组牌加一对将，一共 14 张，就可以和牌。一组牌可以是三张一样的刻子，或者同一花色三张连续的顺子。',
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
          en: 'This deal is rigged — your hand is one of the rare 14-tile starts that\'s complete out of the box. Tap the "Declare win (tsumo)" button to call your win.',
          'zh-HK': '這副牌是特別安排的，起手 14 隻就已經湊齊，平時非常罕有。按「自摸食糊」就贏了。',
          'zh-Hans': '这副牌是特别安排的，起手 14 张就已经凑齐，平时非常少见。点“自摸和牌”就赢了。',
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
          en: "That's a win, and the score panel lists its faan. Winning on your very first 14 tiles is 天糊, one of the rarest hands there is, so this one scores far more than most wins will.",
          'zh-HK':
            '食糊了！計分板會列出每一項番數。起手 14 隻就食糊叫「天糊」，是最罕有的牌型之一，所以這一局的番數比平時高得多。',
          'zh-Hans':
            '和牌了！计分板会列出每一项番数。起手 14 张就和牌叫“天和”，是最罕见的牌型之一，所以这一局的番数比平时高得多。',
        },
      },
    },
  ],
};
