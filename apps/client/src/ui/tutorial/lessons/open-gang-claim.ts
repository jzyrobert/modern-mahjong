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
    en: 'Claiming an open gang',
    'zh-HK': '怎樣明槓',
    'zh-Hans': '怎么明杠',
  },
  blurb: {
    en: "Grab the fourth copy of a face you already hold three of from an opponent's discard.",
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
          en: 'Claiming an open gang',
          'zh-HK': '怎樣明槓',
          'zh-Hans': '怎么明杠',
        },
        body: {
          en: "When you hold three copies of a face and an opponent discards the fourth, you can call 'gang' to grab it — same as peng, but for four-of-a-kind. This is the *open* version of a gang, formed from a discard; the hidden version (four-in-hand) comes later. Open gangs lock four tiles into a meld and earn you a replacement draw from the back of the wall.",
          'zh-HK':
            '你手上有三隻一樣的牌，對手打出第四隻，就可以叫「槓」拿過來。跟碰差不多，不過是四隻一樣。用別人打出的牌來槓叫「明槓」；四隻都在自己手上的「暗槓」，之後再學。槓完四隻牌翻開放好，再從牌牆尾補一隻牌。',
          'zh-Hans':
            '你手里有三张一样的牌，对手打出第四张，就可以叫“杠”拿过来。跟碰差不多，不过是四张一样。用别人打出的牌来杠叫“明杠”；四张都在自己手里的“暗杠”，之后再学。杠完四张牌翻开放好，再从牌墙尾补一张牌。',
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
          en: 'Tap any tile *except* a triple you might want to gang. Your honour tiles at the end of your hand are usually safe — they’re rare singles. Once you discard, the bots will play and one of them will throw the fourth copy of a face you hold three of.',
          'zh-HK':
            '按任何一隻牌打出，但不要拆開那三隻一樣的牌，留着等槓。手牌最尾的番子多數是孤張，打走也不可惜。之後會有電腦打出第四隻。',
          'zh-Hans':
            '点任意一张牌打出，但不要拆开那三张一样的牌，留着等杠。手牌最后的字牌多半是孤张，打掉也不可惜。之后会有电脑打出第四张。',
        },
      },
      targetId: 'own-hand',
      onlyDiscard: {
        allows: (tile) => !(tile.kind === 'suit' && tile.suit === 'man' && tile.rank === 1),
        otherwise: {
          en: 'Keep that tile: you need all three for the gang. Tap another one, such as an honour tile at the end of your hand.',
          'zh-HK': '這隻先留着，三隻一樣的都要留來槓。請按另一隻，例如手牌最尾的番子。',
          'zh-Hans': '这张先留着，三张一样的都要留来杠。请点另一张，比如手牌最后的字牌。',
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
          en: "The other seats take their turns. An open gang can be called on any seat's discard — when a bot throws the fourth copy of one of your triples, the claim bar will light up.",
          'zh-HK': '電腦輪流打牌。哪一家打的牌都可以槓，一有電腦打出你要的第四隻，按鈕就會彈出來。',
          'zh-Hans': '电脑轮流打牌。哪一家打的牌都能杠，一有电脑打出你要的第四张，按钮就会弹出来。',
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
          en: 'Claim the gang!',
          'zh-HK': '槓這隻牌！',
          'zh-Hans': '杠这张牌！',
        },
        body: {
          en: 'A bot just discarded the fourth copy of one of your triples. Tap "Gang" to lock all four tiles into an open meld — you’ll also draw a replacement tile from the back of the wall.',
          'zh-HK': '電腦剛打出你要的第四隻。按「槓」，四隻牌就翻開成為一組，你再從牌牆尾補一隻牌。',
          'zh-Hans': '电脑刚打出你要的第四张。点“杠”，四张牌就翻开成为一组，你再从牌墙尾补一张牌。',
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
          en: "That's an open gang. It counts as one group, like a peng, but earns you a replacement draw from the back of the wall — and if that tile wins you the hand, it adds 槓上開花 (+2 faan). The price: opponents see exactly what you have. The hidden version of a gang (four copies in your concealed hand) comes in a later lesson.",
          'zh-HK':
            '這就是明槓。它跟碰一樣只算一組牌，但可以從牌牆尾補一隻牌；如果補到的牌剛好食糊，就多計「槓上開花」2 番。代價是對手看得到你有甚麼。四隻都在手上的暗槓，之後有一課會教。',
          'zh-Hans':
            '这就是明杠。它跟碰一样只算一组牌，但可以从牌墙尾补一张牌；如果补到的牌刚好和牌，就多计“杠上开花”2 番。代价是对手看得到你有什么。四张都在手里的暗杠，之后有一课会教。',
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
