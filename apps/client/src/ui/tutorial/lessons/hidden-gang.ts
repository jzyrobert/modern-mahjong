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
    en: ({ gang }) => `Concealed ${gang.label.toLowerCase()}`,
    'zh-HK': '怎樣暗槓',
    'zh-Hans': '怎么暗杠',
  },
  blurb: {
    en: 'Declare four matching tiles and draw again.',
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
          en: ({ gang }) => `Concealed ${gang.label.toLowerCase()}`,
          'zh-HK': '怎樣暗槓',
          'zh-Hans': '怎么暗杠',
        },
        body: {
          en: ({ gang }) =>
            `After you draw, you can declare four matching tiles from your hand as a concealed ${gang.label.toLowerCase()}. It counts as one set and keeps your hand concealed. You draw a replacement from the back of the wall.`,
          'zh-HK':
            '摸牌後，如果你手上有四隻同樣的牌，就可以「暗槓」。它算作一組牌，而且不會破壞門前清，之後從牌牆尾補一隻牌。',
          'zh-Hans':
            '摸牌后，如果你手里有四张同样的牌，就可以“暗杠”。它算作一组牌，而且不会破坏门前清，之后从牌墙尾补一张牌。',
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
          en: ({ gang }) =>
            `You have all four copies of 5 bamboo. Select “Declare ${gang.label.toLowerCase()}” to form a concealed set.`,
          'zh-HK': '你手上集齊四隻五索。按「暗槓」組成一組暗槓。',
          'zh-Hans': '你手里集齐四张五索。点“暗杠”组成一组暗杠。',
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
          en: ({ gang }) =>
            `The four tiles now count as one set. You drew a replacement tile, so your next step in a match would be to win, declare another ${gang.label.toLowerCase()} if you can, or discard.`,
          'zh-HK': ({ gang }) =>
            `這四隻牌現在算作一組，你也補了一隻牌。對局中，下一步可以食糊、再開另一個「${gang.label}」，或者打出一隻牌。`,
          'zh-Hans': ({ gang }) =>
            `这四张牌现在算作一组，你也补了一张牌。对局中，下一步可以和牌、再开另一个“${gang.label}”，或者打出一张牌。`,
        },
      },
    },
  ],
};
