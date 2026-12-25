import type { Lesson } from '../types';
import { LESSON_COMPLETE } from './_shared';

/**
 * Drawn-game lesson — teach what happens when the wall runs out
 * before any seat wins. The engine resolves to
 * `lastResult: { kind: 'draw', reason: 'wall-empty' }` (see
 * `packages/game-logic/src/actions.ts:226`); the dealer stays put
 * and the hand re-deals. The lesson runs short: intro caption →
 * one user discard → 3 bot turns of natural play (the third bot's
 * draw runs into the empty-wall branch) → drawn-game resolution.
 *
 * Approach (per plan U7):
 * - Reuse `basics`'s seed `5` (the same fixed seed `solo-match.spec.ts`
 *   uses) — `__MAHJONG_TUTORIAL_FORCE_PASS__` is on for the duration
 *   of the lesson, so bots pass every claim window and nobody snipes
 *   a hu off the user's discard.
 * - Truncate the wall to 2 tiles via `prepareState` so the wall
 *   exhausts after exactly two bot draws. The third bot's draw hits
 *   the `wall.length === 0` check in `drawTile` and resolves the
 *   hand. A natural drain at the production wall length is ~17
 *   minutes of bot turns, which is not a lesson-shaped experience.
 *   Wall depth `2` is chosen specifically so the user never gets a
 *   second turn — turn order after seat 0's first discard is
 *   1 → 2 → 3 → 0 → ..., and with wall=2 the third bot (seat 3) is
 *   the one that runs into the empty wall. Anything bigger and the
 *   user lands a mid-lesson turn they'd have to act on (the
 *   tutorial `turnTimeoutMs: 0` disables the auto-discard timer).
 *   The new `__MAHJONG_TEST_WALL_DEPTH__` global (added in the
 *   previous commit) layers on top so Playwright specs can pin the
 *   same depth deterministically — but the lesson itself owns its
 *   production behaviour through this hook rather than relying on a
 *   global side effect at module load.
 * - Step list: intro → "discard to start" (auto-advance on first
 *   user discard) → "watch the wall run out" (anchored on `wall-draw`,
 *   auto-advance when `state.lastResult?.kind === 'draw'`) →
 *   "lesson complete".
 *
 * Why `prepareState` carries production behaviour and the global is
 * test-side: the alternative (a module-level side-effect that sets
 * `globalThis.__MAHJONG_TEST_WALL_DEPTH__`) would fire on import for
 * every lesson registry consumer, including ones that never enter the
 * drawn-game lesson. `prepareState` is the existing lesson lifecycle
 * hook (already used by `robbing-kong.ts`) and keeps the wall mutation
 * scoped to lesson activation. The global hatch still applies AFTER
 * `prepareState` — see `applyTestWallDepth` in `solo-transport.ts` —
 * so a Playwright spec can override the production depth if it wants
 * a different value.
 *
 * Why no further bot scripting: the tutorial-active flow already
 * forces all bots to `passive` and toggles `__MAHJONG_TUTORIAL_FORCE_PASS__`,
 * so passing on every claim window is the default. Passive bots
 * discard their drawn tile (`passiveBot.pickDiscard`) — none of those
 * discards is engineered to land in the user's hand, and the seed-5
 * deal at seat 0 has no two-tile-from-winning shape that an unlucky
 * bot draw could accidentally complete. The lesson resolves to draw
 * deterministically.
 */
export const drawnGameLesson: Lesson = {
  id: 'drawn-game',
  title: {
    en: 'Drawn game',
    'zh-HK': '流局',
    'zh-Hans': '流局',
  },
  blurb: {
    en: "What happens when the wall runs out and nobody's won yet.",
    'zh-HK': '牌牆摸完了，還沒有人食糊，會怎樣？',
    'zh-Hans': '牌墙摸完了，还没有人和牌，会怎么样？',
  },
  seed: 5,
  dealer: 0,
  botScripts: {},
  // Truncate the wall to 2 tiles. The dealer-14 deal is intact;
  // post-first-discard, bot 1 draws (wall→1), bot 2 draws (wall→0),
  // bot 3 attempts a draw, hits the empty-wall branch in `drawTile`
  // (`actions.ts:226-229`), and the hand resolves to
  // `{ kind: 'draw', reason: 'wall-empty' }`. The user never gets a
  // second turn — by design (see the "Why wall=2" note above).
  prepareState: (state) => ({ ...state, wall: state.wall.slice(-2) }),
  steps: [
    {
      id: 'intro',
      caption: {
        title: {
          en: 'Drawn games',
          'zh-HK': '甚麼是流局',
          'zh-Hans': '什么是流局',
        },
        body: {
          en: 'Most hands end with a winner — but if the wall runs out before anyone wins, the hand ends in a draw. Nobody pays anyone, and the same dealer deals the next hand.',
          'zh-HK':
            '一局通常有人食糊。但如果牌牆摸完都沒有人食糊，就是流局：大家都不用付分，下一局由同一個莊家繼續做莊。',
          'zh-Hans':
            '一局通常有人和牌。但如果牌墙摸完都没有人和牌，就是流局：大家都不用付分，下一局由同一个庄家继续坐庄。',
        },
      },
    },
    {
      id: 'discard',
      caption: {
        title: {
          en: 'Discard to start',
          'zh-HK': '打一隻牌開始',
          'zh-Hans': '打一张牌开始',
        },
        body: {
          en: "Tap any tile to throw it away. We've pinned the wall to just a few tiles for this lesson, so you won't be drawing again — your job here is to start the round so we can watch it run out together.",
          'zh-HK':
            '按任何一隻牌打出。這一課的牌牆只留下幾隻牌，所以你不會再輪到摸牌；打出這隻，我們就一起看着牌牆摸完。',
          'zh-Hans':
            '点任意一张牌打出。这一课的牌墙只留下几张牌，所以你不会再轮到摸牌；打出这张，我们就一起看着牌墙摸完。',
        },
      },
      targetId: 'own-hand',
      completedWhen: (state) => (state.discards[0]?.length ?? 0) >= 1,
    },
    {
      id: 'watch',
      caption: {
        title: {
          en: 'Watch the wall run out',
          'zh-HK': '看着牌牆摸完',
          'zh-Hans': '看着牌墙摸完',
        },
        body: {
          en: 'The wall is almost empty. Watch the bots play out the last few tiles — if nobody declares hu before the last tile is drawn, the hand ends in a draw.',
          'zh-HK': '牌牆快空了。看着電腦摸完最後幾隻牌，如果摸到最後一隻都沒有人食糊，就是流局。',
          'zh-Hans': '牌墙快空了。看着电脑摸完最后几张牌，如果摸到最后一张都没有人和牌，就是流局。',
        },
      },
      // Anchor on the wall-draw cue so the highlight halo points the
      // user at the live wall. `WallEdge.tsx` wraps the pulsing cue
      // in a `<TutorialTarget id="wall-draw">` so the reticle can
      // resolve a rect even though it's the bots draining the wall,
      // not the user.
      targetId: 'wall-draw',
      // Auto-advance when the engine resolves to a drawn game. The
      // shape comes from `actions.ts:226-229`: when `drawTile` is
      // called with `state.wall.length === 0`, the reducer flips to
      // `phase: 'resolved'` with `lastResult: { kind: 'draw', reason:
      // 'wall-empty' }`. We gate on `phase: 'resolved'` too so a
      // future engine change that surfaced `lastResult` earlier in
      // the cycle (or set it for non-terminal reasons) wouldn't
      // false-fire the predicate.
      completedWhen: (state) => state.phase === 'resolved' && state.lastResult?.kind === 'draw',
    },
    {
      id: 'complete',
      caption: {
        title: LESSON_COMPLETE,
        body: {
          en: "That's a drawn game. Nobody scored, but nobody lost ground either, and the dealer deals again. In a real four-player match drawn games are fairly common — usually one every few hands when the wait shapes don't line up.",
          'zh-HK':
            '這就是流局。沒有人得分，也沒有人失分，由同一個莊家再做莊。四個人打牌，流局很平常，大家叫的糊都不順時，通常打幾局就會遇到一次。',
          'zh-Hans':
            '这就是流局。没有人得分，也没有人失分，由同一个庄家再坐庄。四个人打牌，流局很平常，大家听的牌都不顺时，通常打几局就会遇到一次。',
        },
      },
    },
  ],
};
