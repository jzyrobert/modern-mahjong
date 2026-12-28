import type { GameState, HandResult, Meld, Tile } from '@mahjong/game-logic';
import { scoreHand } from '@mahjong/game-logic';
import type { Lesson } from '../types';
import { LESSON_COMPLETE } from './_shared';

/**
 * Scoring-intro (番數入門) lesson — second strategy lesson in the
 * curriculum (after `wait-shapes`). Walks the player through six
 * deterministic example hands, each captioned with the specific
 * faan rules the engine credits. Pedagogical aim: introduce what
 * counts as scoring weight in HK mahjong.
 *
 * Per plan U3 of `docs/plans/2026-05-21-002-feat-strategy-shell-extension-plan.md`,
 * this lesson exercises the `setupBeforeStep` hook (U1) at scale: six
 * staged engine-resolved states, one per faan rule, each surfaced as
 * `phase: 'resolved'` with a populated `lastResult.faanBreakdown`.
 * The ResultPanel renders the winning hand + breakdown for each.
 *
 * Faan rules demonstrated (chosen for beginner recognisability):
 *   1. 平和 (all sequences, 1 faan) + 門前清 (concealed, 1) — plain
 *      all-chow ron win.
 *   2. 對對和 (all triplets, 3 faan) — with one exposed peng so the
 *      engine doesn't promote to 四暗刻.
 *   3. 混一色 (mixed one-suit, 3 faan) + 門前清 — single suit + honors.
 *   4. 清一色 (full flush, 7 faan) + 門前清 — single suit, no honors.
 *   5. 自摸 (self-draw, 1 faan) + 平和 + 門前清 — concealed all-chow
 *      self-draw stacks three patterns.
 *   6. 海底撈月 (last tile, 1 faan) + 平和 + 門前清 + 自摸 — same shape
 *      as #5 but the wall has emptied, so the engine credits 海底撈月
 *      on top of self-draw.
 *
 * Why hand-construct `lastResult` (option (a) from the plan's Open
 * Implementation Question rather than driving the engine through a
 * synthetic `declareWin`): `declareWin` has strict preconditions
 * (`phase === 'turn'`, `hasDrawn`, `drewThisTurn`, lastDiscard for
 * ron, …) that would force us to engineer six fully-valid mid-turn
 * states. The engine's `scoreHand` helper is exported as a pure
 * function — we feed it a synthetic minimal state with the right
 * hand + melds + wall + winning-tile + selfDraw, and pin the
 * resulting `{faan, breakdown}` onto `state.lastResult`. Same
 * breakdown shape the engine would produce, fraction of the
 * staging cost. Mirror-only (per U1 safety invariant) — no engine
 * emit fires between step entry and step exit during this lesson, so
 * the staged states persist visually until the user taps Got it.
 *
 * `setupBeforeStep` uniformly on every example step (option B from
 * the plan): no `prepareState`, no asymmetry between step 1 and
 * steps 2..6. Each step independently injects a freshly-built
 * resolved state.
 *
 * CTA convention (per TutorialOverlay.tsx:283 — the Next button is
 * hidden when `completedWhen` is set): every step OMITS
 * `completedWhen` so the default "Got it" / "Done" CTAs render.
 * All steps advance manually.
 */

// ───────────────────────────────────────────────────────────────────
// Hand definitions. Each entry describes one winning hand:
//   - `concealed14` — the 14-tile concealed hand at the moment of
//     resolution (after `declareWin` would have appended the winning
//     tile). Used for the engine state mirror (`state.hands[0]`).
//   - `winningTile` — face of the tile that completed the win.
//   - `selfDraw` — whether the win is a self-draw (drives the 自摸
//     entry).
//   - `melds` — exposed melds the winner is sitting on (for hands
//     with exposed peng / chi etc).
//   - `emptyWall` — if true, mark the live wall as empty so 海底撈月
//     fires.
// ───────────────────────────────────────────────────────────────────

interface ExampleHand {
  concealed14: readonly Tile[];
  winningTile: Tile;
  selfDraw: boolean;
  melds?: readonly Meld[];
  emptyWall?: boolean;
}

const t = {
  m: (rank: number, copy = 0): Tile => ({
    kind: 'suit',
    suit: 'man',
    rank: rank as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9,
    copy: copy as 0 | 1 | 2 | 3,
  }),
  p: (rank: number, copy = 0): Tile => ({
    kind: 'suit',
    suit: 'pin',
    rank: rank as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9,
    copy: copy as 0 | 1 | 2 | 3,
  }),
  s: (rank: number, copy = 0): Tile => ({
    kind: 'suit',
    suit: 'sou',
    rank: rank as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9,
    copy: copy as 0 | 1 | 2 | 3,
  }),
  Z: (copy = 0): Tile => ({ kind: 'honor', honor: 'Z', copy: copy as 0 | 1 | 2 | 3 }),
};

/**
 * 平和 example — pure all-sequences ron. Pre-win 13:
 *   1m2m3m + 4m5m6m + 2p3p4p + 6p7p + 5s5s.
 * Ron 5p completes 5p6p7p. Final 14:
 *   1m2m3m + 4m5m6m + 2p3p4p + 5p6p7p + 5s5s.
 * 4 chows + non-yakuhai pair (5s5s) → 平和 (1 faan). Concealed
 * throughout → 門前清 (1 faan). Total 2 faan.
 */
const PINGHU_HAND: ExampleHand = {
  concealed14: [
    t.m(1),
    t.m(2),
    t.m(3),
    t.m(4),
    t.m(5),
    t.m(6),
    t.p(2),
    t.p(3),
    t.p(4),
    t.p(5),
    t.p(6),
    t.p(7),
    t.s(5, 0),
    t.s(5, 1),
  ],
  winningTile: t.p(5),
  selfDraw: false,
};

/**
 * 對對和 example — all triplets with ONE exposed peng so the engine
 * doesn't promote to 四暗刻. Exposed peng: 9s9s9s claimed.
 * Concealed 11 (post-win, with winning tile included): 1m1m1m +
 * 5p5p5p + 4m4m4m + 7s7s. Ron 4m completes 4m4m4m from 4m4m pair.
 * Final 14 = exposed peng 9s9s9s + concealed 1m1m1m + 5p5p5p +
 * 4m4m4m + 7s7s. All triplets + pair → 對對和 (3 faan).
 *
 * The claimed 9s peng rules out 四暗刻, so the engine scores 對對和.
 */
const TOITOI_HAND: ExampleHand = {
  concealed14: [
    t.m(1, 0),
    t.m(1, 1),
    t.m(1, 2),
    t.p(5, 0),
    t.p(5, 1),
    t.p(5, 2),
    t.m(4, 0),
    t.m(4, 1),
    t.m(4, 2),
    t.s(7, 0),
    t.s(7, 1),
  ],
  winningTile: t.m(4, 2),
  selfDraw: false,
  melds: [
    {
      kind: 'peng',
      tiles: [t.s(9, 0), t.s(9, 1), t.s(9, 2)],
      from: 1,
    },
  ],
};

/**
 * 混一色 example — single suit + honor pair, concealed ron.
 * Final 14 = 1m1m1m + 2m3m4m + 5m6m7m + 7m8m9m + ZZ.
 * Ron 7m completes the 7m8m9m chow (pre-win had 8m 9m + the rest).
 * man + honor pair → 混一色 (3 faan). Honor pair is Z (red dragon)
 * but it's only a pair, not a triplet, so 三元牌 doesn't fire.
 * Stacks with 門前清 (1 faan, fully concealed).
 */
const HUN_YISE_HAND: ExampleHand = {
  concealed14: [
    t.m(1, 0),
    t.m(1, 1),
    t.m(1, 2),
    t.m(2),
    t.m(3),
    t.m(4),
    t.m(5),
    t.m(6),
    t.m(7, 0),
    t.m(7, 1),
    t.m(8),
    t.m(9),
    t.Z(0),
    t.Z(1),
  ],
  winningTile: t.m(7, 1),
  selfDraw: false,
};

/**
 * 清一色 example — single-suit, no honors, concealed ron.
 * Final 14 = 1p1p1p (pung) + 2p3p4p (chow) + 5p6p7p (chow)
 *          + 7p8p9p (chow) + 2p2p (pair).
 * Per-face counts: 1p×3, 2p×3 (one in chow + pair), 3p×1, 4p×1,
 *   5p×1, 6p×1, 7p×2 (two distinct chows), 8p×1, 9p×1. Sum = 14.
 * Ron on 4p completes the 2p-3p-4p chow. All single-suit pin →
 * 清一色 (7 faan). Stacks with 門前清 (1 faan). Total 8 faan.
 */
const QING_YISE_HAND: ExampleHand = {
  concealed14: [
    t.p(1, 0),
    t.p(1, 1),
    t.p(1, 2),
    t.p(2, 0),
    t.p(2, 1),
    t.p(2, 2),
    t.p(3),
    t.p(4),
    t.p(5),
    t.p(6),
    t.p(7, 0),
    t.p(7, 1),
    t.p(8),
    t.p(9),
  ],
  winningTile: t.p(4),
  selfDraw: false,
};

/**
 * 自摸 example — concealed all-chow self-draw.
 * Final 14 = 1m2m3m + 4m5m6m + 7m8m9m + 2s3s4s + 7p7p.
 * Self-draw on 9m. Stacks: 自摸 (1) + 平和 (1) + 門前清 (1) = 3 faan.
 * The pair (7p7p) is non-yakuhai so 平和 fires.
 */
const ZIMO_HAND: ExampleHand = {
  concealed14: [
    t.m(1),
    t.m(2),
    t.m(3),
    t.m(4),
    t.m(5),
    t.m(6),
    t.m(7),
    t.m(8),
    t.m(9),
    t.s(2),
    t.s(3),
    t.s(4),
    t.p(7, 0),
    t.p(7, 1),
  ],
  winningTile: t.m(9),
  selfDraw: true,
};

/**
 * 海底撈月 example — last-tile-from-the-wall self-draw, same chow-
 * heavy shape as `ZIMO_HAND` but with `wall: []` so the engine
 * credits 海底撈月. The lesson distinguishes this from #5 by the
 * caption text + the empty-wall state visible in the table chrome.
 *
 * Stacks: 海底撈月 (1) + 自摸 (1) + 平和 (1) + 門前清 (1) = 4 faan.
 *
 * Decomposition tweaked vs ZIMO_HAND so the captured `state.hands[0]`
 * is distinct (per RAE3 "no two consecutive steps share an identical
 * hand"): 2m3m4m + 5m6m7m + 3p4p5p + 6p7p8p + 5s5s. Self-draw on 5s
 * (the second copy lands as the wall's last tile).
 */
const HAITEI_HAND: ExampleHand = {
  concealed14: [
    t.m(2),
    t.m(3),
    t.m(4),
    t.m(5),
    t.m(6),
    t.m(7),
    t.p(3),
    t.p(4),
    t.p(5),
    t.p(6),
    t.p(7),
    t.p(8),
    t.s(5, 0),
    t.s(5, 1),
  ],
  winningTile: t.s(5, 1),
  selfDraw: true,
  emptyWall: true,
};

// ───────────────────────────────────────────────────────────────────
// State staging. For each example, build a synthetic GameState with
// the winner's concealed hand + any exposed melds + the
// engine-computed `lastResult` populated. The mirror state lives in
// `useGame.state` only (per U1 safety invariant); the authoritative
// transport state is left untouched and won't re-emit during the
// caption window.
// ───────────────────────────────────────────────────────────────────

function stageResolvedWin(state: GameState, example: ExampleHand): GameState {
  const exposedMelds = example.melds ?? [];

  // Build the pre-win concealed hand (13 tiles). `scoreHand` appends
  // the winning tile internally — see `packages/game-logic/src/scoring.ts:47`
  // — so we pass the 14-tile post-win hand MINUS one copy of the
  // winning tile, regardless of self-draw vs ron. The 14-tile
  // post-win hand is what we pin on the mirror's `state.hands[0]`
  // for the UI render.
  const preWinHand = removeWinningTile(example.concealed14, example.winningTile);

  // Synthetic scoring state. The engine's `scoreHand` reads:
  //   - hands[winner], melds[winner] (composition for pattern detection)
  //   - state.prevailingWind, state.dealer (seat/prevailing-wind triplet bonuses)
  //   - state.gangReplacementCount (槓上開花 / 槓上槓 — keep 0)
  //   - state.wall (海底撈月 — empty wall = last-tile bonus)
  //   - state.discards (天糊 fires when totalDiscards === 0 + selfDraw
  //     + dealer-win; we suppress with one filler discard from seat 2
  //     so dealer self-draws don't accidentally pick up 天糊).
  //
  // The lesson winner is always seat 0 (the user). Seed `5` plus the
  // lesson's `dealer: 0` means seat 0 is the dealer at startHand
  // time — so without the filler discard, every self-draw example
  // would trigger 天糊.
  const fillerDiscard: Tile = { kind: 'suit', suit: 'sou', rank: 1, copy: 0 };
  const scoringState: GameState = {
    ...state,
    hands: { ...state.hands, 0: preWinHand },
    melds: { ...state.melds, 0: [...exposedMelds] },
    wall: example.emptyWall ? [] : state.wall.length > 0 ? state.wall : [fillerDiscard],
    discards: { ...state.discards, 2: [fillerDiscard] },
    gangReplacementCount: 0,
  };

  const score = scoreHand({
    state: scoringState,
    winner: 0,
    winningTile: example.winningTile,
    selfDraw: example.selfDraw,
    robbingKong: false,
  });

  const lastResult: HandResult = {
    kind: 'win',
    winner: 0,
    from: example.selfDraw ? 0 : 1,
    tile: example.winningTile,
    selfDraw: example.selfDraw,
    faan: score.faan,
    breakdown: score.breakdown,
  };

  // Mirror state for the UI: phase=resolved, hand contains all 14
  // tiles (the ResultPanel's WinningHand reads from
  // `state.hands[winner]` directly), exposed melds in place,
  // lastResult populated. Mirror the scoringState's filler discard
  // so the rendered table chrome and the scored breakdown agree on
  // "the hand has resolved with one prior discard".
  return {
    ...state,
    phase: 'resolved',
    hands: { ...state.hands, 0: [...example.concealed14] },
    melds: { ...state.melds, 0: [...exposedMelds] },
    wall: example.emptyWall ? [] : state.wall,
    discards: { ...state.discards, 2: [fillerDiscard] },
    lastDiscard: undefined,
    pendingClaims: undefined,
    pendingPromotedGang: undefined,
    turnDeadlineMs: undefined,
    gangReplacementCount: 0,
    lastResult,
  };
}

/**
 * Return a copy of `hand` with one matching face removed. Used to
 * derive the pre-win 13-tile hand from the 14-tile post-win hand;
 * `scoreHand` appends `winningTile` back, restoring the 14-tile
 * shape the pattern detectors expect.
 */
function removeWinningTile(hand: readonly Tile[], winningTile: Tile): Tile[] {
  const out = [...hand];
  for (let i = out.length - 1; i >= 0; i--) {
    const x = out[i]!;
    const match =
      x.kind === winningTile.kind &&
      ((x.kind === 'suit' &&
        winningTile.kind === 'suit' &&
        x.suit === winningTile.suit &&
        x.rank === winningTile.rank) ||
        (x.kind === 'honor' && winningTile.kind === 'honor' && x.honor === winningTile.honor));
    if (match) {
      out.splice(i, 1);
      return out;
    }
  }
  throw new Error(
    `scoring-intro: winning tile ${JSON.stringify(winningTile)} not present in concealed14`,
  );
}

export const scoringIntroLesson: Lesson = {
  id: 'scoring-intro',
  title: {
    en: 'Scoring 101',
    'zh-HK': '計番入門',
    'zh-Hans': '计番入门',
  },
  blurb: {
    en: 'See how six patterns score.',
    'zh-HK': '看看六個常見番種怎樣計番。',
    'zh-Hans': '看看六个常见番种怎么计番。',
  },
  // Reuse the basics seed — the seed only matters for the wall/bots
  // we never reach (every step replaces seat 0's hand via
  // `setupBeforeStep`). Same posture as `wait-shapes`.
  seed: 5,
  dealer: 0,
  // No bot scripts — bots are forced passive by the tutorial flow
  // and we never reach a bot turn (every step stages a resolved
  // state and ends the lesson on a caption tap).
  botScripts: {},
  // Each example stages a win. Reserve the seal for games and interactive win lessons.
  suppressWinCelebration: true,
  steps: [
    {
      id: 'intro',
      caption: {
        title: {
          en: 'Scoring 101',
          'zh-HK': '計番入門',
          'zh-Hans': '计番入门',
        },
        body: {
          en: 'A winning hand can score several patterns. Each is worth a number of faan (番). Follow the next six hands and see how the points add up.',
          'zh-HK':
            '一副食糊牌可以同時計多個番種，每項都值不同番數。接下來看六副牌，留意番數怎樣相加。按「知道了」開始。',
          'zh-Hans':
            '一副和牌可以同时计多个番种，每项都值不同番数。接下来看六副牌，留意番数怎么相加。点“知道了”开始。',
        },
      },
    },
    {
      id: 'pinghu',
      caption: {
        title: {
          en: '1 / 6 — 平和 (all sequences)',
          'zh-HK': '1 / 6 — 平糊（全部順子）',
          'zh-Hans': '1 / 6 — 平和（全部顺子）',
        },
        body: {
          en: 'The discarded 5 pin completes four runs and a pair. That earns 1 faan for 平和. The pair cannot be a dragon, your seat wind or the round wind. Keeping all sets concealed adds 1 faan for 門前清.',
          'zh-HK':
            '對手打出的五筒湊成四組順子加一對眼，計「平糊」1 番。那對眼不能是三元牌、門風或圈風，其他風牌就可以。沒有上、碰、明槓或加槓，再加「門前清」1 番，合共 2 番。',
          'zh-Hans':
            '对手打出的五筒凑成四组顺子加一对将，计“平和”1 番。那对将不能是三元牌、门风或圈风，其他风牌就可以。没有吃、碰、明杠或加杠，再加“门前清”1 番，合计 2 番。',
        },
      },
      // Anchor the caption to the staged ResultPanel so the
      // breakdown stays visible alongside the caption rather than
      // disappearing under a centered card. The panel only mounts
      // once `lastResult` is staged by `setupBeforeStep`, so the
      // first paint of the step shows the centered fallback for one
      // frame; the next frame re-anchors to the panel rect.
      targetId: 'result-panel',
      setupBeforeStep: (state) => stageResolvedWin(state, PINGHU_HAND),
    },
    {
      id: 'toitoi',
      caption: {
        title: {
          en: '2 / 6 — 對對和 (all triplets)',
          'zh-HK': '2 / 6 — 對對糊（全部刻子）',
          'zh-Hans': '2 / 6 — 对对和（全部刻子）',
        },
        body: {
          en: 'Four triplets and a pair score 3 faan for 對對和. You claimed the 9 sou triplet, so this hand loses its concealed bonus.',
          'zh-HK': '四組刻子加一對眼，計「對對糊」3 番。九索刻子是碰回來的，所以沒有「門前清」。',
          'zh-Hans': '四组刻子加一对将，计“对对和”3 番。九索刻子是碰来的，所以没有“门前清”。',
        },
      },
      targetId: 'result-panel',
      setupBeforeStep: (state) => stageResolvedWin(state, TOITOI_HAND),
    },
    {
      id: 'hun-yise',
      caption: {
        title: {
          en: '3 / 6 — 混一色 (mixed one-suit)',
          'zh-HK': '3 / 6 — 混一色（一色加字牌）',
          'zh-Hans': '3 / 6 — 混一色（一色加字牌）',
        },
        body: {
          en: 'All the suited tiles are man. The dragon pair makes this a half flush (混一色), worth 3 faan. The concealed hand adds 1 faan for 門前清.',
          'zh-HK':
            '所有數字牌都是萬子，加上紅中對子，計「混一色」3 番。沒有上、碰、明槓或加槓，再加「門前清」1 番，合共 4 番。',
          'zh-Hans':
            '所有数字牌都是万子，加上红中对子，计“混一色”3 番。没有吃、碰、明杠或加杠，再加“门前清”1 番，合计 4 番。',
        },
      },
      targetId: 'result-panel',
      setupBeforeStep: (state) => stageResolvedWin(state, HUN_YISE_HAND),
    },
    {
      id: 'qing-yise',
      caption: {
        title: {
          en: '4 / 6 — 清一色 (full flush)',
          'zh-HK': '4 / 6 — 清一色（全部同一花色）',
          'zh-Hans': '4 / 6 — 清一色（全部同一花色）',
        },
        body: {
          en: 'All 14 tiles belong to the pin suit. This full flush (清一色) earns 7 faan. Keeping the sets concealed adds 1 faan for 門前清.',
          'zh-HK':
            '14 隻牌全部都是筒子，沒有字牌，計「清一色」7 番。沒有上、碰、明槓或加槓，再加「門前清」1 番，合共 8 番。',
          'zh-Hans':
            '14 张牌全部都是筒子，没有字牌，计“清一色”7 番。没有吃、碰、明杠或加杠，再加“门前清”1 番，合计 8 番。',
        },
      },
      targetId: 'result-panel',
      setupBeforeStep: (state) => stageResolvedWin(state, QING_YISE_HAND),
    },
    {
      id: 'zimo',
      caption: {
        title: {
          en: '5 / 6 — 自摸 (self-draw)',
          'zh-HK': '5 / 6 — 自摸（自己摸到）',
          'zh-Hans': '5 / 6 — 自摸（自己摸到）',
        },
        body: {
          en: 'You drew 9 man to finish the last run. Each pattern adds 1 faan here. 自摸 rewards the self-draw, 平和 the four runs and 門前清 the concealed hand.',
          'zh-HK':
            '自己摸到九萬湊成最後一組順子。這副牌有「自摸」1 番、「平糊」1 番，以及沒有上、碰、明槓或加槓的「門前清」1 番，合共 3 番。',
          'zh-Hans':
            '自己摸到九万凑成最后一组顺子。这副牌有“自摸”1 番、“平和”1 番，以及没有吃、碰、明杠或加杠的“门前清”1 番，合计 3 番。',
        },
      },
      targetId: 'result-panel',
      setupBeforeStep: (state) => stageResolvedWin(state, ZIMO_HAND),
    },
    {
      id: 'haitei',
      caption: {
        title: {
          en: '6 / 6 — 海底撈月 (last tile)',
          'zh-HK': '6 / 6 — 海底撈月（最後一隻牌）',
          'zh-Hans': '6 / 6 — 海底捞月（最后一张牌）',
        },
        body: {
          en: 'The last tile in the wall was the 5 sou you needed for the pair. 海底撈月 adds 1 faan to 自摸, 平和 and 門前清, bringing the total to 4 faan.',
          'zh-HK':
            '牌牆最後一隻牌剛好是你需要的五索。「海底撈月」1 番加到「自摸」、「平糊」和「門前清」上，合共 4 番。',
          'zh-Hans':
            '牌墙最后一张牌刚好是你需要的五索。“海底捞月”1 番加到“自摸”、“平和”和“门前清”上，合计 4 番。',
        },
      },
      targetId: 'result-panel',
      setupBeforeStep: (state) => stageResolvedWin(state, HAITEI_HAND),
    },
    {
      id: 'complete',
      caption: {
        title: LESSON_COMPLETE,
        body: {
          en: 'You’ve seen how patterns combine. Open Pattern gallery next to try seven less common hands, including 大三元, 字一色 and 十三幺.',
          'zh-HK':
            '你已經看過番數怎樣相加。下一課去「大牌圖鑑」，看看七款較罕見的牌型，包括大三元、字一色和十三幺。',
          'zh-Hans':
            '你已经看过番数怎么相加。下一课去“大牌图鉴”，看看七种较罕见的牌型，包括大三元、字一色和十三幺。',
        },
      },
    },
  ],
};
