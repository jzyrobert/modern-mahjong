import type { Seat, Tile } from '@mahjong/game-logic';
import { sameFace } from '@mahjong/game-logic';
import type { Lesson, LessonBotScripts } from '../types';
import { LESSON_COMPLETE } from './_shared';

/**
 * Promoted-gang lesson — promote an existing peng meld into a
 * `gang-promoted` meld by drawing the fourth copy of the peng face
 * on a later turn and tapping the new "Promote gang" button. The
 * lesson splits the open-gang content (per plan U6: `open-gang-claim`
 * teaches the discard-claim variant; this lesson teaches the
 * promotion variant).
 *
 * Approach (seed-engineered, no new lifecycle hooks):
 * - Seed `6755` lands seat 0 (dealer) at the sorted opening hand
 *     3m 6m 7m 2p 3p 7p 7p 9p 4s 8s E W N F
 *   — a pair of 7-pin in the middle, an honour singleton F at the
 *   tail. Seat 1 holds the third 7-pin in their opening hand. The
 *   fourth 7-pin sits five tiles deep into the live wall — far
 *   enough that bots' wall draws between the user's two own turns
 *   don't reach it.
 * - User discards F (last sorted tile, mirroring the discard caption
 *   convention used by `peng.ts` / `open-gang-claim.ts`).
 *   `setupAfterFirstDiscard` then scripts seat 1's first discard to
 *   pop the third copy of the user's pair — same reactive shape as
 *   `peng.ts`. At this seed the only pair-with-third-copy
 *   combination is 7-pin / seat 1, so the walk is deterministic and
 *   the 7-pins stay in the hand (`onlyDiscard`).
 * - User pengs seat 1's 7-pin → exposed meld `peng[7p,7p,7p]`. User
 *   discards last sorted tile again (N — North-wind singleton).
 * - Seats 1 → 2 → 3 each take their next natural turn (passive bots,
 *   discarding their drawn tile per `passiveBot.pickDiscard`). None
 *   of those discards lights up a user claim window — the seed
 *   search verified that.
 * - User's next natural draw is the fourth 7-pin (`wall[wallLen-5]`
 *   at deal time — see seed-search rationale below). The new
 *   "Promote gang" button surfaces; tapping it dispatches
 *   `declareGangPromoted`, the engine pops `7p` from hand into the
 *   meld (`gang-promoted[7p,7p,7p,7p]`), draws a replacement from
 *   the dead wall, and bumps `gangReplacementCount`.
 *
 * Why no rob window fires:
 * - `declareGangPromoted` opens a rob window only when an opponent
 *   is shanten-0 on the promoted face. At seed 6755 no opponent has
 *   that shape, so the engine skips the window entirely (engine
 *   short-circuit at `actions.ts:593`) and stays in `phase: 'turn'`
 *   with `phase` never transitioning to `awaitingClaims`. The e2e
 *   spec asserts this explicitly as the "robbing-kong-not-fired
 *   guard" (per plan U6 test scenarios).
 *
 * Seed-search audit trail (mirrors the methodology used for
 * `peng.ts` / `open-gang-claim.ts`):
 * - Search range: 1..10_000. Filter: dealer-seat-0 opening hand has
 *   a pair whose third copy is held by seat 1 (so seat 1's scripted
 *   first discard fires fast), AND the post-peng natural-play
 *   sequence (seat 1 / 2 / 3 each draw + passively discard) does
 *   not surface a user-claimable tile (the engine would park at
 *   `awaitingClaims` waiting on the user, breaking the lesson),
 *   AND wall[wallLen-5] (the user's first post-peng natural draw)
 *   is the fourth copy of the peng face. Three seeds passed the
 *   filter: 6755 (7p), 7873 (1m), 8841 (8s). Chose 6755 as the
 *   earliest hit. The seed-search script is reproducible from the
 *   compiled engine; details live in the PR body.
 */
export const promotedGangLesson: Lesson = {
  id: 'promoted-gang',
  // Seed search ranged over 1..10000 with the engine-driven verifier
  // described above. Seed 6755 is the earliest hit; 7873 and 8841
  // are the alternates surfaced by the same search if a future
  // engine change ever breaks 6755.
  seed: 6755,
  dealer: 0,
  title: {
    en: ({ gang }) => `Promoting a ${gang.label.toLowerCase()}`,
    'zh-HK': '怎樣加槓',
    'zh-Hans': '怎么加杠',
  },
  blurb: {
    en: 'Add a fourth tile to an open triplet.',
    'zh-HK': '碰過的牌，之後自己摸到第四隻，就加成槓。',
    'zh-Hans': '碰过的牌，之后自己摸到第四张，就加成杠。',
  },
  // Bot script is decided at runtime in `setupAfterFirstDiscard`.
  botScripts: {},
  setupAfterFirstDiscard: (state) => {
    const userHand = state.hands[0];
    const pick = pickPengTarget(userHand, [state.hands[1], state.hands[2], state.hands[3]]);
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
          en: ({ gang }) => `Promoting a ${gang.label.toLowerCase()}`,
          'zh-HK': '怎樣加槓',
          'zh-Hans': '怎么加杠',
        },
        body: {
          en: ({ peng, gang }) =>
            `Start with a ${peng.label.toLowerCase()}, an open triplet. If you draw the fourth matching tile later, you can add it to the triplet to make a ${gang.label.toLowerCase()}.`,
          'zh-HK': ({ peng, gang }) =>
            `先從「${peng.label}」出一組翻開的刻子開始。之後如果摸到第四隻同樣的牌，可以加到刻子上變成「${gang.label}」。`,
          'zh-Hans': ({ peng, gang }) =>
            `先从“${peng.label}”出一组翻开的刻子开始。之后如果摸到第四张同样的牌，可以加到刻子上变成“${gang.label}”。`,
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
          en: 'Keep your pairs for the next claim. Choose a single tile to discard, such as a lone wind or dragon.',
          'zh-HK': '留住對子等碰。打出一隻孤張，例如單獨的風牌或三元牌。',
          'zh-Hans': '留住对子等碰。打出一张孤张，例如单独的风牌或三元牌。',
        },
      },
      targetId: 'own-hand',
      onlyDiscard: {
        allows: (tile) => !(tile.kind === 'suit' && tile.suit === 'pin' && tile.rank === 7),
        otherwise: {
          en: 'Keep the pair together. Choose another tile to discard.',
          'zh-HK': '這個對子先留着，改打另一隻牌。',
          'zh-Hans': '这个对子先留着，改打另一张牌。',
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
          en: 'The claim buttons appear when a bot discards the third copy of a tile you have a pair of.',
          'zh-HK': '有電腦打出跟你對子相同的第三隻牌時，按鈕就會出現。',
          'zh-Hans': '有电脑打出跟你对子相同的第三张牌时，按钮就会出现。',
        },
      },
      // Anchor on the shared discard pool — `claim-bar` doesn't
      // mount until the engine parks at the right `awaitingClaims`
      // state, so previewing it here would render dead-centre with
      // no halo (same constraint as `peng.ts` / `open-gang-claim.ts`).
      targetId: 'shared-discards',
      // Advance only when the engine parks at a claim window with a
      // discard from a bot whose face matches one of the user's
      // pairs. Intermediate `awaitingClaims` states resolve via the
      // engine's pre-passes (and #419's tutorial pass-by-default
      // safeguard) without stalling here.
      completedWhen: (state) => {
        if (state.phase !== 'awaitingClaims') return false;
        const ld = state.lastDiscard;
        if (!ld || ld.from === 0) return false;
        const hand = state.hands[0];
        let copies = 0;
        for (const t of hand) if (sameFace(t, ld.tile)) copies++;
        return copies >= 2;
      },
    },
    {
      id: 'claim',
      caption: {
        title: {
          en: ({ peng }) => `Claim the ${peng.label.toLowerCase()}`,
          'zh-HK': '先碰這隻牌',
          'zh-Hans': '先碰这张牌',
        },
        body: {
          en: ({ peng }) =>
            `That discard matches your pair. Select “${peng.label}” to make the open triplet.`,
          'zh-HK': ({ peng }) => `這隻捨牌配成你的對子了。按「${peng.label}」組成翻開的刻子。`,
          'zh-Hans': ({ peng }) => `这张舍牌配成你的对子了。点“${peng.label}”组成翻开的刻子。`,
        },
      },
      targetId: 'claim-bar',
      claim: 'peng',
      // Auto-advance once a peng meld lands in seat 0's melds. We
      // assert the meld *kind* (rather than just `length >= 1`) so
      // an accidental gang claim — surfaced by the same claim bar
      // when the user happens to hold three of the discarded face —
      // doesn't satisfy this step (it would, but it would also
      // short-circuit the rest of the lesson by giving the user a
      // gang outright; the seed eliminates this case but the kind
      // check documents the intent).
      completedWhen: (state) => state.melds[0].some((m) => m.kind === 'peng'),
    },
    {
      id: 'discard-again',
      caption: {
        title: {
          en: ({ peng }) => `Take your post-${peng.label.toLowerCase()} turn`,
          'zh-HK': '碰完再打一隻',
          'zh-Hans': '碰完再打一张',
        },
        body: {
          en: 'The claim brings the turn to you without a draw. Discard a single tile to continue. Watch for the fourth copy on your next draw.',
          'zh-HK': '碰牌後輪到你，不用摸牌。打出一隻孤張繼續對局，下次摸牌留意有沒有第四隻。',
          'zh-Hans': '碰牌后轮到你，不用摸牌。打出一张孤张继续对局，下次摸牌留意有没有第四张。',
        },
      },
      targetId: 'own-hand',
      // Advance once the user has discarded twice (first discard
      // before the peng counted, post-peng discard adds a second
      // entry to `state.discards[0]`).
      completedWhen: (state) => (state.discards[0]?.length ?? 0) >= 2,
    },
    {
      id: 'watch-bots',
      caption: {
        title: {
          en: 'Watch the bots play',
          'zh-HK': '看電腦打牌',
          'zh-Hans': '看电脑打牌',
        },
        body: {
          en: 'Wait for the bots to finish. On your turn, look for a tile that matches your open triplet.',
          'zh-HK': '等電腦打完。輪到你時，留意有沒有跟這組翻開刻子相同的牌。',
          'zh-Hans': '等电脑打完。轮到你时，留意有没有跟这组翻开刻子相同的牌。',
        },
      },
      targetId: 'shared-discards',
      // Wait for all three bots to finish their turns before prompting
      // the user to draw so production 3 s bot pacing does not show a
      // premature "bots are done" caption.
      completedWhen: (state) => state.phase === 'turn' && state.turn === 0 && !state.hasDrawn,
    },
    {
      id: 'draw',
      caption: {
        title: {
          en: 'Draw your next tile',
          'zh-HK': '摸下一隻牌',
          'zh-Hans': '摸下一张牌',
        },
        body: {
          en: 'It’s your turn. Draw from the wall and compare the new tile with your open triplet.',
          'zh-HK': '輪到你了。從牌牆摸一隻牌，看看是不是你那組翻開刻子的第四隻。',
          'zh-Hans': '轮到你了。从牌墙摸一张牌，看看是不是你那组翻开刻子的第四张。',
        },
      },
      // Anchor on the wall-draw cue so the highlight halo points
      // the user at the next-draw stack. The pulsing halo + click
      // handler are already wired up by `WallEdge`; tutorial just
      // adds the anchor reticle.
      targetId: 'wall-draw',
      // Advance once the user has drawn (state.hasDrawn flips
      // true on `drawTile`) — we also gate on it being the user's
      // own turn so the predicate doesn't false-fire on a bot's
      // draw earlier in the round.
      completedWhen: (state) => state.phase === 'turn' && state.turn === 0 && state.hasDrawn,
    },
    {
      id: 'promote',
      caption: {
        title: {
          en: ({ peng, gang }) =>
            `Promote your ${peng.label.toLowerCase()} to a ${gang.label.toLowerCase()}!`,
          'zh-HK': '把碰加成槓！',
          'zh-Hans': '把碰加成杠！',
        },
        body: {
          en: ({ gang }) =>
            `The new tile matches your triplet. Select “Promote ${gang.label.toLowerCase()}” to add it to the set and draw a replacement from the back of the wall.`,
          'zh-HK': '新摸到的牌配成第四隻了。按「加槓」把它加到刻子上，再從牌牆尾補一隻牌。',
          'zh-Hans': '新摸到的牌配成第四张了。点“加杠”把它加到刻子上，再从牌墙尾补一张牌。',
        },
      },
      // Anchor on the new `promote-gang` tutorial target. The
      // button only renders when `promotedGangTile` is set
      // (defined in `Match.tsx`), so the highlight halo only
      // surfaces once the user is actually in the promote-able
      // state — same lazy-mount pattern as `claim-bar`.
      targetId: 'promote-gang',
      // Auto-advance once any seat-0 meld flips to kind
      // `gang-promoted`. The robbing-kong-not-fired guard is
      // implicit: if a rob fired, the engine would resolve the
      // hand to `phase: 'resolved'` with `lastResult.kind === 'win'`
      // before any meld flipped to `gang-promoted` (the meld only
      // upgrades inside `finalizePromotion`, called from the
      // no-robbers fast path or the all-pass branch of
      // `resolveAndApply`). At seed 6755 nobody can rob, so the
      // engine takes the no-robbers fast path inline.
      completedWhen: (state) => state.melds[0].some((m) => m.kind === 'gang-promoted'),
    },
    {
      id: 'complete',
      caption: {
        title: LESSON_COMPLETE,
        body: {
          en: ({ gang }) =>
            `Your triplet is now a ${gang.label.toLowerCase()}. An opponent can win with the fourth tile before the upgrade if it completes their hand and meets the minimum faan. That’s called robbing the kong.`,
          'zh-HK': ({ gang }) =>
            `你的刻子已經變成「${gang.label}」。如果這第四隻牌能讓對手湊齊牌型並達到起糊番數，對手可以在加槓完成前搶過來食糊，這叫「搶槓」。`,
          'zh-Hans': ({ gang }) =>
            `你的刻子已经变成“${gang.label}”。如果这第四张牌能让对手凑齐牌型并达到起和番数，对手可以在加杠完成前抢过来和牌，这叫“抢杠”。`,
        },
      },
    },
  ],
};

/**
 * Look for a pair in the user's hand whose third copy is held by
 * at least one bot. Returns the seat to script and the tile to
 * discard. Walks bots in seat order (1 → 2 → 3) so earlier seats
 * fire sooner — the lesson resolves faster when seat 1 is the
 * holder, which is the engineered case at seed 6755. `null` if
 * no pair-and-third combination exists.
 *
 * Same shape as `peng.ts:pickPengTarget` deliberately — the lesson
 * teaches the *promotion*, not the initial peng, so the peng-setup
 * half mirrors `peng.ts` step-for-step.
 */
function pickPengTarget(
  userHand: readonly Tile[],
  botHands: readonly [readonly Tile[], readonly Tile[], readonly Tile[]],
): { seat: Seat; tile: Tile } | null {
  const seen = new Set<string>();
  const pairs: Tile[] = [];
  for (const t of userHand) {
    const key = faceKey(t);
    if (seen.has(key)) continue;
    seen.add(key);
    let count = 0;
    for (const u of userHand) if (sameFace(u, t)) count++;
    if (count >= 2) {
      pairs.push(t);
    }
  }
  for (const seat of [1, 2, 3] as const) {
    const botHand = botHands[seat - 1];
    if (!botHand) continue;
    for (const tile of pairs) {
      // Skip if the user already holds 4 — peng needs the third,
      // not a fourth copy.
      let inHand = 0;
      for (const u of userHand) if (sameFace(u, tile)) inHand++;
      if (inHand >= 4) continue;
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
