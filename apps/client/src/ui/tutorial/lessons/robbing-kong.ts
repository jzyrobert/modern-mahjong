import type { GameState, Meld, Seat, Tile } from '@mahjong/game-logic';
import type { Lesson, LessonBotScripts } from '../types';
import { LESSON_COMPLETE } from './_shared';

/**
 * Robbing-kong (搶槓) lesson — the user is at shanten-0 single-wait
 * on face 3-pin when the lesson begins; seat 1 has already formed a
 * peng meld of 3-pin and holds the 4th 3-pin in their hand. On
 * seat 1's first own-turn the bot pacing loop consumes the scripted
 * `promotions[0]` entry, fires `declareGangPromoted`, the engine
 * opens the rob window, and the user (the only seat with a winning
 * shape on 3-pin) sees the gold Win button in the claim bar.
 *
 * Why `prepareState` instead of a live peng:
 *   - The natural peng-then-promote chain is essentially
 *     seed-impossible to engineer (search over 1M seeds yielded
 *     0 successes — the 4th W rarely lands at seat 1's first
 *     post-peng wall draw). See `docs/brainstorms/...` /  the U4
 *     plan unit for the empirical detail; the cost-benefit lands
 *     on injecting the meld up-front rather than churning the
 *     wall positioning.
 *   - `prepareState` is a single-shot post-`startHand` transform
 *     scoped to one Lesson field. The `__MAHJONG_TEST_*` family
 *     of hatches in `solo-transport.ts` carries the alternative
 *     test-side hook pattern; this lesson uses the Lesson-shape
 *     extension because the meld-injection is genuinely a *lesson*
 *     property (not a test override), and routing it through a
 *     test global would muddy the boundary.
 *
 * Why `faanMin: 3`:
 *   - The engine's `faanMin` rule is a typed union — `0 | 1 | 3 | 5`
 *     — so the "exactly above-ron-but-at-or-below-rob" threshold
 *     has to land on a permitted value. Seed 25701's user hand
 *     scores `門前清 + 平和 = 2 faan` on a plain ron of 3-pin, and
 *     `搶槓 + 門前清 + 平和 = 3 faan` on the rob. Setting
 *     `faanMin: 3` gates the plain ron (engine pre-passes via
 *     `canScoredHu`) but admits the rob (3 ≥ 3).
 *   - In practice no bot can even discard 3-pin during this lesson
 *     (all 4 copies live on seat 1 after `prepareState`), but the
 *     faan gate is belt-and-braces against future seed changes —
 *     and against the user's own inputs (e.g., the rob CTA only
 *     surfaces when the projected score clears the floor).
 *
 * The dealt 14-tile hand at seed 25701:
 *   6m 7m 8m 2p 4p 5p 5p 7p 8p 9p 4s 5s 6s F
 *
 * The lone F (White dragon) sorts to the end of the hand, so the
 * "discard the last tile" reflex (consistent with the `ron` and
 * `peng` lessons' discard caption) drops F. The remaining 13 tiles
 * are shanten-0 kanchan on 3-pin (the 2p-4p kanchan needs 3p to
 * complete; 5p-5p is the pair; 6m-7m-8m, 7p-8p-9p, 4s-5s-6s are
 * complete chi runs).
 *
 * Step-by-step engine flow when the user follows the captions:
 *   1. User discards F. Engine pre-passes all seats; phase=turn, turn=1.
 *   2. Bot pacing loop fires for seat 1: draws → checks
 *      `__MAHJONG_TEST_BOT_SCRIPTS__[1].promotions[0]` → matches
 *      the precondition (peng meld of 3-pin + 3-pin in hand) →
 *      pops the entry → applies `declareGangPromoted`.
 *   3. Engine opens the rob window
 *      (`state.pendingPromotedGang = { seat: 1, tile: 3-pin, meldIdx: 0 }`).
 *   4. Engine's `legalClaimsFor` restricts non-pass to `hu` only;
 *      `<ClaimBar>` reads `canScoredHu` and shows the Win button
 *      because the rob score (3 faan) clears the floor.
 *   5. User taps Win → engine resolves the rob → `lastResult.kind === 'win'`,
 *      `selfDraw === false`, `faanBreakdown` includes 搶槓.
 */

const WAIT_FACE = { suit: 'pin' as const, rank: 3 as const };

function isWait(t: Tile): boolean {
  return t.kind === 'suit' && t.suit === WAIT_FACE.suit && t.rank === WAIT_FACE.rank;
}

export const robbingKongLesson: Lesson = {
  id: 'robbing-kong',
  title: {
    en: 'Robbing the kong',
    'zh-HK': '搶槓',
    'zh-Hans': '抢杠',
  },
  blurb: {
    en: "Snipe an opponent's promoted gang when the upgrade tile is the one your hand was waiting on.",
    'zh-HK': '對手加槓的牌正是你聽的，就搶過來食糊。',
    'zh-Hans': '对手加杠的牌正是你听的，就抢过来和牌。',
  },
  seed: 25701,
  dealer: 0,
  faanMin: 3,
  botScripts: buildBotScripts(),
  prepareState: (state) => injectSeat1PengAndPromoteTile(state),
  steps: [
    {
      id: 'intro',
      caption: {
        title: {
          en: 'Robbing the kong (搶槓)',
          'zh-HK': '甚麼是搶槓',
          'zh-Hans': '什么是抢杠',
        },
        body: {
          en: "An opponent can promote an existing peng (triple) into a gang (kong) by adding the fourth copy of that tile on their own turn. If YOU were one tile from winning AND that fourth copy is the tile you were waiting on, you can claim 'hu' to rob the kong before it forms — a +1 faan win that snatches the hand out from under them.",
          'zh-HK':
            '對手碰了一組牌，之後自己摸到第四隻，就可以加成槓。如果你正在叫糊，聽的又正是這隻牌，就可以趕在槓成之前搶過來食糊，還多計 1 番。',
          'zh-Hans':
            '对手碰了一组牌，之后自己摸到第四张，就可以加成杠。如果你正在听牌，听的又正是这张牌，就可以赶在杠成之前抢过来和牌，还多计 1 番。',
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
          en: 'Tap the Green dragon (發) at the end of your hand. That leaves you waiting on 3-dots — and the player on your right already has a peng of 3-dots (the meld showing below their name). When they promote that peng to a gang, the rob window opens.',
          'zh-HK':
            '按手牌最尾的發財打出去，你就聽三筒。坐在你右邊的下家已經碰了三筒（就是他名牌下面那組牌），等他把三筒加成槓，你就有機會搶。',
          'zh-Hans':
            '点手牌最后的发财打出去，你就听三筒。坐在你右边的下家已经碰了三筒（就是他名牌下面那组牌），等他把三筒加成杠，你就有机会抢。',
        },
      },
      targetId: 'own-hand',
      onlyDiscard: {
        allows: (tile) => tile.kind === 'honor' && tile.honor === 'F',
        otherwise: {
          en: 'Keep that tile: this lesson is about the wait you get without the Green dragon (發). Tap that one, at the end of your hand.',
          'zh-HK': '這隻先留着。這一課要你打走發財來叫糊，請按手牌最尾那隻發財。',
          'zh-Hans': '这张先留着。这一课要你打出发财来听牌，请点手牌最后那张发财。',
        },
      },
      completedWhen: (state) => (state.discards[0]?.length ?? 0) >= 1,
    },
    {
      id: 'watch',
      caption: {
        title: {
          en: 'Watch the next draw',
          'zh-HK': '看下家摸牌',
          'zh-Hans': '看下家摸牌',
        },
        body: {
          en: "The player on your right is about to draw the 4th 3-dots. They'll try to upgrade their peng to a kong, and the rob window will open for you.",
          'zh-HK': '輪到下家摸牌了。他快要摸到第四隻三筒，會用來加槓，那時你就可以搶。',
          'zh-Hans': '轮到下家摸牌了。他就要摸到第四张三筒，会用来加杠，那时你就可以抢。',
        },
      },
      // Anchor on the wall-draw cue so the user's eye is on the
      // wall as the bot draws. The claim-bar target doesn't mount
      // until the rob window actually opens, so previewing it here
      // would render dead-centre with no halo (same constraint as
      // `claims.ts` / `ron.ts` / `peng.ts`).
      targetId: 'wall-draw',
      completedWhen: (state) => state.pendingPromotedGang !== undefined,
    },
    {
      id: 'rob',
      caption: {
        title: {
          en: 'Rob the kong!',
          'zh-HK': '搶他的槓！',
          'zh-Hans': '抢他的杠！',
        },
        body: {
          en: 'Tap the gold "Win" button to declare hu on the 3-dots your opponent was about to add to their gang. This is 搶槓 — robbing the kong.',
          'zh-HK': ({ hu }) =>
            `下家正想用三筒加槓。按金色的「${hu.label}」，用這隻三筒食糊，這就是搶槓。`,
          'zh-Hans': ({ hu }) =>
            `下家正想用三筒加杠。点金色的“${hu.label}”，用这张三筒和牌，这就是抢杠。`,
        },
      },
      targetId: 'claim-bar',
      // Resolution check: the engine finalises the rob inside
      // `resolveAndApply` (declareWin chained with `robbingKong: true`).
      // `lastResult.kind === 'win'` + winner=0 + selfDraw=false is
      // the signature; the e2e spec asserts the 搶槓 entry shows up
      // in `lastResult.breakdown` for extra coverage.
      claim: 'hu',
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
          en: "Nicely done. Robbing the kong is rare — it only fires when an opponent promotes a peng AND your hand happens to be tenpai on the exact promotion face — but it's a +1 faan steal that turns the tables in one tap. Concealed gangs (4-in-hand) can't be robbed, only promoted-gangs (peng + 1 from the wall).",
          'zh-HK':
            '做得好！搶槓很少見，要對手加槓，而你又剛好聽那隻牌；不過一搶成功就多 1 番，形勢馬上逆轉。只有加槓（碰了再摸到第四隻）可以搶，四隻都在手上的暗槓就不能搶。',
          'zh-Hans':
            '干得漂亮！抢杠很少见，要对手加杠，而你又刚好听那张牌；不过一抢成功就多 1 番，形势马上逆转。只有加杠（碰了再摸到第四张）可以抢，四张都在手里的暗杠就不能抢。',
        },
      },
    },
  ],
};

/**
 * Build the per-seat bot scripts. Seat 1 has a single `promotions`
 * entry queued for its first own-turn — the solo transport's bot
 * pacing loop pops it once the precondition (peng meld of 3-pin +
 * 3-pin in hand) is satisfied. Other seats have no scripted moves;
 * they default to passive discards under the tutorial's forced bot
 * skill override (`joinSoloTutorial` passes
 * `['passive', 'passive', 'passive']`).
 */
function buildBotScripts(): LessonBotScripts {
  return {
    1: {
      promotions: [{ tile: { kind: 'suit', suit: 'pin', rank: 3, copy: 0 } }],
    },
  };
}

/**
 * Inject a pre-built peng meld of 3-pin into seat 1's melds AND
 * place the 4th 3-pin in seat 1's hand, so the lesson can fire the
 * promoted-gang path on seat 1's first own-turn without first
 * playing through a live peng claim.
 *
 * Engineering note: in HK mahjong all four copies of a face share
 * a face but differ in `copy` index (0..3). The four 3-pin tiles
 * are scattered across hands / wall / dead wall in the seeded
 * starting state. We:
 *   1. Pull all four 3-pin copies out of their original locations.
 *   2. Refill the holes in hands 0/2/3 and the dead wall by
 *      popping non-3-pin tiles from the back of the live wall.
 *   3. Shrink seat 1's hand from 13 → 9 (since they've got a
 *      3-tile meld now: 13 - 3 = 10, then push the 4th 3-pin onto
 *      the hand so it sits last in the array → 10 tiles).
 *   4. Push the 3 collected meld tiles into seat 1's melds as a
 *      single `peng` meld with `from = 2` (lesson copy says
 *      "seat 2 discarded it").
 * Tile conservation is asserted by the engine's
 * `assertTileConservation` (called from the parity tests); the
 * total stays at 136.
 */
function injectSeat1PengAndPromoteTile(state: GameState): GameState {
  const hands: Record<Seat, Tile[]> = {
    0: [...state.hands[0]],
    1: [...state.hands[1]],
    2: [...state.hands[2]],
    3: [...state.hands[3]],
  };
  const wall = [...state.wall];
  const deadWall = [...state.deadWall];

  // Collect all 4 copies of the wait face. Remove them in place.
  const collected: Tile[] = [];
  for (const seat of [0, 1, 2, 3] as const) {
    const h = hands[seat];
    for (let i = h.length - 1; i >= 0; i--) {
      if (isWait(h[i]!)) {
        collected.push(h[i]!);
        h.splice(i, 1);
      }
    }
  }
  for (let i = wall.length - 1; i >= 0; i--) {
    if (isWait(wall[i]!)) {
      collected.push(wall[i]!);
      wall.splice(i, 1);
    }
  }
  for (let i = deadWall.length - 1; i >= 0; i--) {
    if (isWait(deadWall[i]!)) {
      collected.push(deadWall[i]!);
      deadWall.splice(i, 1);
    }
  }
  if (collected.length !== 4) {
    throw new Error(
      `robbing-kong prepareState: expected 4 2-sou copies, found ${collected.length}`,
    );
  }

  // Refill non-seat-1 hands + dead wall from the live wall.
  const targetSizes: Record<Seat, number> = { 0: 14, 1: 10, 2: 13, 3: 13 };
  for (const seat of [0, 2, 3] as const) {
    while (hands[seat].length < targetSizes[seat]) {
      const refill = wall.pop();
      if (!refill) throw new Error('robbing-kong prepareState: wall exhausted refilling hand');
      hands[seat].push(refill);
    }
  }
  while (deadWall.length < 14) {
    const refill = wall.pop();
    if (!refill) throw new Error('robbing-kong prepareState: wall exhausted refilling deadWall');
    deadWall.push(refill);
  }

  // Shrink seat 1's hand to 9 tiles (we'll push the 4th wait tile
  // as the 10th to bring it up to target 10). Excess tiles go back
  // to the wall (random non-2-sou tiles).
  while (hands[1].length > targetSizes[1] - 1) {
    const overflow = hands[1].pop();
    if (overflow) wall.push(overflow);
  }
  hands[1].push(collected[3]!);

  // Build the peng meld for seat 1 using the first three collected tiles.
  const pengMeld: Meld = {
    kind: 'peng',
    tiles: [collected[0]!, collected[1]!, collected[2]!],
    from: 2 as Seat,
  };
  const newMelds = {
    ...state.melds,
    1: [...state.melds[1], pengMeld] as Meld[],
  };

  return {
    ...state,
    hands,
    wall,
    deadWall,
    melds: newMelds,
  };
}
