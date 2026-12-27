import type { Lesson } from '../types';
import { LESSON_COMPLETE } from './_shared';

/**
 * Defensive-play lesson — pedagogical, no engine-mechanics walkthrough.
 * Builds on the basics scaffold (same passive-bot mix, same dealer
 * setup) but skips the discard exercise; the user reads through a
 * series of captions about how to interpret the discard pile and
 * what the heuristic ranker's "discard hint" gives them.
 *
 * Steps land on a different target than basics (the shared discard
 * pool / bottom-seat pile via `shared-discards`) so the player's
 * eye gets pulled to the table centre rather than their hand. The
 * lesson reads the same on both shells: mobile renders one shared
 * pool, desktop wraps the user's own perimeter pile, but both
 * visually anchor "the discards".
 */
export const safetyLesson: Lesson = {
  id: 'safety',
  title: {
    en: 'Reading the table',
    'zh-HK': '學會看枱面',
    'zh-Hans': '学会看牌桌',
  },
  blurb: {
    en: 'Defensive play: what the discard pile tells you about your opponents.',
    'zh-HK': '防守入門：從捨牌猜對手想要甚麼。',
    'zh-Hans': '防守入门：从舍牌猜对手想要什么。',
  },
  // Same seed as basics so the dealt hand is familiar; a player
  // running the lessons in sequence sees their tiles where they
  // expect.
  seed: 5,
  dealer: 0,
  botScripts: {},
  steps: [
    {
      id: 'intro',
      caption: {
        title: {
          en: 'Reading the table',
          'zh-HK': '學會看枱面',
          'zh-Hans': '学会看牌桌',
        },
        body: {
          en: "You can learn a lot from what your opponents discard. If a player throws away a 5-bamboo, they probably aren't trying to build a bamboo run around it — that tile is now safe-ish to discard yourself.",
          'zh-HK':
            '看對手打甚麼牌，可以知道很多事。例如有人打走五索，多數不是想用它來湊索子，你跟着打五索也就比較安全。',
          'zh-Hans':
            '看对手打什么牌，可以知道很多事。比如有人打掉五索，多半不是想用它来凑索子，你跟着打五索也就比较安全。',
        },
      },
    },
    {
      id: 'discard',
      caption: {
        title: {
          en: 'Take a turn',
          'zh-HK': '輪到你打牌',
          'zh-Hans': '轮到你打牌',
        },
        body: {
          en: 'Tap any tile to discard. We’ll talk about what the discards mean once everyone’s played.',
          'zh-HK': '按任何一隻牌打出。等四家都打過，我們再看看這些捨牌說明甚麼。',
          'zh-Hans': '点任意一张牌打出。等四家都打过，我们再看看这些舍牌说明什么。',
        },
      },
      // Anchor on the hand so the scrim doesn’t cover up the
      // tap-target. The next step pivots the halo onto the pool
      // once tiles start landing in it.
      targetId: 'own-hand',
      completedWhen: (state) => (state.discards[0]?.length ?? 0) >= 1,
    },
    {
      id: 'watch',
      caption: {
        title: {
          en: 'Watch the discards',
          'zh-HK': '留意捨牌',
          'zh-Hans': '留意舍牌',
        },
        body: {
          en: 'Each tile here is a small clue about what the bots are (and aren’t) collecting. Wait for the pile to fill in.',
          'zh-HK': '這裏每隻牌都是小小的線索，看得出電腦想要甚麼、不要甚麼。先等各家多打幾隻牌。',
          'zh-Hans': '这里每张牌都是小小的线索，看得出电脑想要什么、不要什么。先等各家多打几张牌。',
        },
      },
      targetId: 'shared-discards',
      // Auto-advance once the bots have had a chance to start
      // filling the pile — 4+ total tiles, the user plus one full
      // bot cycle.
      completedWhen: (state) => {
        const total =
          (state.discards[0]?.length ?? 0) +
          (state.discards[1]?.length ?? 0) +
          (state.discards[2]?.length ?? 0) +
          (state.discards[3]?.length ?? 0);
        return total >= 4;
      },
    },
    {
      id: 'hint',
      caption: {
        title: {
          en: 'Tip: enable the discard hint',
          'zh-HK': '小提示：開啟出牌建議',
          'zh-Hans': '小提示：打开出牌提示',
        },
        body: {
          en: 'Settings → "Discard hint" highlights the tile our heuristic ranker would discard for you. Useful while you’re still learning which tiles are dead weight; turn it off once you want to think for yourself.',
          'zh-HK':
            '在「設定」開啟「出牌建議」，輪到你時就會標示打哪一隻比較好。還分不清哪些牌沒用時很有幫助；想自己動腦筋，隨時可以關掉。',
          'zh-Hans':
            '在“设置”里打开“出牌提示”，轮到你时就会标出打哪一张比较好。还分不清哪些牌没用时很有帮助；想自己动脑筋，随时可以关掉。',
        },
      },
    },
    {
      id: 'complete',
      caption: {
        title: LESSON_COMPLETE,
        body: {
          en: "Defence isn't about specific rules — it's about paying attention. Keep an eye on what each opponent leaves alone, and you'll dodge a lot of cheap losses.",
          'zh-HK':
            '防守沒有甚麼死規則，最要緊是留心。多看看每個對手一直不打哪些牌，就可以避開很多不必要的出沖。',
          'zh-Hans':
            '防守没有什么死规矩，最要紧是留心。多看看每个对手一直不打哪些牌，就能避开很多不必要的点炮。',
        },
      },
    },
  ],
};
