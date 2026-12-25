import type { Tile } from '@mahjong/game-logic';
import { sameFace, shanten, waitTiles } from '@mahjong/game-logic';
import type { Lesson, LessonBotScripts } from '../types';
import { LESSON_COMPLETE } from './_shared';

/**
 * Ron lesson — winning off an opponent's discard. The user is dealt
 * the rigged shanten-1 hand at seed=16355: sorted, it reads
 *
 *   1m 4m 5m 6m 2p 3p 4p 5p 5p 5p 4s 5s 6s HW
 *
 * The lone HW (West wind) at the end of the hand is the obvious
 * discard — drop it and seat 0 lands at shanten 0 waiting on **1m**.
 * Seat 1 (the immediate next player) holds 1m in their opening hand.
 * The lesson's `setupAfterFirstDiscard` hook reads the user's actual
 * remaining hand, derives the wait, finds a bot that holds it, and
 * writes that bot's first scripted discard via
 * `globalThis.__MAHJONG_TEST_BOT_SCRIPTS__` — identical mechanism to
 * `claims.ts`. This means whichever winning discard the user picks
 * (HW → wait 1m, or 1m → wait HW), the next bot turn surfaces the
 * wait tile and the user's `<ClaimBar>` shows the gold "Win" button.
 *
 * If the user picks a tile that breaks tenpai entirely, the lesson
 * hangs on the "watch the bots" step (same graceful-fail model as
 * `claims.ts`). The discard caption nudges the user toward the
 * honour tile at the end of their hand.
 *
 * `faanMin: 0` is pinned by `joinSoloTutorial` so a faan-0 win is
 * legal — the lesson teaches the *shape* of ron, not scoring.
 */
export const ronLesson: Lesson = {
  id: 'ron',
  title: {
    en: 'Winning off a discard',
    'zh-HK': '別人出沖，你食糊',
    'zh-Hans': '别人点炮，你和牌',
  },
  blurb: {
    en: "Claim 'hu' when an opponent throws away the tile your hand is waiting on.",
    'zh-HK': '對手打出你聽的那隻牌，就可以食糊。',
    'zh-Hans': '对手打出你听的那张牌，就可以和牌。',
  },
  seed: 16355,
  dealer: 0,
  // The scripted bot's discard is decided at runtime in
  // `setupAfterFirstDiscard` once we can see the user's remaining
  // 13-tile hand and pick the wait tile they actually landed on.
  botScripts: {},
  setupAfterFirstDiscard: (state) => {
    const userHand = state.hands[0];
    if (shanten({ hand: userHand, exposedMelds: 0, allowSpecial: false }) !== 0) {
      // User discarded something that didn't leave them tenpai — the
      // lesson can't engineer a ron from here. Lesson hangs on the
      // watch step; user can back out and replay.
      return;
    }
    const waits = waitTiles({ hand: userHand, exposedMelds: 0, allowSpecial: false });
    if (waits.length === 0) return;
    // Walk seats 1 → 2 → 3 looking for the first bot that holds a
    // wait tile. Earlier seats fire sooner, so the lesson resolves
    // faster when seat 1 is the holder.
    let pick: { seat: 1 | 2 | 3; tile: Tile } | null = null;
    for (const seat of [1, 2, 3] as const) {
      for (const w of waits) {
        // The wait tile shouldn't be a 5th copy of something the user
        // already holds 4 of — `waitTiles` already filters that out,
        // so this is belt-and-braces.
        let inHand = 0;
        for (const h of userHand) if (sameFace(h, w)) inHand++;
        if (inHand >= 4) continue;
        if (state.hands[seat].some((t) => sameFace(t, w))) {
          pick = { seat, tile: w };
          break;
        }
      }
      if (pick) break;
    }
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
          en: 'Winning off a discard',
          'zh-HK': '別人出沖，你食糊',
          'zh-Hans': '别人点炮，你和牌',
        },
        body: {
          en: "You can win by claiming an opponent's discard — it's called 'ron' (or just 'hu' for any win). When an opponent throws away the exact tile your hand is waiting on, the claim bar lights up with a gold Win button.",
          'zh-HK': ({ hu }) =>
            `別人打出的牌也可以用來食糊，打出這隻牌的人就叫「出沖」。對手一打出你聽的那隻牌，就會彈出金色的「${hu.label}」按鈕。`,
          'zh-Hans': ({ hu }) =>
            `别人打出的牌也可以用来和牌，打出这张牌的人就叫“点炮”。对手一打出你听的那张牌，就会弹出金色的“${hu.label}”按钮。`,
        },
      },
    },
    {
      id: 'discard',
      caption: {
        title: {
          en: 'Set up your wait',
          'zh-HK': '準備叫糊',
          'zh-Hans': '准备听牌',
        },
        body: {
          en: 'Your hand is one tile away from winning. Tap the West wind (西) at the end of your hand to discard it — that leaves you waiting on a single tile a bot is about to throw.',
          'zh-HK':
            '你還差一隻牌就食糊。按手牌最尾的西風打出去，之後就只等一隻牌，很快會有電腦打出來。',
          'zh-Hans':
            '你还差一张牌就和牌。点手牌最后的西风打出去，之后就只等一张牌，很快会有电脑打出来。',
        },
      },
      targetId: 'own-hand',
      onlyDiscard: {
        tile: { kind: 'honor', honor: 'W', copy: 0 },
        otherwise: {
          en: 'Keep that tile: this lesson is about the wait you get without the West wind (西). Tap that one, at the end of your hand.',
          'zh-HK': '這隻先留着。這一課要你打走西風來叫糊，請按手牌最尾那隻西風。',
          'zh-Hans': '这张先留着。这一课要你打出西风来听牌，请点手牌最后那张西风。',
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
          en: "The other seats take their turns. We've rigged the next bot's discard to be your wait tile — when it lands, the claim bar pops up with the Win option.",
          'zh-HK': ({ hu }) =>
            `電腦輪流打牌。我們安排好下一個電腦會打出你聽的牌，一打出來，「${hu.label}」的按鈕就會彈出來。`,
          'zh-Hans': ({ hu }) =>
            `电脑轮流打牌。我们安排好下一个电脑会打出你听的牌，一打出来，“${hu.label}”的按钮就会弹出来。`,
        },
      },
      // Anchor on the shared discard pool so the user sees tiles
      // landing in the centre while the bots play. `claim-bar`
      // doesn't mount until the engine actually parks at the
      // right `awaitingClaims` state, so previewing it here would
      // render dead-centre with no halo.
      targetId: 'shared-discards',
      // Advance only when the engine parks at a claim window with a
      // discard that came from a bot (not the user themselves) and
      // is actually a tile the user could ron on — checked by
      // `waitTiles` matching `lastDiscard.tile`. Intermediate
      // `awaitingClaims` states from bot discards the user can't win
      // on (e.g. a passive bot throwing a tile that isn't the wait)
      // don't qualify; passive bots resolve them through the
      // engine's pre-filled passes anyway.
      completedWhen: (state) => {
        if (state.phase !== 'awaitingClaims') return false;
        const ld = state.lastDiscard;
        if (!ld || ld.from === 0) return false;
        const hand = state.hands[0];
        return waitTiles({ hand, exposedMelds: 0, allowSpecial: false }).some((w) =>
          sameFace(w, ld.tile),
        );
      },
    },
    {
      id: 'claim',
      caption: {
        title: {
          en: 'Claim the win!',
          'zh-HK': '食糊！',
          'zh-Hans': '和牌！',
        },
        body: {
          en: 'Tap "Win" — the gold button — to declare ron on the discarded tile.',
          'zh-HK': ({ hu }) => `按金色的「${hu.label}」，就用這隻牌食糊。`,
          'zh-Hans': ({ hu }) => `点金色的“${hu.label}”，就用这张牌和牌。`,
        },
      },
      targetId: 'claim-bar',
      // Auto-advance once the hand resolves with seat 0 as the winner
      // off a non-self-draw — i.e. a ron. The win lesson uses the
      // same `lastResult.kind === 'win' && winner === 0` predicate;
      // the extra `selfDraw === false` clause makes this strictly a
      // ron rather than a tsumo so the caption advance can't be
      // tripped by some other lesson code path.
      completedWhen: (state) =>
        state.lastResult?.kind === 'win' &&
        state.lastResult.winner === 0 &&
        state.lastResult.selfDraw === false,
    },
    {
      id: 'complete',
      caption: {
        title: LESSON_COMPLETE,
        body: {
          en: "That's ron. Anytime your hand is at tenpai (one tile away from winning) and an opponent throws your wait tile, the claim bar offers Win — same flow as chi or peng, but with the gold button on top.",
          'zh-HK': ({ chi, hu }) =>
            `別人出沖，你食糊，就是這樣。只要你已經叫糊（還差一隻牌），對手打出你聽的牌，就會出現「${hu.label}」。做法跟「${chi.label}」和「碰」一樣，只是按鈕是金色的。`,
          'zh-Hans': ({ chi, hu }) =>
            `别人点炮，你和牌，就是这样。只要你已经听牌（还差一张牌），对手打出你听的牌，就会出现“${hu.label}”。做法跟“${chi.label}”和“碰”一样，只是按钮是金色的。`,
        },
      },
    },
  ],
};
