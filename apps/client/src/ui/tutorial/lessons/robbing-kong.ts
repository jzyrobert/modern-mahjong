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
    en: 'Win with the tile added to an open triplet.',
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
          en: 'When a player adds a fourth tile to an open triplet, you can win with it if your hand qualifies. This is robbing the kong. It adds 1 faan and can help you reach the table minimum.',
          'zh-HK':
            '對手把翻開的刻子加成槓時，如果這第四隻牌能讓你達標食糊，就可以搶過來。這叫「搶槓」，會多計 1 番，也能幫你達到起糊番數。',
          'zh-Hans':
            '对手把翻开的刻子加成杠时，如果这第四张牌能让你达标和牌，就可以抢过来。这叫“抢杠”，会多计 1 番，也能帮你达到起和番数。',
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
          en: 'Discard the Green dragon (發). You’ll need the 3 of dots to win. The player on your right already has three of them face up.',
          'zh-HK': '打出發財，接下來你需要三筒食糊。坐在你右邊的下家已經翻開了三隻三筒。',
          'zh-Hans': '打出发财，接下来你需要三筒和牌。坐在你右边的下家已经翻开了三张三筒。',
        },
      },
      targetId: 'own-hand',
      onlyDiscard: {
        allows: (tile) => tile.kind === 'honor' && tile.honor === 'F',
        otherwise: {
          en: 'Keep that tile. Discard the Green dragon (發) to set up your wait.',
          'zh-HK': '這隻牌先留着，打出發財準備叫糊。',
          'zh-Hans': '这张牌先留着，打出发财准备听牌。',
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
          en: 'The player on your right is about to add the fourth 3 of dots to their triplet. Watch for your chance to win.',
          'zh-HK': '坐在你右邊的下家快要把第四隻三筒加到刻子上，留意食糊機會。',
          'zh-Hans': '坐在你右边的下家快要把第四张三筒加到刻子上，留意和牌机会。',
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
          en: ({ hu }) =>
            `Select “${hu.label}” to take the 3 of dots and win before the other player completes the upgrade.`,
          'zh-HK': ({ hu }) => `按金色的「${hu.label}」，趕在下家加槓完成前，用這隻三筒食糊。`,
          'zh-Hans': ({ hu }) => `点金色的“${hu.label}”，赶在下家加杠完成前，用这张三筒和牌。`,
        },
      },
      targetId: 'claim-bar',
      claim: 'hu',
      // Resolution check: the engine finalises the rob inside
      // `resolveAndApply` (declareWin chained with `robbingKong: true`).
      // `lastResult.kind === 'win'` + winner=0 + selfDraw=false is
      // the signature; the e2e spec asserts the 搶槓 entry shows up
      // in `lastResult.breakdown` for extra coverage.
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
          en: 'Robbing the kong adds 1 faan. Your hand reached this table’s minimum of 3 faan. You can rob an upgrade to an open triplet, but a concealed set of four is safe.',
          'zh-HK':
            '「搶槓」多計 1 番，讓這手牌剛好達到本枱的 3 番起糊要求。只有加槓可以搶，四隻都在手上的暗槓則很安全。',
          'zh-Hans':
            '“抢杠”多计 1 番，让这手牌刚好达到这张牌桌的 3 番起和要求。只有加杠可以被抢，四张都在手里的暗杠则很安全。',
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
