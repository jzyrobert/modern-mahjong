import type { Seat, Tile } from '@mahjong/game-logic';
import { sameFace } from '@mahjong/game-logic';
import type { Lesson, LessonBotScripts } from '../types';
import { LESSON_COMPLETE } from './_shared';

/**
 * Open-gang-claim lesson — call `gang` on an opponent's discard when
 * the user already holds three copies of the discarded face. The
 * resulting meld is `gang-exposed` (per `packages/game-logic/src/hand.ts:4`).
 *
 * Mechanically a close sibling of `peng.ts` — same claim-bar window,
 * same `setupAfterFirstDiscard` reactive shape — with one tile of
 * difference (the user holds three copies instead of two, and the
 * scripted bot supplies the fourth).
 *
 * Approach (same robustness story as `peng.ts`):
 * - Seed `271` lands seat 0 (dealer) at a sorted opening hand of
 *     1m 1m 1m 5m 4p 7p 9p 1s 7s E S W Z F
 *   — three man-1 at the front of the hand, an honour singleton F at
 *   the end. Seat 1 holds the 4th man-1. The triple sits at the head
 *   of the sort order so the "tap the last tile" reflex (consistent
 *   with the discard caption in `peng.ts` / `ron.ts`) drops an
 *   honour singleton rather than breaking the triple.
 * - `setupAfterFirstDiscard` scans the user's post-discard hand for
 *   *any* face they hold three copies of, then finds the first bot
 *   (seat 1 → 2 → 3) holding the fourth copy and scripts that bot's
 *   first discard via `__MAHJONG_TEST_BOT_SCRIPTS__`. The reactive
 *   shape survives whatever else the user discards; the man-1s
 *   themselves, their only triple, stay in the hand (`onlyDiscard`).
 * - Per the post-#419 fix, unscripted bot claim windows in tutorials
 *   default to pass, so we don't have to defend against another bot
 *   peng-ing the user's discard before our scripted bot reaches its
 *   throw.
 */
export const openGangClaimLesson: Lesson = {
  id: 'open-gang-claim',
  // Seed search ranged over 1–2000 looking for a dealer-seat-0 hand
  // with (a) a triple in the opening 14, (b) at least one bot
  // holding the 4th copy, (c) the last sorted tile being an honour
  // singleton, and (d) the holder being seat 1 (earliest scripted
  // discard). Seed 271 was the first hit and satisfies all four.
  seed: 271,
  dealer: 0,
  title: {
    en: ({ gang }) => `Claiming an open ${gang.label.toLowerCase()}`,
    'zh-HK': '怎樣明槓',
    'zh-Hans': '怎么明杠',
  },
  blurb: {
    en: 'Take a fourth matching tile from a discard.',
    'zh-HK': '你有三隻一樣的牌，別人打出第四隻，就槓過來。',
    'zh-Hans': '你有三张一样的牌，别人打出第四张，就杠过来。',
  },
  // Bot script is decided at runtime in `setupAfterFirstDiscard`.
  botScripts: {},
  setupAfterFirstDiscard: (state) => {
    const userHand = state.hands[0];
    const pick = pickOpenGangTarget(userHand, [state.hands[1], state.hands[2], state.hands[3]]);
    if (!pick) return;
    const w = globalThis as { __MAHJONG_TEST_BOT_SCRIPTS__?: LessonBotScripts };
    const scripts: LessonBotScripts = { ...(w.__MAHJONG_TEST_BOT_SCRIPTS__ ?? {}) };
    scripts[pick.seat] = { ...(scripts[pick.seat] ?? {}), discards: [pick.tile] };
    w.__MAHJONG_TEST_BOT_SCRIPTS__ = scripts;
  },
  steps: [
    {
      id: 'intro',
      caption: {
        title: {
          en: ({ gang }) => `Claiming an open ${gang.label.toLowerCase()}`,
          'zh-HK': '怎樣明槓',
          'zh-Hans': '怎么明杠',
        },
        body: {
          en: ({ gang }) =>
            `With three matching tiles in hand, you can claim the fourth from any player’s discard. This makes an open ${gang.label.toLowerCase()}. You show the four tiles and draw a replacement.`,
          'zh-HK': ({ gang }) =>
            `手上有三隻同樣的牌時，任何一家打出第四隻，你都可以叫「${gang.label}」明槓。四隻牌會翻開，然後補一隻牌。`,
          'zh-Hans': ({ gang }) =>
            `手里有三张同样的牌时，任何一家打出第四张，你都可以叫“${gang.label}”明杠。四张牌会翻开，然后补一张牌。`,
        },
      },
    },
    {
      id: 'discard',
      caption: {
        title: {
          en: 'Take your first turn',
          'zh-HK': '先打一隻牌',
          'zh-Hans': '先打一张牌',
        },
        body: {
          en: 'Keep all three matching tiles. Discard a single tile, such as a lone wind or dragon.',
          'zh-HK': '留住那三隻同樣的牌，打出一隻孤張，例如單獨的風牌或三元牌。',
          'zh-Hans': '留住那三张同样的牌，打出一张孤张，例如单独的风牌或三元牌。',
        },
      },
      targetId: 'own-hand',
      onlyDiscard: {
        allows: (tile) => !(tile.kind === 'suit' && tile.suit === 'man' && tile.rank === 1),
        otherwise: {
          en: 'Keep the three matching tiles. Choose a different tile to discard.',
          'zh-HK': '這三隻同樣的牌先留着，改打另一隻牌。',
          'zh-Hans': '这三张同样的牌先留着，改打另一张牌。',
        },
      },
      completedWhen: (state) => (state.discards[0]?.length ?? 0) >= 1,
    },
    {
      id: 'watch',
      caption: {
        title: {
          en: 'Watch the bots play',
          'zh-HK': '看電腦打牌',
          'zh-Hans': '看电脑打牌',
        },
        body: {
          en: 'Watch for the fourth copy. When a bot discards it, the claim buttons appear.',
          'zh-HK': '留意第四隻幾時出現。有電腦打出來時，按鈕就會出現。',
          'zh-Hans': '留意第四张什么时候出现。有电脑打出来时，按钮就会出现。',
        },
      },
      // Anchor on the shared discard pool — `claim-bar` doesn't mount
      // until the engine parks at the right `awaitingClaims` state,
      // so previewing it here would render dead-centre with no halo
      // (same constraint as `claims.ts` / `peng.ts`).
      targetId: 'shared-discards',
      // Advance only when the engine parks at a claim window with a
      // discard from a bot whose face matches a triple in the user's
      // hand. Intermediate `awaitingClaims` states from discards the
      // user can't gang on don't qualify; passive bots resolve them
      // through the engine's pre-filled passes (and #419's tutorial
      // pass-by-default safeguard).
      completedWhen: (state) => {
        if (state.phase !== 'awaitingClaims') return false;
        const ld = state.lastDiscard;
        if (!ld || ld.from === 0) return false;
        const hand = state.hands[0];
        let copies = 0;
        for (const t of hand) if (sameFace(t, ld.tile)) copies++;
        return copies >= 3;
      },
    },
    {
      id: 'claim',
      caption: {
        title: {
          en: ({ gang }) => `Claim the ${gang.label.toLowerCase()}!`,
          'zh-HK': '槓這隻牌！',
          'zh-Hans': '杠这张牌！',
        },
        body: {
          en: ({ gang }) =>
            `There’s the fourth copy. Select “${gang.label}” to show the set and draw a replacement tile from the back of the wall.`,
          'zh-HK': ({ gang }) =>
            `第四隻打出來了。按「${gang.label}」翻開這一組，並從牌牆尾補一隻牌。`,
          'zh-Hans': ({ gang }) =>
            `第四张打出来了。点“${gang.label}”翻开这一组，并从牌墙尾补一张牌。`,
        },
      },
      targetId: 'claim-bar',
      claim: 'gang',
      // Auto-advance once a `gang-exposed` meld lands in the user's
      // melds slot. Asserting the meld *kind* (rather than just the
      // length) distinguishes this lesson's open-gang outcome from
      // an accidental peng claim — the claim bar surfaces both
      // buttons when the user holds three of the discarded face.
      completedWhen: (state) => state.melds[0].some((m) => m.kind === 'gang-exposed'),
    },
    {
      id: 'complete',
      caption: {
        title: LESSON_COMPLETE,
        body: {
          en: ({ gang }) =>
            `An open ${gang.label.toLowerCase()} counts as one set. Everyone can see it. If the replacement tile wins the hand, 槓上開花 adds 2 faan.`,
          'zh-HK': ({ gang }) =>
            `明槓算作一組「${gang.label}」，大家都看得到。如果補牌剛好食糊，「槓上開花」會多計 2 番。`,
          'zh-Hans': ({ gang }) =>
            `明杠算作一组“${gang.label}”，大家都看得到。如果补牌刚好和牌，“杠上开花”会多计 2 番。`,
        },
      },
    },
  ],
};

/**
 * Look for a triple (three of a face) in the user's hand whose
 * fourth copy is held by at least one bot. Returns the seat to
 * script and the tile to discard. Walks bots in seat order
 * (1 → 2 → 3) so earlier seats fire sooner. `null` if no
 * triple-and-fourth combination exists.
 *
 * Skips faces where the user already holds 4 — that would be a
 * concealed gang opportunity, not a claim-bar gang, and there's no
 * fourth copy left for a bot to throw anyway.
 */
function pickOpenGangTarget(
  userHand: readonly Tile[],
  botHands: readonly [readonly Tile[], readonly Tile[], readonly Tile[]],
): { seat: Seat; tile: Tile } | null {
  const seen = new Set<string>();
  const triples: Tile[] = [];
  for (const t of userHand) {
    const key = faceKey(t);
    if (seen.has(key)) continue;
    seen.add(key);
    let count = 0;
    for (const u of userHand) if (sameFace(u, t)) count++;
    if (count === 3) {
      triples.push(t);
    }
  }
  for (const seat of [1, 2, 3] as const) {
    const botHand = botHands[seat - 1];
    if (!botHand) continue;
    for (const tile of triples) {
      if (botHand.some((t) => sameFace(t, tile))) {
        return { seat, tile };
      }
    }
  }
  return null;
}

function faceKey(t: Tile): string {
  return t.kind === 'suit' ? `${t.suit}-${t.rank}` : `h-${t.honor}`;
}
