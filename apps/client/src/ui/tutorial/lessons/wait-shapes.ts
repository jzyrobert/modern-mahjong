import type { GameState, Seat, Tile } from '@mahjong/game-logic';
import { tileId } from '@mahjong/game-logic';
import type { Lesson } from '../types';
import { LESSON_COMPLETE } from './_shared';

/**
 * Wait-shapes (聽牌形) lesson — the first strategy probe in the
 * curriculum. Teaches the four canonical tenpai shapes:
 *
 *   - kanchan  (嵌張): closed-middle gap (e.g. 6s _ 8s, waiting on 7s)
 *   - ryanmen  (兩面): two-sided open run (e.g. 7p-8p, waiting on 6p/9p)
 *   - shanpon  (雙碰): pair-pair, waiting on either pair's third copy
 *   - tanki    (單釣): single-tile pair wait (4 melds + an isolated tile)
 *
 * Per plan U8 (`docs/plans/2026-05-20-001-...`) this lesson was the
 * original strategy probe — shipped against the single-`prepareState`
 * shell with three shapes living as prose. U2 of plan
 * `docs/plans/2026-05-21-002-feat-strategy-shell-extension-plan.md`
 * backports it onto the `setupBeforeStep` hook (U1) so all four wait
 * shapes are now live engineered hands rather than three of them
 * existing only as caption text. Same lesson flow + caption rhythm; the
 * difference is the user sees a distinct shanten-0 hand on screen for
 * every shape step.
 *
 * Lesson flow:
 *   1. intro caption (read-and-advance, no `completedWhen`)
 *   2. discard the tail honor (auto-advance on first own discard);
 *      after the discard the 13-tile hand is shanten-0 kanchan,
 *      `waitTiles` returns [7s], and `<ReadyHandBadge>` mounts.
 *   3. watch caption — wait for all three bots to finish their turns
 *      (`phase === 'turn' && turn === 0 && !hasDrawn`) so production
 *      3 s bot pacing cannot emit late deltas that overwrite the
 *      staged hands in steps 4–7.
 *   4. kanchan caption — the hand the user just produced by discarding
 *      W is the kanchan example. No `setupBeforeStep` here; the
 *      lesson's `prepareState` already set up the right shape.
 *   5. ryanmen caption — `setupBeforeStep` swaps in a new 13-tile
 *      shanten-0 hand whose waits are 6p / 9p (two-sided run on 7p-8p).
 *   6. shanpon caption — swap to a hand with two pairs (9m-9m + 5p-5p)
 *      plus three complete melds; waits = 9m or 5p.
 *   7. tanki caption — swap to a hand with four complete melds plus a
 *      lone 5s; wait = 5s.
 *   8. lesson-complete dismissal (R14 — strategy lesson ends without
 *      driving the engine to a terminal state).
 *
 * CTA convention chosen: every read-and-advance step **omits**
 * `completedWhen` so the default "Got it" CTA renders
 * (`TutorialOverlay.tsx:283` — the Next button is hidden when
 * `completedWhen` is set, so manual-advance steps must omit it).
 * Applied uniformly across intro + four shape captions + complete.
 *
 * Safety invariant (per U1 Approach): `setupBeforeStep` updates the
 * React mirror of engine state via `useGame.setState`, NOT the
 * authoritative state owned by the solo transport. Safe here because
 * the `watch` step waits until all three bots finish their turns and
 * play returns to seat 0 (`phase === 'turn' && turn === 0 && !hasDrawn`),
 * so no engine emit fires between step entry and step exit for the four
 * shape captions (`__MAHJONG_TUTORIAL_FORCE_PASS__` keeps bots passive
 * and `turnTimeoutMs: 0` disables auto-discard re-emits). The staged
 * hand therefore persists visually until the user taps Got it / leaves
 * the lesson.
 *
 * The 14-tile dealer hand installed by `prepareState`:
 *   1m 2m 3m 4m 5m 6m 1p 2p 3p 5s 5s 6s 8s + W (west wind)
 *
 * Decomposition of the post-discard 13-tile hand (after dropping W):
 *   chi 1m-2m-3m + chi 4m-5m-6m + chi 1p-2p-3p + pair 5s-5s + kanchan 6s_8s
 *   → shanten 0, single wait on 7s. (Verified via `waitTiles`.)
 */

const KANCHAN_DEALER_14: readonly Tile[] = [
  { kind: 'suit', suit: 'man', rank: 1, copy: 0 },
  { kind: 'suit', suit: 'man', rank: 2, copy: 0 },
  { kind: 'suit', suit: 'man', rank: 3, copy: 0 },
  { kind: 'suit', suit: 'man', rank: 4, copy: 0 },
  { kind: 'suit', suit: 'man', rank: 5, copy: 0 },
  { kind: 'suit', suit: 'man', rank: 6, copy: 0 },
  { kind: 'suit', suit: 'pin', rank: 1, copy: 0 },
  { kind: 'suit', suit: 'pin', rank: 2, copy: 0 },
  { kind: 'suit', suit: 'pin', rank: 3, copy: 0 },
  { kind: 'suit', suit: 'sou', rank: 5, copy: 0 },
  { kind: 'suit', suit: 'sou', rank: 5, copy: 1 },
  { kind: 'suit', suit: 'sou', rank: 6, copy: 0 },
  { kind: 'suit', suit: 'sou', rank: 8, copy: 0 },
  // Honor at the tail — the discard-step caption asks the user to
  // drop the last tile. After dropping W the remaining 13 tiles are
  // shanten 0 with a single kanchan wait on 7-sou.
  { kind: 'honor', honor: 'W', copy: 0 },
];

/**
 * Ryanmen example — three complete chows + a pair + a two-sided 7p-8p
 * partial. Decomposition:
 *   chi 2m-3m-4m + chi 5m-6m-7m + chi 2p-3p-4p + pair 5s-5s + ryanmen 7p-8p
 * Waits: 6p OR 9p (2 tiles, the canonical "two-sided open run" shape).
 */
const RYANMEN_HAND_13: readonly Tile[] = [
  { kind: 'suit', suit: 'man', rank: 2, copy: 0 },
  { kind: 'suit', suit: 'man', rank: 3, copy: 0 },
  { kind: 'suit', suit: 'man', rank: 4, copy: 0 },
  { kind: 'suit', suit: 'man', rank: 5, copy: 0 },
  { kind: 'suit', suit: 'man', rank: 6, copy: 0 },
  { kind: 'suit', suit: 'man', rank: 7, copy: 0 },
  { kind: 'suit', suit: 'pin', rank: 2, copy: 0 },
  { kind: 'suit', suit: 'pin', rank: 3, copy: 0 },
  { kind: 'suit', suit: 'pin', rank: 4, copy: 0 },
  { kind: 'suit', suit: 'sou', rank: 5, copy: 0 },
  { kind: 'suit', suit: 'sou', rank: 5, copy: 1 },
  { kind: 'suit', suit: 'pin', rank: 7, copy: 0 },
  { kind: 'suit', suit: 'pin', rank: 8, copy: 0 },
];

/**
 * Shanpon example — one pung + two chows + two pairs. Decomposition:
 *   pung 1m-1m-1m + chi 2p-3p-4p + chi 5s-6s-7s + pair 9m-9m + pair 5p-5p
 * Waits: 9m OR 5p (2 tiles, each completes one pair into a triplet
 * with the other staying as the eyes).
 */
const SHANPON_HAND_13: readonly Tile[] = [
  { kind: 'suit', suit: 'man', rank: 1, copy: 0 },
  { kind: 'suit', suit: 'man', rank: 1, copy: 1 },
  { kind: 'suit', suit: 'man', rank: 1, copy: 2 },
  { kind: 'suit', suit: 'pin', rank: 2, copy: 0 },
  { kind: 'suit', suit: 'pin', rank: 3, copy: 0 },
  { kind: 'suit', suit: 'pin', rank: 4, copy: 0 },
  { kind: 'suit', suit: 'sou', rank: 5, copy: 0 },
  { kind: 'suit', suit: 'sou', rank: 6, copy: 0 },
  { kind: 'suit', suit: 'sou', rank: 7, copy: 0 },
  { kind: 'suit', suit: 'man', rank: 9, copy: 0 },
  { kind: 'suit', suit: 'man', rank: 9, copy: 1 },
  { kind: 'suit', suit: 'pin', rank: 5, copy: 0 },
  { kind: 'suit', suit: 'pin', rank: 5, copy: 1 },
];

/**
 * Tanki example — one pung + three chows + a lone tile. Decomposition:
 *   pung 1m-1m-1m + chi 2m-3m-4m + chi 5p-6p-7p + chi 7s-8s-9s + lone 5s
 * Waits: 5s (1 tile, the pair-completing single).
 */
const TANKI_HAND_13: readonly Tile[] = [
  { kind: 'suit', suit: 'man', rank: 1, copy: 0 },
  { kind: 'suit', suit: 'man', rank: 1, copy: 1 },
  { kind: 'suit', suit: 'man', rank: 1, copy: 2 },
  { kind: 'suit', suit: 'man', rank: 2, copy: 0 },
  { kind: 'suit', suit: 'man', rank: 3, copy: 0 },
  { kind: 'suit', suit: 'man', rank: 4, copy: 0 },
  { kind: 'suit', suit: 'pin', rank: 5, copy: 0 },
  { kind: 'suit', suit: 'pin', rank: 6, copy: 0 },
  { kind: 'suit', suit: 'pin', rank: 7, copy: 0 },
  { kind: 'suit', suit: 'sou', rank: 7, copy: 0 },
  { kind: 'suit', suit: 'sou', rank: 8, copy: 0 },
  { kind: 'suit', suit: 'sou', rank: 9, copy: 0 },
  { kind: 'suit', suit: 'sou', rank: 5, copy: 0 },
];

export const waitShapesLesson: Lesson = {
  id: 'wait-shapes',
  title: {
    en: 'Wait shapes',
    'zh-HK': '叫糊型態',
    'zh-Hans': '听牌形态',
  },
  blurb: {
    en: 'Recognise the four classic tenpai shapes — kanchan, ryanmen, shanpon, tanki.',
    'zh-HK': '認識四種基本的叫糊：嵌張、兩面、雙碰、單釣。',
    'zh-Hans': '四种基本听牌：嵌张、两面听、双碰、单钓。',
  },
  // Seed is arbitrary — `prepareState` replaces seat 0's hand
  // wholesale, so the seeded deal only matters for the bots / wall.
  // Reuse `basics`'s seed `5` so other deterministic side effects
  // (opening dice, wall layout for the bot turns we don't reach)
  // match the seed everything else in the e2e suite uses.
  seed: 5,
  dealer: 0,
  // Passive bots are forced by the tutorial flow; no scripted moves
  // needed because the lesson never runs past the user's first
  // discard.
  botScripts: {},
  prepareState: (state) => installSeat0Hand(state, KANCHAN_DEALER_14),
  steps: [
    {
      id: 'intro',
      caption: {
        title: {
          en: 'Reading your waits',
          'zh-HK': '看清自己等哪隻牌',
          'zh-Hans': '看清自己等哪张牌',
        },
        body: {
          en: 'Once your hand is one tile away from winning — 聽牌 (tenpai) — the shape of the missing piece matters. A wait on one closed-middle tile is much narrower than a wait on a two-sided open run. This lesson walks through the four classic shapes: kanchan, ryanmen, shanpon, and tanki — with a fresh example hand for each.',
          'zh-HK':
            '還差一隻牌就食糊，就是「叫糊」。差的是哪種牌，機會可以相差很遠：只等中間一款，就比兩頭都合用窄得多。這一課用四副牌，逐一看嵌張、兩面、雙碰和單釣。',
          'zh-Hans':
            '还差一张牌就和牌，就是“听牌”。差的是哪种牌，机会可以相差很远：只等中间一种，就比两头都合用窄得多。这一课用四副牌，逐个看嵌张、两面听、双碰和单钓。',
        },
      },
    },
    {
      id: 'discard',
      caption: {
        title: {
          en: 'Drop the West wind',
          'zh-HK': '打走西風',
          'zh-Hans': '打出西风',
        },
        body: {
          en: "We've rigged your hand so dropping the lone wind tile at the end leaves you tenpai. Tap the West wind (西) at the end of your hand to discard it — the gold 聽 badge will appear above your melds row once you're in a ready shape.",
          'zh-HK':
            '這副牌已經安排好，打走最尾那隻孤單的西風就叫糊。按手牌最尾的西風打出去，叫糊之後，畫面上會出現叫糊標記，列出你聽的牌。',
          'zh-Hans':
            '这副牌已经安排好，打出最后那张孤零零的西风就听牌。点手牌最后的西风打出去，听牌之后，画面上会出现听牌标记，列出你听的牌。',
        },
      },
      targetId: 'own-hand',
      onlyDiscard: {
        allows: (tile) => tile.kind === 'honor' && tile.honor === 'W',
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
          en: "The other seats take their turns while your hand sits ready on 7-sou. Once play loops back to you, we'll look at each of the four classic wait shapes.",
          'zh-HK':
            '電腦輪流打牌，你手上已經叫糊等七索。等他們打完一圈輪回你，我們再逐一看四種叫糊型態。',
          'zh-Hans':
            '电脑轮流打牌，你手里已经听牌等七索。等他们打完一圈轮回你，我们再逐个看四种听牌形态。',
        },
      },
      targetId: 'shared-discards',
      // Wait for all three bots to finish their turns before staging
      // wait shapes so production 3 s bot pacing cannot emit a late
      // delta that overwrites `setupBeforeStep`.
      completedWhen: (state) => state.phase === 'turn' && state.turn === 0 && !state.hasDrawn,
    },
    {
      id: 'kanchan',
      caption: {
        title: {
          en: '1 / 4 — Kanchan (嵌張)',
          'zh-HK': '1 / 4 — 嵌張',
          'zh-Hans': '1 / 4 — 嵌张',
        },
        body: {
          en: "Look at the badge: you're waiting on 7-sou — that's a kanchan, a closed-middle gap. The wait tile sits between the 6-sou and 8-sou you're holding. Kanchan waits are narrow (only the inner tile completes them) — 4 copies of one face in the deck at best, and any already-discarded copies cut into that.",
          'zh-HK':
            '看看標記：你聽七索，這叫嵌張，即是等中間那隻。你手上有六索和八索，只差中間的七索。嵌張機會比較少，只有這一款合用，最多四隻，已經打出來的還要扣掉。',
          'zh-Hans':
            '看看标记：你听七索，这叫嵌张，也就是等中间那张。你手里有六索和八索，只差中间的七索。嵌张机会比较少，只有这一种合用，最多四张，已经打出来的还要扣掉。',
        },
      },
      targetId: 'ready-hand-badge',
    },
    {
      id: 'ryanmen',
      caption: {
        title: {
          en: '2 / 4 — Ryanmen (兩面)',
          'zh-HK': '2 / 4 — 兩面',
          'zh-Hans': '2 / 4 — 两面听',
        },
        body: {
          en: "Fresh hand: now you're holding 7-pin 8-pin and the badge shows waits on 6-pin OR 9-pin. That's a ryanmen — a two-sided open run, accepting the tile on either end. Twice the deck coverage of a kanchan (up to 8 copies across two faces). When you're shaping a hand from scratch, prefer building toward open runs like this over closed gaps — the ryanmen is the strongest of the open-wait shapes.",
          'zh-HK':
            '換了一副牌：你手上有七筒、八筒，標記顯示聽六筒或九筒。這叫兩面，順子的兩頭都接得上。兩款牌最多八隻，機會是嵌張的兩倍。砌牌時，盡量留這種兩頭都接得上的，少留中間缺一隻的，四種之中兩面最好。',
          'zh-Hans':
            '换了一副牌：你手里有七筒、八筒，标记显示听六筒或九筒。这叫两面听，顺子的两头都接得上。两种牌最多八张，机会是嵌张的两倍。组牌时，尽量留这种两头都接得上的，少留中间缺一张的，四种之中两面听最好。',
        },
      },
      targetId: 'ready-hand-badge',
      setupBeforeStep: (state) => installSeat0Hand(state, RYANMEN_HAND_13),
    },
    {
      id: 'shanpon',
      caption: {
        title: {
          en: '3 / 4 — Shanpon (雙碰)',
          'zh-HK': '3 / 4 — 雙碰',
          'zh-Hans': '3 / 4 — 双碰',
        },
        body: {
          en: "New hand again. You're holding two pairs — 9-man 9-man and 5-pin 5-pin — alongside three complete melds. The badge shows waits on 9-man OR 5-pin: whichever lands first becomes the third copy that completes one pair into a triplet, and the other pair stays as the eyes. That's a shanpon (pair-pair) wait — up to 4 copies across two faces, but each pair locks up two tiles you can't safely discard.",
          'zh-HK':
            '又換一副：三組牌已經湊齊，另外有兩對，九萬和五筒。標記顯示聽九萬或五筒，哪一隻先來，那一對就變成刻子，另一對做眼。這叫雙碰，兩款牌加起來最多四隻，而且兩對都不能拆來打。',
          'zh-Hans':
            '又换一副：三组牌已经凑齐，另外有两对，九万和五筒。标记显示听九万或五筒，哪一张先来，那一对就变成刻子，另一对做将。这叫双碰，两种牌加起来最多四张，而且两对都不能拆来打。',
        },
      },
      targetId: 'ready-hand-badge',
      setupBeforeStep: (state) => installSeat0Hand(state, SHANPON_HAND_13),
    },
    {
      id: 'tanki',
      caption: {
        title: {
          en: '4 / 4 — Tanki (單釣)',
          'zh-HK': '4 / 4 — 單釣',
          'zh-Hans': '4 / 4 — 单钓',
        },
        body: {
          en: "Final shape: four complete melds and a single lone 5-sou, waiting on its pair. The badge confirms a one-tile wait on 5-sou. That's a tanki (single-tile) wait — the inverse of a shanpon. Tanki waits are flexible (you can swap which face you wait on by holding a different singleton) but the narrowest of all: you hold one copy yourself, so at most 3 are left. Often the wait of last resort when the rest of your hand froze early.",
          'zh-HK':
            '最後一種：四組牌都湊齊了，只剩一隻孤單的五索，等另一隻來配成對。標記顯示只聽五索，這叫單釣，跟雙碰剛好相反。單釣很靈活，換另一隻孤張，就改聽另一款；但機會最少，自己已經拿着一隻，外面最多剩三隻。多數是其他牌都定了，才用這一招。',
          'zh-Hans':
            '最后一种：四组牌都凑齐了，只剩一张孤零零的五索，等另一张来配成对。标记显示只听五索，这叫单钓，跟双碰刚好相反。单钓很灵活，换另一张孤张，就改听另一种；但机会最少，自己已经拿着一张，外面最多剩三张。多半是其他牌都定了，才用这一招。',
        },
      },
      targetId: 'ready-hand-badge',
      setupBeforeStep: (state) => installSeat0Hand(state, TANKI_HAND_13),
    },
    {
      id: 'complete',
      caption: {
        title: LESSON_COMPLETE,
        body: {
          en: "That's the four-shape vocabulary. When you're scoring your own hand in flight, look for the wait shape you're heading into — ryanmen for speed, shanpon for blocking opponents, tanki for flexibility, kanchan only when the deck still has the inner tile available. Reading opponents' waits comes later — for now, just being able to name your own is a big step up.",
          'zh-HK':
            '四種叫糊都認識了。砌牌時，想想自己會叫成哪一種：想快就兩面，想扣住對手的牌就雙碰，想靈活就單釣，中間那隻還有得等，才好用嵌張。猜對手聽甚麼可以遲些再學，先說得出自己的，已經進步很多。',
          'zh-Hans':
            '四种听牌都认识了。组牌时，想想自己会听成哪一种：想快就两面听，想扣住对手的牌就双碰，想灵活就单钓，中间那张还有剩，才好用嵌张。猜对手听什么可以晚点再学，先说得出自己的，已经进步很多。',
        },
      },
    },
  ],
};

/**
 * Replace seat 0's hand with `target`, preserving the 136-tile multiset
 * invariant. Strategy: for each target tile, locate one matching copy
 * somewhere on the board (in any hand, the wall, or the dead wall),
 * swap it with whatever currently sits at seat 0's hand position.
 * Tiles that get displaced from seat 0 cascade into the donor location.
 *
 * Accepts any `target` length so the same helper drives the 14-tile
 * dealer setup (via `prepareState`) and the 13-tile post-discard
 * swaps (via per-step `setupBeforeStep` for ryanmen / shanpon / tanki).
 *
 * Approach: build a `targetIds` multiset (using `tileId` keys),
 * walk seat 0's current hand and either keep tiles that are needed or
 * mark them as surplus. The donor pool is the other three hands +
 * wall + deadWall + bot discards (`discards[1..3]`), scanned in that
 * order. Including bot discards ensures `setupBeforeStep` never throws
 * if a bot discarded a needed `tileId` during the `watch` cycle, while
 * swapping with `surplus` preserves every seat's discard count. Throws
 * if a required tile cannot be found — that would indicate a
 * target-hand typo (e.g. asking for 5 copies of one face). When
 * `target.length` matches the current seat-0 hand length the surplus /
 * deficit counts balance exactly; when they differ (we don't currently
 * use mismatched lengths, but the helper allows it), surplus tiles are
 * returned to the donor pool and any shortfall is taken without backfill.
 */
export function installSeat0Hand(state: GameState, target: readonly Tile[]): GameState {
  const hands: Record<Seat, Tile[]> = {
    0: [...state.hands[0]],
    1: [...state.hands[1]],
    2: [...state.hands[2]],
    3: [...state.hands[3]],
  };
  const discards: Record<Seat, Tile[]> = {
    0: [...state.discards[0]],
    1: [...state.discards[1]],
    2: [...state.discards[2]],
    3: [...state.discards[3]],
  };
  let lastDiscard = state.lastDiscard;
  const wall = [...state.wall];
  const deadWall = [...state.deadWall];

  // Build the multiset of target tile-ids (tileId encodes face+copy).
  const need: Map<number, number> = new Map();
  for (const t of target) {
    const id = tileId(t);
    need.set(id, (need.get(id) ?? 0) + 1);
  }

  // Pass 1: discount tiles already in seat 0's hand that match the
  // need set; pull them aside as `keep`. Leftovers in seat 0 go to
  // `surplus` (they'll be pushed back into the donor pool).
  const keep: Tile[] = [];
  const surplus: Tile[] = [];
  for (const t of hands[0]) {
    const id = tileId(t);
    const remaining = need.get(id) ?? 0;
    if (remaining > 0) {
      keep.push(t);
      need.set(id, remaining - 1);
    } else {
      surplus.push(t);
    }
  }

  // Pass 2: for each still-needed tile, find one in the donor pool
  // (other hands → wall → deadWall → bot discards) and pull it.
  // Replace the donor slot with one of `surplus` (so the donor
  // location keeps its count) until surplus is exhausted, then splice
  // the donor slot when no surplus is left. This works for both
  // equal-length replacements (full swap, no net change in counts
  // anywhere) and shrink/grow replacements (surplus drains first,
  // then we splice).
  const acquired: Tile[] = [];
  const donorBuckets: Array<{ tiles: Tile[]; discardSeat?: Seat }> = [
    { tiles: hands[1] },
    { tiles: hands[2] },
    { tiles: hands[3] },
    { tiles: wall },
    { tiles: deadWall },
    { tiles: discards[1], discardSeat: 1 },
    { tiles: discards[2], discardSeat: 2 },
    { tiles: discards[3], discardSeat: 3 },
  ];
  for (const [id, count] of need) {
    for (let k = 0; k < count; k++) {
      let found = false;
      for (const bucket of donorBuckets) {
        const { tiles, discardSeat } = bucket;
        for (let i = 0; i < tiles.length; i++) {
          if (tileId(tiles[i]!) === id) {
            acquired.push(tiles[i]!);
            const replacement = surplus.pop();
            if (replacement) {
              tiles[i] = replacement;
              if (
                discardSeat !== undefined &&
                lastDiscard &&
                lastDiscard.from === discardSeat &&
                tileId(lastDiscard.tile) === id
              ) {
                lastDiscard = { ...lastDiscard, tile: replacement };
              }
            } else {
              tiles.splice(i, 1);
            }
            found = true;
            break;
          }
        }
        if (found) break;
      }
      if (!found) {
        throw new Error(
          `wait-shapes installSeat0Hand: required tile id ${id} not found on the board`,
        );
      }
    }
  }

  // Any surplus tiles still floating (when target shrank seat 0's
  // hand) need a home — push them onto the wall to preserve the
  // 136-tile invariant. Today we only call with target.length 13 or
  // 14, and seat 0's current hand is always 13 or 14, so surplus is
  // either empty or matches the deficit and gets fully consumed
  // above. Keep the fallback for safety.
  while (surplus.length > 0) {
    wall.push(surplus.pop()!);
  }

  hands[0] = [...keep, ...acquired];

  return {
    ...state,
    hands,
    discards,
    ...(lastDiscard !== state.lastDiscard ? { lastDiscard } : {}),
    wall,
    deadWall,
  };
}
