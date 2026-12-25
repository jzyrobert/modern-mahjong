import type { Lesson } from '../types';
import { LESSON_COMPLETE } from './_shared';

/**
 * Concealed-gang lesson — the user is dealt a hand at seed=63 with
 * four 5-sou tiles, lets them declare a hidden gang on their first
 * action. The "Declare gang" button only renders when the user
 * holds 4 of any face (computed in `Match.tsx` as
 * `concealedGangTile`); at this seed the dealer's 14-tile deal
 * satisfies it from the start.
 *
 * The dealt hand at this seed:
 *   6p 4m 6m 5p 9p E 5s 5s 3m 5s 2s 5s 6m N
 *   = four 5-sou tiles (the gang target) + 10 other tiles.
 *
 * Declaring the gang moves the four 5-sou into a concealed-meld
 * group, the user draws a replacement tile from the back of the
 * wall (`gangReplacementCount` increments), and the lesson
 * advances. The user is left in `phase: 'turn'` with a fresh
 * 11-tile hand and a replacement draw, free to keep playing —
 * but the lesson ends after the gang is recorded.
 */
export const hiddenGangLesson: Lesson = {
  id: 'hidden-gang',
  title: {
    en: 'Concealed gang',
    'zh-HK': '怎樣暗槓',
    'zh-Hans': '怎么暗杠',
  },
  blurb: {
    en: 'Lock four-of-a-kind from your hand into a meld and draw a replacement.',
    'zh-HK': '四隻一樣的牌都在手上，槓出來再補一隻。',
    'zh-Hans': '四张一样的牌都在手里，杠出来再补一张。',
  },
  seed: 63,
  dealer: 0,
  botScripts: {},
  steps: [
    {
      id: 'intro',
      caption: {
        title: {
          en: 'Concealed gang',
          'zh-HK': '怎樣暗槓',
          'zh-Hans': '怎么暗杠',
        },
        body: {
          en: "When you have all four copies of a tile in your concealed hand, you can call a 'gang' — locking those four tiles into a meld and drawing a replacement tile from the back of the wall. It counts as one group, like a triplet (peng), and if the replacement tile wins you the hand it adds 槓上開花 (+2 faan). You can only do it on your turn, after you've drawn.",
          'zh-HK':
            '四隻一樣的牌都在你手上，就可以「暗槓」：把四隻放出來成為一組，再從牌牆尾補一隻牌。它跟刻子一樣只算一組；如果補到的牌剛好食糊，就多計「槓上開花」2 番。要輪到你，而且摸了牌之後，才可以暗槓。',
          'zh-Hans':
            '四张一样的牌都在你手里，就可以“暗杠”：把四张放出来成为一组，再从牌墙尾补一张牌。它跟刻子一样只算一组；如果补到的牌刚好和牌，就多计“杠上开花”2 番。要轮到你，而且摸了牌之后，才可以暗杠。',
        },
      },
    },
    {
      id: 'declare',
      caption: {
        title: {
          en: "You've got four 5-bamboos!",
          'zh-HK': '你有四隻五索！',
          'zh-Hans': '你有四张五索！',
        },
        body: {
          en: 'Your hand was rigged with all four 5-bamboo tiles. Tap the highlighted button to lock them as a concealed meld.',
          'zh-HK': '這副牌是特別安排的，四隻五索都在你手上。按「暗槓」，四隻就會成為一組。',
          'zh-Hans': '这副牌是特别安排的，四张五索都在你手里。点“暗杠”，四张就会成为一组。',
        },
      },
      targetId: 'tsumo-button',
      // Auto-advance once a meld lands in the user's melds slot —
      // a concealed gang appends one entry of kind 'gang-concealed'.
      // Using `length >= 1` keeps the predicate stable against
      // future meld-shape refactors.
      completedWhen: (state) => state.melds[0].length >= 1,
    },
    {
      id: 'complete',
      caption: {
        title: LESSON_COMPLETE,
        body: {
          en: "Done — your four 5-bamboos are now a meld, and the engine drew you a fresh replacement tile from the back of the wall. In a real match you'd keep playing toward a winning hand from here. Promoted gangs (adding a fourth tile to an existing peng) work similarly, with one extra wrinkle: opponents get a chance to 'rob' the gang if they were waiting on that tile.",
          'zh-HK':
            '完成了！四隻五索已經成為一組，你也從牌牆尾補了一隻牌。平時對局，就由這裏繼續打下去，直到食糊。加槓（碰過再加第四隻）也差不多，只有一點不同：對手如果正在聽那隻牌，可以「搶槓」。',
          'zh-Hans':
            '完成了！四张五索已经成为一组，你也从牌墙尾补了一张牌。平时对局，就从这里继续打下去，直到和牌。加杠（碰过再加第四张）也差不多，只有一点不同：对手如果正在听那张牌，可以“抢杠”。',
        },
      },
    },
  ],
};
