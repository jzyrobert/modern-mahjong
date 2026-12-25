import type { Lesson } from '../types';
import { LESSON_COMPLETE } from './_shared';

/**
 * The first lesson — a one-hand walkthrough that teaches the core
 * loop: see your hand, pick a tile to discard, watch the bots play,
 * land on a result. Three passive bots (forced via the solo
 * transport's `tutorial` option) keep the round predictable: nobody
 * claims, nobody calls hu off the user's discard, and the hand
 * eventually resolves to either a bot self-draw or a drawn game.
 *
 * Seed `5` is the same fixed value the rest of the e2e suite uses
 * (`__MAHJONG_TEST_SEED__ = 5` in `solo-match.spec.ts`); with
 * `dealer: 0` baked into `startHand`, seat 0 always opens with 14
 * tiles, so the "tap any tile to discard" step always has something
 * to anchor against.
 */
export const basicsLesson: Lesson = {
  id: 'basics',
  title: {
    en: 'Basics: a guided hand',
    'zh-HK': '跟着打第一局',
    'zh-Hans': '跟着打第一局',
  },
  blurb: {
    en: 'The core loop: see your hand, discard, watch the round play out.',
    'zh-HK': '看手牌、打牌，再看一局怎樣進行。',
    'zh-Hans': '看手牌、打牌，再看一局怎么进行。',
  },
  seed: 5,
  dealer: 0,
  // Basics is the only lesson that surfaces the opening dice
  // ceremony — it's part of teaching what a hand actually starts
  // with. Other lessons suppress the modal so it doesn't stack on
  // top of the welcome caption.
  showOpeningRolls: true,
  // Bots are forced to `passive` by the solo transport when a
  // tutorial is active, so per-seat scripts aren't needed here.
  botScripts: {},
  steps: [
    {
      id: 'dice',
      caption: {
        title: {
          en: 'Opening dice',
          'zh-HK': '開局擲骰',
          'zh-Hans': '开局掷骰',
        },
        body: {
          en: "In a new match everyone rolls two dice, and the highest total deals first. You rolled 10, so you're the dealer: you're East and start with 14 tiles instead of 13.",
          'zh-HK':
            '新對局開始，四家各擲兩粒骰，點數最大的先做莊。你擲出 10 點，所以你是莊家：坐東位，起手 14 隻牌，比其他人多一隻。',
          'zh-Hans':
            '新对局开始，四家各掷两颗骰子，点数最大的先坐庄。你掷出 10 点，所以你是庄家：坐东位，起手 14 张牌，比别人多一张。',
        },
      },
      // Anchor on the dice modal so the user can see the rolls
      // through the scrim cutout. The DiceCeremony also suppresses
      // its own auto-dismiss timer while this step is active so the
      // modal sticks around as long as the caption does.
      targetId: 'dice-ceremony',
    },
    {
      id: 'welcome',
      caption: {
        title: {
          en: 'Welcome to mahjong',
          'zh-HK': '歡迎來打麻雀',
          'zh-Hans': '欢迎来打麻将',
        },
        body: {
          en: "You're the dealer, against three bots. Win by making 4 groups and 1 pair. Tap Got it to begin.",
          'zh-HK': '這一局你做莊，對手是三個電腦。湊齊四組牌加一對眼就食糊。按「知道了」開始。',
          'zh-Hans': '这一局你坐庄，对手是三个电脑。凑齐四组牌加一对将就和牌。点“知道了”开始。',
        },
      },
    },
    {
      id: 'your-hand',
      caption: {
        title: {
          en: 'These are your 14 tiles',
          'zh-HK': '這是你的 14 隻牌',
          'zh-Hans': '这是你的 14 张牌',
        },
        body: {
          en: 'You open with 14 tiles (13 after discarding). Protect your two 5 Bamboo (green sticks) and 6-7-8 Characters (number over red 萬). Tap Got it.',
          'zh-HK':
            '起手 14 隻，打走一隻就剩 13 隻。留住那對五索（綠色竹枝），還有六、七、八萬（數字下面有紅色「萬」字）。按「知道了」。',
          'zh-Hans':
            '起手 14 张，打出一张就剩 13 张。留住那对五索（绿色竹子），还有六、七、八万（数字下面有红色的繁体“萬”）。点“知道了”。',
        },
      },
      targetId: 'own-hand',
    },
    {
      id: 'first-discard',
      caption: {
        title: {
          en: 'Pick a tile to discard',
          'zh-HK': '選一隻牌打出',
          'zh-Hans': '选一张牌打出',
        },
        body: {
          en: "Try isolated West (西, box under flat roof) — it can't form runs — or tap any tile. Early discards aren't guaranteed safe from opponents.",
          'zh-HK':
            '建議打那隻孤單的西風（牌面寫着「西」），它湊不成順子；想打其他牌也可以。提一提你：開局早打的牌，也有可能是對手想要的。',
          'zh-Hans':
            '建议打那张孤零零的西风（牌面写着“西”），它凑不成顺子；想打别的牌也行。提醒一下：开局早打的牌，也有可能是对手想要的。',
        },
      },
      targetId: 'own-hand',
      // Auto-advance the moment the user has discarded once.
      completedWhen: (state) => (state.discards[0]?.length ?? 0) >= 1,
    },
    {
      id: 'watch-bots',
      caption: {
        title: {
          en: 'Now watch the bots',
          'zh-HK': '現在看電腦打牌',
          'zh-Hans': '现在看电脑打牌',
        },
        body: {
          en: 'Each bot draws a tile, then discards one here. Read this public pool to see which tiles are already gone and what suits others drop.',
          'zh-HK':
            '每個電腦摸一隻，再打一隻到這裏。這些捨牌大家都看得到，留意哪些牌已經打出來，對手又不要哪種花色。',
          'zh-Hans':
            '每个电脑摸一张，再打一张到这里。这些舍牌大家都看得到，留意哪些牌已经打出来，对手又不要哪种花色。',
        },
      },
      // Anchor on the shared discard pool so the caption docks at
      // the top of the screen and the user can actually see tiles
      // landing in the highlighted area. Without a target the
      // caption centres mid-screen and covers the very thing the
      // step is asking the user to look at.
      targetId: 'shared-discards',
      // Wait for each bot seat (1, 2, 3) to have discarded at least
      // once. We don't run all the way to `phase === 'resolved'`
      // because once the user's second turn comes around the engine
      // would block on their input — auto-discarding the user is
      // governed by `turnTimeoutMs` (20s default), which would stall
      // the lesson UX. One bot cycle is enough to demonstrate the
      // round's flow without holding the user hostage.
      completedWhen: (state) =>
        (state.discards[1]?.length ?? 0) >= 1 &&
        (state.discards[2]?.length ?? 0) >= 1 &&
        (state.discards[3]?.length ?? 0) >= 1,
    },
    {
      id: 'complete',
      caption: {
        title: LESSON_COMPLETE,
        body: {
          en: "Each turn you draw, then either discard or win if you complete your hand. Next, try 'Winning off a discard' to learn how a hand ends. Tap Done.",
          'zh-HK':
            '每次輪到你，都是先摸牌，湊齊了就食糊，未齊就打走一隻。下一課「別人出沖，你食糊」會教你怎樣贏一局。按「完成」。',
          'zh-Hans':
            '每次轮到你，都是先摸牌，凑齐了就和牌，没齐就打出一张。下一课“别人点炮，你和牌”会教你怎么赢一局。点“完成”。',
        },
      },
    },
  ],
};
