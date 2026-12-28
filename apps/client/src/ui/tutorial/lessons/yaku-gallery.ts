import type { GameState, HandResult, Meld, Tile } from '@mahjong/game-logic';
import { scoreHand } from '@mahjong/game-logic';
import type { Lesson } from '../types';
import { LESSON_COMPLETE } from './_shared';

/**
 * Yaku-gallery (役牌大全) lesson — third strategy lesson in the
 * curriculum, after `scoring-intro`. Walks the player through seven
 * deterministic "big" yaku from HK's scoring set, one per step. Each
 * step stages a winning hand that satisfies its named yaku via the
 * U1 `setupBeforeStep` hook (per plan U4).
 *
 * The seven yaku demonstrated were chosen to:
 *   (a) NOT overlap with `scoring-intro`'s six (平和 / 對對和 / 混一色 /
 *       清一色 / 自摸 / 海底撈月);
 *   (b) be visually distinctive — each hand looks structurally
 *       different from the others on the table;
 *   (c) be cleanly credited by the engine (`packages/game-logic/src/scoring.ts`);
 *   (d) minimise unavoidable co-occurrence. Where co-occurrence is
 *       structurally forced by the yaku itself (e.g., 大三元 always
 *       implies three dragon-triplet bonuses; 十三幺 always implies
 *       混么九 because its 13 faces are all terminal-or-honor), the
 *       caption acknowledges the co-occur honestly.
 *
 * Yaku covered (in lesson order):
 *   1. 七對子 (seven pairs, 4 faan) — non-standard 7-pair shape.
 *      Pure 七對子 + 門前清. Honor-free so it contrasts visually with
 *      字一色 and 十三幺.
 *   2. 混么九 (mixed terminals, 4 faan) — every tile is a terminal or
 *      honor, mixed. ONE exposed peng (claimed NNN) to avoid stacking
 *      with 四暗刻; the engine's `tripletsCovered` rule suppresses
 *      對對和 cleanly. Pure 混么九.
 *   3. 大三元 (big three dragons, 8 faan) — three dragon triplets +
 *      one suit triplet + suit pair. Concealed throughout, so the
 *      engine stacks 大三元 + 對對和 + 三元牌 Z/F/B + 門前清 (the
 *      dragon-triplet bonuses are intrinsic to HK scoring — three
 *      named entries in the breakdown for the three dragons, by
 *      design).
 *   4. 字一色 (all honors, 10 faan) — every tile is an honor. ONE
 *      exposed peng (claimed ZZZ) so 門前清 / 四暗刻 don't also fire.
 *      The remaining concealed tiles are three wind triplets (S, W, N)
 *      plus the fourth wind pair (EE), which legitimately scores 小四喜
 *      (6) alongside 字一色 (10) and 三元牌 Z (1) = 17 faan.
 *   5. 四暗刻 (four concealed triplets, 8 faan) — four pungs, no
 *      exposed melds, ron on the pair. 四暗刻 replaces 對對和.
 *      Pure 四暗刻 + 門前清.
 *   6. 九蓮寶燈 (nine gates, 13 faan) — single-suit pin in the
 *      `1112345678999 + extra` shape. Replaces 清一色 in the engine
 *      (the engine emits 九蓮寶燈 OR 清一色, never both). Pure
 *      九蓮寶燈 + 門前清.
 *   7. 十三幺 (thirteen orphans, 13 faan) — 13 distinct
 *      terminal-or-honor faces with one duplicated. The engine
 *      additionally credits 混么九 (all-terminal-or-honor implies it
 *      structurally) on top — the caption acknowledges this.
 *
 * `state.lastResult` construction follows the same option-(a) path as
 * `scoring-intro`: build a synthetic minimal state, call `scoreHand`
 * as a pure function, pin the resulting `{faan, breakdown}` onto
 * `state.lastResult`. Mirror-only mutation per U1's safety invariant
 * — no engine emit fires between step entry and step exit, so the
 * staged states persist visually until the user taps Got it.
 *
 * `setupBeforeStep` uniformly on every example step (option B from
 * the plan): no `prepareState`, no asymmetry between step 1 and
 * subsequent steps.
 *
 * CTA convention (per TutorialOverlay.tsx — the Next button is hidden
 * when `completedWhen` is set): every step OMITS `completedWhen` so
 * the default "Got it" / "Done" CTAs render. All steps advance
 * manually.
 */

// ───────────────────────────────────────────────────────────────────
// Tile constructors (mirror `scoring-intro.ts`'s shape so the two
// strategy lessons read in the same dialect).
// ───────────────────────────────────────────────────────────────────

interface ExampleHand {
  /**
   * The concealed tiles seat 0 holds AFTER the winning tile has been
   * appended (i.e. the post-resolve hand the ResultPanel renders).
   * Length is `14 - 3 * melds.length` — 14 for a fully-concealed
   * win, 11 when one peng has been claimed, etc. `scoreHand` is fed
   * the pre-win version (one copy of `winningTile` removed) because
   * it appends `winningTile` internally; the mirror state stamps
   * this full post-win set on `state.hands[0]`.
   */
  concealed: readonly Tile[];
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
  E: (copy = 0): Tile => ({ kind: 'honor', honor: 'E', copy: copy as 0 | 1 | 2 | 3 }),
  S: (copy = 0): Tile => ({ kind: 'honor', honor: 'S', copy: copy as 0 | 1 | 2 | 3 }),
  W: (copy = 0): Tile => ({ kind: 'honor', honor: 'W', copy: copy as 0 | 1 | 2 | 3 }),
  N: (copy = 0): Tile => ({ kind: 'honor', honor: 'N', copy: copy as 0 | 1 | 2 | 3 }),
  Z: (copy = 0): Tile => ({ kind: 'honor', honor: 'Z', copy: copy as 0 | 1 | 2 | 3 }),
  F: (copy = 0): Tile => ({ kind: 'honor', honor: 'F', copy: copy as 0 | 1 | 2 | 3 }),
  B: (copy = 0): Tile => ({ kind: 'honor', honor: 'B', copy: copy as 0 | 1 | 2 | 3 }),
};

/**
 * 七對子 example — seven distinct pairs, honor-free for visual
 * contrast against the honor-heavy 字一色 / 十三幺 hands later in
 * the lesson. Concealed throughout; the engine's seven-pairs
 * detector replaces standard-shape scoring (no 對對和 / 平和 fires).
 * Ron 8s completes the seventh pair. Total: 七對子 (4) + 門前清 (1)
 * = 5 faan.
 */
const SEVEN_PAIRS_HAND: ExampleHand = {
  concealed: [
    t.m(1, 0),
    t.m(1, 1),
    t.m(4, 0),
    t.m(4, 1),
    t.m(7, 0),
    t.m(7, 1),
    t.p(2, 0),
    t.p(2, 1),
    t.p(6, 0),
    t.p(6, 1),
    t.s(3, 0),
    t.s(3, 1),
    t.s(8, 0),
    t.s(8, 1),
  ],
  winningTile: t.s(8, 1),
  selfDraw: false,
};

/**
 * 混么九 example — every tile a terminal (1 or 9) or honor; mixed
 * (not all-honors, not all-terminals). ONE exposed peng (claimed
 * NNN) so the four-set decomposition has an exposed seat, avoiding
 * 四暗刻 stacking. The engine's `tripletsCovered` rule (everyTerminalOrHonor)
 * suppresses 對對和. Wind triplet NN(N) is exposed but doesn't fire
 * 圈風 (prevailing E) or 門風 (seat 0 = E seat). Pure 混么九 (4) — no
 * 門前清 (one exposed meld). Concealed at scoring: 1m1m1m + 9p9p9p +
 * 1s1s1s + ZZ (11 tiles); ron Z to complete the ZZ pair.
 */
const HUN_YAO_JIU_HAND: ExampleHand = {
  concealed: [
    t.m(1, 0),
    t.m(1, 1),
    t.m(1, 2),
    t.p(9, 0),
    t.p(9, 1),
    t.p(9, 2),
    t.s(1, 0),
    t.s(1, 1),
    t.s(1, 2),
    t.Z(0),
    t.Z(1),
  ],
  winningTile: t.Z(1),
  selfDraw: false,
  melds: [
    {
      kind: 'peng',
      tiles: [t.N(0), t.N(1), t.N(2)],
      from: 1,
    },
  ],
};

/**
 * 大三元 example — three dragon triplets concealed + a suit triplet
 * + suit pair. Ron on 2m completes the 2m triplet from the pair.
 * Concealed throughout. The engine stacks (by design): 大三元 (8) +
 * 對對和 (3) + 三元牌 Z (1) + 三元牌 F (1) + 三元牌 B (1) + 門前清 (1)
 * = 15 faan total. The three-dragon-triplet bonuses are explicit
 * separate breakdown entries — HK scoring sheets list them that way.
 * Concealed14 = 14 tiles: ZZZ FFF BBB 2m2m2m 5p5p.
 */
const BIG_DRAGONS_HAND: ExampleHand = {
  concealed: [
    t.Z(0),
    t.Z(1),
    t.Z(2),
    t.F(0),
    t.F(1),
    t.F(2),
    t.B(0),
    t.B(1),
    t.B(2),
    t.m(2, 0),
    t.m(2, 1),
    t.m(2, 2),
    t.p(5, 0),
    t.p(5, 1),
  ],
  winningTile: t.m(2, 2),
  selfDraw: false,
};

/**
 * 字一色 example — every tile is an honor. ONE exposed peng (claimed
 * ZZZ) to avoid 門前清 + 四暗刻 stacking. Concealed at scoring:
 * SSS + WWW + NNN + EE (11 tiles). Ron E → EE pair.
 *
 * Co-occurrence the engine emits:
 *   - 小四喜 (6): three wind triplets (S, W, N) plus a pair of the
 *     fourth wind (E).
 *   - 三元牌 Z (1): ZZZ triplet (exposed) contributes 1 faan.
 *
 * Breakdown: 字一色 (10) + 小四喜 (6) + 三元牌 Z (1) = 17 faan total.
 */
const ALL_HONORS_HAND: ExampleHand = {
  concealed: [
    t.S(0),
    t.S(1),
    t.S(2),
    t.W(0),
    t.W(1),
    t.W(2),
    t.N(0),
    t.N(1),
    t.N(2),
    t.E(0),
    t.E(1),
  ],
  winningTile: t.E(1),
  selfDraw: false,
  melds: [
    {
      kind: 'peng',
      tiles: [t.Z(0), t.Z(1), t.Z(2)],
      from: 1,
    },
  ],
};

/**
 * 四暗刻 example — four concealed triplets + a pair, no exposed melds,
 * ron on the pair (so all four triplets stay concealed and the engine
 * credits 四暗刻 even on a ron). Triplet ranks chosen non-consecutive
 * across suits so the hand cannot also be read as runs. 四暗刻 (8,
 * replacing 對對和) + 門前清 (1) = 9 faan.
 * Concealed14 = 1m1m1m + 4m4m4m + 7p7p7p + 9s9s9s + 5p5p.
 */
const FOUR_CONCEALED_HAND: ExampleHand = {
  concealed: [
    t.m(1, 0),
    t.m(1, 1),
    t.m(1, 2),
    t.m(4, 0),
    t.m(4, 1),
    t.m(4, 2),
    t.p(7, 0),
    t.p(7, 1),
    t.p(7, 2),
    t.s(9, 0),
    t.s(9, 1),
    t.s(9, 2),
    t.p(5, 0),
    t.p(5, 1),
  ],
  winningTile: t.p(5, 1),
  selfDraw: false,
};

/**
 * 九蓮寶燈 example — single-suit pin in the `1112345678999 + extra`
 * shape that the engine's `isNineGatesShape` detects. Strictly
 * concealed. The engine replaces 清一色 with 九蓮寶燈 when this
 * shape fires. Pre-win 13: 1p×3 + 2p + 3p + 4p + 5p + 6p + 7p + 8p +
 * 9p×3 — exactly the shape. Ron 5p → 5p count becomes 2 (the
 * detected shape accepts any +1 lift). Pure 九蓮寶燈 (13) + 門前清
 * (1) = 14 faan.
 */
const NINE_GATES_HAND: ExampleHand = {
  concealed: [
    t.p(1, 0),
    t.p(1, 1),
    t.p(1, 2),
    t.p(2),
    t.p(3),
    t.p(4),
    t.p(5, 0),
    t.p(5, 1),
    t.p(6),
    t.p(7),
    t.p(8),
    t.p(9, 0),
    t.p(9, 1),
    t.p(9, 2),
  ],
  winningTile: t.p(5, 1),
  selfDraw: false,
};

/**
 * 十三幺 example — 13 distinct terminal-or-honor faces with one
 * duplicated as the pair. Strictly concealed. Ron 1m → 1m1m pair.
 * Co-occurrence: the engine ALSO credits 混么九 (4) because
 * `everyTerminalOrHonor` returns true. The caption acknowledges this.
 * Pure-ish: 十三幺 (13) + 混么九 (4) + 門前清 (1) = 18 faan total.
 */
const THIRTEEN_ORPHANS_HAND: ExampleHand = {
  concealed: [
    t.m(1, 0),
    t.m(1, 1),
    t.m(9),
    t.p(1),
    t.p(9),
    t.s(1),
    t.s(9),
    t.E(),
    t.S(),
    t.W(),
    t.N(),
    t.Z(),
    t.F(),
    t.B(),
  ],
  winningTile: t.m(1, 1),
  selfDraw: false,
};

// ───────────────────────────────────────────────────────────────────
// State staging — identical shape to `scoring-intro.ts`. The mirror
// state's `state.hands[0]` is set to the post-win 14-tile (or
// 11-with-one-exposed-peng) `concealed` array; `scoreHand` is fed the
// pre-win version minus one copy of the winning tile.
// ───────────────────────────────────────────────────────────────────

function stageResolvedWin(state: GameState, example: ExampleHand): GameState {
  const exposedMelds = example.melds ?? [];
  const preWinHand = removeWinningTile(example.concealed, example.winningTile);

  // Filler discard on seat 2 suppresses the 天糊 blessing — without it,
  // seat 0 (dealer) self-draws would trigger 天糊 because
  // `totalDiscards === 0 && totalMelds === 0` would be true. Same
  // posture as scoring-intro. We carry the filler on every example
  // for consistency even when the example is a ron (the engine's
  // 地糊 check only fires for non-dealer winners, which we never are
  // in this lesson).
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

  return {
    ...state,
    phase: 'resolved',
    hands: { ...state.hands, 0: [...example.concealed] },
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
    `yaku-gallery: winning tile ${JSON.stringify(winningTile)} not present in concealed hand`,
  );
}

export const yakuGalleryLesson: Lesson = {
  id: 'yaku-gallery',
  title: {
    en: 'Pattern gallery',
    'zh-HK': '大牌圖鑑',
    'zh-Hans': '大牌图鉴',
  },
  blurb: {
    en: 'Explore seven rare hands.',
    'zh-HK': '認識七款罕見的高番大牌。',
    'zh-Hans': '认识七种罕见的高番大牌。',
  },
  // Same posture as scoring-intro — the seed/dealer drive the basics
  // seed, but every step replaces seat 0's hand via `setupBeforeStep`,
  // so the seed effectively only matters for the unused wall/bots.
  seed: 5,
  dealer: 0,
  botScripts: {},
  // Each example stages a win. Reserve the seal for games and interactive win lessons.
  suppressWinCelebration: true,
  steps: [
    {
      id: 'intro',
      caption: {
        title: {
          en: 'Pattern gallery',
          'zh-HK': '大牌圖鑑',
          'zh-Hans': '大牌图鉴',
        },
        body: {
          en: 'In Scoring 101 you saw how small bonuses add up. Now look for one distinctive feature in each of seven bigger hands. Start by counting pairs.',
          'zh-HK':
            '在「計番入門」中，你已經看過小番種怎樣相加。現在看七副較大的牌，每副都有一個明顯特徵。先從數對子開始。',
          'zh-Hans':
            '在“计番入门”中，你已经看过小番种怎么相加。现在看七副较大的牌，每副都有一个明显特征。先从数对子开始。',
        },
      },
    },
    {
      id: 'seven-pairs',
      caption: {
        title: {
          en: '1 / 7 — 七對子 (seven pairs)',
          'zh-HK': '1 / 7 — 七對子（七個對子）',
          'zh-Hans': '1 / 7 — 七对子（七个对子）',
        },
        body: {
          en: 'Count seven separate pairs. This special shape needs no sets. 七對子 earns 4 faan, and the concealed hand adds 1 faan for 門前清.',
          'zh-HK':
            '數數看，這副牌有七個不同的對子，不需要刻子或順子。「七對子」計 4 番，沒有上、碰、明槓或加槓再加「門前清」1 番，合共 5 番。',
          'zh-Hans':
            '数数看，这副牌有七个不同的对子，不需要刻子或顺子。“七对子”计 4 番，没有吃、碰、明杠或加杠再加“门前清”1 番，合计 5 番。',
        },
      },
      // Anchor caption to the staged ResultPanel — see the
      // matching comment in `scoring-intro.ts`. Same rationale.
      targetId: 'result-panel',
      setupBeforeStep: (state) => stageResolvedWin(state, SEVEN_PAIRS_HAND),
    },
    {
      id: 'hun-yao-jiu',
      caption: {
        title: {
          en: '2 / 7 — 混么九 (mixed terminals)',
          'zh-HK': '2 / 7 — 混么九（一、九和字牌）',
          'zh-Hans': '2 / 7 — 混幺九（一、九和字牌）',
        },
        body: {
          en: 'Look for 1s and 9s mixed with honors. This hand earns 4 faan for 混么九. The exposed North triplet means there is no concealed bonus.',
          'zh-HK':
            '每隻牌都是一、九或字牌，這副牌計「混么九」4 番。北風刻子是碰回來的，所以沒有「門前清」。',
          'zh-Hans':
            '每张牌都是一、九或字牌，这副牌计“混幺九”4 番。北风刻子是碰来的，所以没有“门前清”。',
        },
      },
      targetId: 'result-panel',
      setupBeforeStep: (state) => stageResolvedWin(state, HUN_YAO_JIU_HAND),
    },
    {
      id: 'big-dragons',
      caption: {
        title: {
          en: '3 / 7 — 大三元 (big three dragons)',
          'zh-HK': '3 / 7 — 大三元（中、發、白）',
          'zh-Hans': '3 / 7 — 大三元（中、发、白）',
        },
        body: {
          en: 'Each dragon appears three times. 大三元 earns 8 faan, plus 1 faan per dragon triplet. Add 3 faan for 對對和 and 1 faan for 門前清 to reach 15 faan.',
          'zh-HK':
            '中、發、白各有一組刻子。「大三元」計 8 番，三組三元牌刻子各再加 1 番。再加上「對對糊」3 番和「門前清」1 番（沒有上、碰、明槓或加槓），合共 15 番。',
          'zh-Hans':
            '中、发、白各有一组刻子。“大三元”计 8 番，三组三元牌刻子各再加 1 番。再加上“对对和”3 番和“门前清”1 番（没有吃、碰、明杠或加杠），合计 15 番。',
        },
      },
      targetId: 'result-panel',
      setupBeforeStep: (state) => stageResolvedWin(state, BIG_DRAGONS_HAND),
    },
    {
      id: 'all-honors',
      caption: {
        title: {
          en: '4 / 7 — 字一色 (all honors)',
          'zh-HK': '4 / 7 — 字一色（全部字牌）',
          'zh-Hans': '4 / 7 — 字一色（全部字牌）',
        },
        body: {
          en: 'Only winds and dragons appear here. 字一色 earns 10 faan. Three wind triplets and the East pair add 6 faan for 小四喜. The red dragon triplet adds 1 faan, for 17 faan in total.',
          'zh-HK':
            '整副牌只有風牌和三元牌。「字一色」計 10 番，三組風牌刻子加東風對子再加「小四喜」6 番，紅中刻子再加「三元牌」1 番，合共 17 番。',
          'zh-Hans':
            '整副牌只有风牌和三元牌。“字一色”计 10 番，三组风牌刻子加东风对子再加“小四喜”6 番，红中刻子再加“三元牌”1 番，合计 17 番。',
        },
      },
      targetId: 'result-panel',
      setupBeforeStep: (state) => stageResolvedWin(state, ALL_HONORS_HAND),
    },
    {
      id: 'four-concealed',
      caption: {
        title: {
          en: '5 / 7 — 四暗刻 (four concealed triplets)',
          'zh-HK': '5 / 7 — 四暗刻（四組暗刻）',
          'zh-Hans': '5 / 7 — 四暗刻（四组暗刻）',
        },
        body: {
          en: 'Four concealed triplets or concealed quads score 8 faan for 四暗刻. The discarded 5 pin completes the pair. If it completed a triplet, that set would lose its concealed status.',
          'zh-HK':
            '四組暗刻或暗槓計「四暗刻」8 番，加上「門前清」1 番合共 9 番。對手打出的五筒用來做眼，如果它用來湊成刻子，那一組就不算暗刻。',
          'zh-Hans':
            '四组暗刻或暗杠计“四暗刻”8 番，加上“门前清”1 番合计 9 番。对手打出的五筒用来做将，如果它用来凑成刻子，那一组就不算暗刻。',
        },
      },
      targetId: 'result-panel',
      setupBeforeStep: (state) => stageResolvedWin(state, FOUR_CONCEALED_HAND),
    },
    {
      id: 'nine-gates',
      caption: {
        title: {
          en: '6 / 7 — 九蓮寶燈 (nine gates)',
          'zh-HK': '6 / 7 — 九蓮寶燈（同時聽九款）',
          'zh-Hans': '6 / 7 — 九莲宝灯（同时听九种）',
        },
        body: {
          en: 'In one concealed suit, find 1112345678999 and one extra tile. Here it’s 5 pin. 九蓮寶燈 earns 13 faan and replaces the full flush bonus.',
          'zh-HK':
            '同一花色完全沒有副露，牌型是 1112345678999 再加一隻同花色牌，這裏多出的是五筒。「九蓮寶燈」計 13 番，代替「清一色」，加上「門前清」1 番合共 14 番。',
          'zh-Hans':
            '同一花色完全没有副露，牌型是 1112345678999 再加一张同花色牌，这里多出的是五筒。“九莲宝灯”计 13 番，代替“清一色”，加上“门前清”1 番合计 14 番。',
        },
      },
      targetId: 'result-panel',
      setupBeforeStep: (state) => stageResolvedWin(state, NINE_GATES_HAND),
    },
    {
      id: 'thirteen-orphans',
      caption: {
        title: {
          en: '7 / 7 — 十三幺 (thirteen orphans)',
          'zh-HK': '7 / 7 — 十三幺（十三款齊全）',
          'zh-Hans': '7 / 7 — 十三幺（十三种齐全）',
        },
        body: {
          en: 'Find the six suited 1s and 9s, then all seven honors. One more 1 man makes the pair. 十三幺 earns 13 faan here, 混么九 adds 4 faan and 門前清 adds 1 faan.',
          'zh-HK':
            '集齊三種花色的一和九共六隻，以及全部七款字牌，再多一隻一萬做對子。這副牌有「十三幺」13 番、「混么九」4 番和「門前清」1 番，合共 18 番。',
          'zh-Hans':
            '集齐三种花色的一和九共六张，以及全部七种字牌，再多一张一万做对子。这副牌有“十三幺”13 番、“混幺九”4 番和“门前清”1 番，合计 18 番。',
        },
      },
      targetId: 'result-panel',
      setupBeforeStep: (state) => stageResolvedWin(state, THIRTEEN_ORPHANS_HAND),
    },
    {
      id: 'complete',
      caption: {
        title: LESSON_COMPLETE,
        body: {
          en: 'You’ve seen seven rare patterns. In your next hand, count your pairs, check which suits you have and look for triplets of winds or dragons. Those clues can help you choose a direction.',
          'zh-HK':
            '七款罕見牌型都看過了。下一局開始時，不妨數數對子，留意自己有哪種花色，以及有沒有風牌或三元牌刻子。這些線索能幫你決定做牌方向。',
          'zh-Hans':
            '七种罕见牌型都看过了。下一局开始时，不妨数数对子，留意自己有哪些花色，以及有没有风牌或三元牌刻子。这些线索能帮你决定做牌方向。',
        },
      },
    },
  ],
};
