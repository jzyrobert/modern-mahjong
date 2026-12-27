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
    en: 'Promoting a gang',
    'zh-HK': '怎樣加槓',
    'zh-Hans': '怎么加杠',
  },
  blurb: {
    en: 'Upgrade an existing peng to a gang when you draw the fourth copy on a later turn.',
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
          en: 'Promoting a gang',
          'zh-HK': '怎樣加槓',
          'zh-Hans': '怎么加杠',
        },
        body: {
          en: "When you already have a peng (open triple) and then later draw the fourth copy of that same face, you can promote the peng into a gang. It's the slow-cooker version of the open gang — instead of claiming all four in one move from a discard, you stake out the triple first and upgrade it once the fourth copy walks into your hand. The promotion earns you a replacement draw from the back of the wall, same as any gang.",
          'zh-HK':
            '你碰了一組牌，之後自己再摸到第四隻，就可以把它加成槓。這是慢一點的槓法：不是一次過拿齊，而是先碰好三隻，等第四隻自己來。加槓跟其他槓一樣，可以從牌牆尾補一隻牌。',
          'zh-Hans':
            '你碰了一组牌，之后自己再摸到第四张，就可以把它加成杠。这是慢一点的杠法：不是一次拿齐，而是先碰好三张，等第四张自己来。加杠跟其他杠一样，可以从牌墙尾补一张牌。',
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
          en: 'Tap any tile *except* a pair you might want to peng. Your honour tiles at the end of your hand are usually safe — they’re rare singles. Once you discard, the bots will play and one of them will throw a tile that matches a pair in your hand.',
          'zh-HK':
            '按任何一隻牌打出，但不要拆開對子，留着等碰。手牌最尾的番子多數是孤張，打走也不可惜。之後會有電腦打出一隻跟你對子一樣的牌。',
          'zh-Hans':
            '点任意一张牌打出，但不要拆开对子，留着等碰。手牌最后的字牌多半是孤张，打掉也不可惜。之后会有电脑打出一张跟你对子一样的牌。',
        },
      },
      targetId: 'own-hand',
      onlyDiscard: {
        allows: (tile) => !(tile.kind === 'suit' && tile.suit === 'pin' && tile.rank === 7),
        otherwise: {
          en: 'Keep that tile: you need the pair for the peng. Tap another one, such as an honour tile at the end of your hand.',
          'zh-HK': '這隻先留着，這個對子要留來碰。請按另一隻，例如手牌最尾的番子。',
          'zh-Hans': '这张先留着，这个对子要留来碰。请点另一张，比如手牌最后的字牌。',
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
          en: 'The other seats take their turns. When a bot throws a tile matching one of your pairs, the claim bar will light up so you can grab it as a peng — the same flow as the earlier peng lesson.',
          'zh-HK':
            '電腦輪流打牌。一有電腦打出跟你對子一樣的牌，按鈕就會彈出來讓你碰，跟學碰牌那一課一樣。',
          'zh-Hans':
            '电脑轮流打牌。一有电脑打出跟你对子一样的牌，按钮就会弹出来让你碰，跟学碰牌那一课一样。',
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
          en: 'Claim the peng',
          'zh-HK': '先碰這隻牌',
          'zh-Hans': '先碰这张牌',
        },
        body: {
          en: 'A bot just discarded the third copy of one of your pairs. Tap "Peng" to grab it — your pair becomes an exposed triple, and now we wait for the fourth copy to walk into your hand on a later turn.',
          'zh-HK':
            '電腦剛打出第三隻，跟你的對子一樣。按「碰」拿過來，對子就變成翻開的刻子，然後等自己摸到第四隻。',
          'zh-Hans':
            '电脑刚打出第三张，跟你的对子一样。点“碰”拿过来，对子就变成翻开的刻子，然后等自己摸到第四张。',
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
          en: 'Take your post-peng turn',
          'zh-HK': '碰完再打一隻',
          'zh-Hans': '碰完再打一张',
        },
        body: {
          en: "Pengs claim out of order — the engine drops you straight into your turn without drawing. Tap any safe tile (your honour singletons at the end of the hand are easy picks) to keep play moving. The bots will then loop back to you, and the next tile you draw is the one we've been waiting on.",
          'zh-HK':
            '碰完馬上輪到你，不用摸牌。按一隻安全的牌打出，手牌最尾的孤張番子就很合適。三個電腦打完又輪到你，下一隻摸到的，就是我們等的牌。',
          'zh-Hans':
            '碰完马上轮到你，不用摸牌。点一张安全的牌打出，手牌最后的孤张字牌就很合适。三个电脑打完又轮到你，下一张摸到的，就是我们等的牌。',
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
          en: "The other seats take their turns. Once play loops back to you, you'll draw the fourth copy of the face you peng'd.",
          'zh-HK': '電腦輪流打牌。等他們打完一圈輪回你，你就會摸到剛才碰的第四隻牌。',
          'zh-Hans': '电脑轮流打牌。等他们打完一圈轮回你，你就会摸到刚才碰的第四张牌。',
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
          en: "The bots have played their turns; it's back to you. Tap the wall to draw your next tile — at this seed it's the fourth copy of the face you just peng'd, so the promote-gang button will surface as soon as the tile lands in your hand.",
          'zh-HK':
            '電腦都打完了，又輪到你。按牌牆摸牌，我們安排好這隻就是你剛才碰的第四隻。牌一到手，「加槓」按鈕就會出現。',
          'zh-Hans':
            '电脑都打完了，又轮到你。点牌墙摸牌，我们安排好这张就是你刚才碰的第四张。牌一到手，“加杠”按钮就会出现。',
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
          en: 'Promote your peng to a gang!',
          'zh-HK': '把碰加成槓！',
          'zh-Hans': '把碰加成杠！',
        },
        body: {
          en: "You drew the fourth copy of the face you peng'd earlier. Tap the highlighted button to upgrade your open triple into an open gang — the fourth tile slots into the meld, and the engine deals you a replacement tile from the back of the wall.",
          'zh-HK':
            '你摸到剛才碰的第四隻牌了。按「加槓」，第四隻就會放到那組牌上，碰變成槓，然後從牌牆尾補一隻牌給你。',
          'zh-Hans':
            '你摸到刚才碰的第四张牌了。点“加杠”，第四张就会放到那组牌上，碰变成杠，然后从牌墙尾补一张牌给你。',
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
          en: "That's the promoted gang. It feels slower than an open-gang claim because you have to commit to the peng first and then wait for the fourth copy to find you — but the payoff is the same (a four-tile meld plus a replacement draw). One catch: opponents who were one tile from winning on the promotion face get a chance to 'rob the kong' before the gang locks in. The robbing-kong lesson covered that side of the table.",
          'zh-HK':
            '這就是加槓。它比明槓慢，要先碰，再等第四隻自己來，但結果一樣：四隻一組，再補一隻牌。要小心的是，如果有對手叫糊，聽的正是這隻牌，他可以趕在槓成之前「搶槓」。搶槓那一課，你就坐在搶的那一邊。',
          'zh-Hans':
            '这就是加杠。它比明杠慢，要先碰，再等第四张自己来，但结果一样：四张一组，再补一张牌。要小心的是，如果有对手听牌，听的正是这张牌，他可以赶在杠成之前“抢杠”。抢杠那一课，你就坐在抢的那一边。',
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
