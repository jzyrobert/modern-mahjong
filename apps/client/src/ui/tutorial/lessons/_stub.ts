import type { Lesson } from '../types';

/**
 * Two-step stub lesson. Lets the framework PR exercise the registry,
 * overlay, controller, and step advancement without committing to a
 * full lesson script. The real `basics` lesson lands in the follow-up
 * PR; this stub stays available so future framework changes can be
 * verified in isolation.
 *
 * Step 1 is purely informational (no `completedWhen`, advances on
 * "Got it"); step 2 anchors a coach-mark on the player's hand and
 * waits for the user to discard any tile (engine `discards[seat 0]`
 * grows by one).
 */
export const stubLesson: Lesson = {
  id: '_stub',
  title: {
    en: 'Framework smoke test',
    'zh-HK': '框架測試',
    'zh-Hans': '框架测试',
  },
  blurb: {
    en: 'Internal-only stub for framework e2e coverage.',
    'zh-HK': '只供內部測試教學框架。',
    'zh-Hans': '仅供内部测试教程框架。',
  },
  // Arbitrary fixed seed — picking a real number for determinism so
  // any future smoke test can rely on the wall being identical.
  seed: 12345,
  dealer: 0,
  botScripts: {},
  steps: [
    {
      id: 'intro',
      caption: {
        title: {
          en: 'Tutorial framework',
          'zh-HK': '教學框架',
          'zh-Hans': '教程框架',
        },
        body: {
          en: 'This is a smoke-test lesson. Tap "Got it" to advance to the next step.',
          'zh-HK': '這是測試用的一課。按「知道了」去下一步。',
          'zh-Hans': '这是测试用的一课。点“知道了”进入下一步。',
        },
      },
    },
    {
      id: 'discard',
      caption: {
        title: {
          en: 'Try a discard',
          'zh-HK': '試打一隻牌',
          'zh-Hans': '试打一张牌',
        },
        body: {
          en: 'Tap any tile in your hand to discard it. The lesson advances when you do.',
          'zh-HK': '按手上任何一隻牌打出，就會去下一步。',
          'zh-Hans': '点手里任意一张牌打出，就会进入下一步。',
        },
      },
      targetId: 'own-hand',
      completedWhen: (state) => state.discards[0]?.length === 1,
    },
  ],
};
