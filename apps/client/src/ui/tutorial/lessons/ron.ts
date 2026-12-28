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
 * `claims.ts`. The next bot turn then surfaces the wait tile and the
 * user's `<ClaimBar>` shows the gold "Win" button.
 *
 * Any discard but the HW would lose that wait, so `onlyDiscard` keeps
 * the other tiles in the hand.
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
    en: 'Win with another player’s discard.',
    'zh-HK': '用對手打出的牌食糊。',
    'zh-Hans': '用对手打出的牌和牌。',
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
          en: 'You can win with another player’s discard if it completes your hand and meets the table’s minimum faan. Try it with this hand.',
          'zh-HK': ({ hu }) =>
            `對手打出能湊齊你牌型的牌（俗稱「出沖」），只要達到起糊番數，就可以按金色的「${hu.label}」食糊。這副牌先來試一次。`,
          'zh-Hans': ({ hu }) =>
            `对手打出能凑齐你牌型的牌（俗称“点炮”），只要达到起和番数，就可以点金色的“${hu.label}”和牌。这副牌先来试一次。`,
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
          en: 'Discard the West wind (西). The tiles you keep need just one more tile to win.',
          'zh-HK': '打出手牌最尾的西風，留下的牌只差一隻就能食糊。',
          'zh-Hans': '打出手牌最后的西风，留下的牌只差一张就能和牌。',
        },
      },
      targetId: 'own-hand',
      onlyDiscard: {
        allows: (tile) => tile.kind === 'honor' && tile.honor === 'W',
        otherwise: {
          en: 'Keep that tile for your winning hand. Discard the West wind (西) instead.',
          'zh-HK': '這隻牌先留着，打走手牌最尾的西風。',
          'zh-Hans': '这张牌先留着，打出手牌最后的西风。',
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
          en: 'Watch the next discard. The bot will play the exact tile you need.',
          'zh-HK': ({ hu }) =>
            `留意接下來打出的牌，下一個電腦會打出你聽的那隻牌，然後就會出現「${hu.label}」。`,
          'zh-Hans': ({ hu }) =>
            `留意接下来打出的牌，下一个电脑会打出你听的那张牌，然后就会出现“${hu.label}”。`,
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
          en: ({ hu }) => `Select “${hu.label}” to win with the discarded tile.`,
          'zh-HK': ({ hu }) => `按金色的「${hu.label}」，就用這隻牌食糊。`,
          'zh-Hans': ({ hu }) => `点金色的“${hu.label}”，就用这张牌和牌。`,
        },
      },
      targetId: 'claim-bar',
      claim: 'hu',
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
          en: 'You won on a discard. In your next game, check the minimum faan before you commit to a wait. Some tiles score enough only on a self-draw.',
          'zh-HK': ({ chi, hu }) =>
            `你用別人打出的牌按「${hu.label}」食糊了。下次對局決定叫糊前，記得先看起糊番數，因為有些牌可能要自摸才夠番。做法跟「${chi.label}」、「碰」或「槓」一樣。`,
          'zh-Hans': ({ chi, hu }) =>
            `你用别人打出的牌点“${hu.label}”和牌了。下次对局决定听牌前，记得先看起和番数，因为有些牌可能要自摸才够番。做法跟“${chi.label}”、“碰”或“杠”一样。`,
        },
      },
    },
  ],
};
