import {
  type Action,
  DEFAULT_RULES,
  type GameState,
  RULE_PRESETS,
  SEATS,
  type Seat,
  type Tile,
  assertTileConservation,
  buildWall,
  computeDiscardDangerMap,
  emptyState,
  estimateOpponentThreat,
  faceKey,
  generateCategoryDrill,
  gradeTenpaiHand,
  nextRoundState,
  parseHandNotation,
  reduce,
  removeFirstFace,
  sameFace,
  shanten,
  soloRulesFrom,
  startNextHand,
} from '@mahjong/game-logic';
import { describe, expect, it, vi } from 'vitest';
import {
  type AnyBotKind,
  type Bot,
  allBots,
  heuristicBot,
  passiveBot,
  publicViewOf,
  runBotTurns,
  strongBot,
  visibleTilesFromView,
} from '../src/index.js';
import * as outlook from '../src/outlook.js';
import * as plans from '../src/plans.js';
import { claimState, tiles, turnState } from './table.js';

const sTile = (
  suit: 'man' | 'pin' | 'sou',
  rank: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9,
  copy: 0 | 1 | 2 | 3 = 0,
): Tile => ({ kind: 'suit', suit, rank, copy });

const hTile = (honor: 'E' | 'S' | 'W' | 'N' | 'Z' | 'F' | 'B', copy: 0 | 1 | 2 | 3 = 0): Tile => ({
  kind: 'honor',
  honor,
  copy,
});

describe('publicViewOf — fog-of-war projection', () => {
  it('exposes own hand and public counts while masking opponents concealed gangs', () => {
    const base = reduce(emptyState(DEFAULT_RULES), { t: 'startHand', seed: 7, dealer: 0 }).state;
    const withGangs: GameState = {
      ...base,
      melds: {
        0: [
          {
            kind: 'gang-concealed',
            tiles: [hTile('Z', 0), hTile('Z', 1), hTile('Z', 2), hTile('Z', 3)],
          },
        ],
        1: [
          {
            kind: 'gang-concealed',
            tiles: [hTile('F', 0), hTile('F', 1), hTile('F', 2), hTile('F', 3)],
          },
        ],
        2: [{ kind: 'peng', tiles: [hTile('E', 0), hTile('E', 1), hTile('E', 2)], from: 0 }],
        3: [],
      },
    };
    const view = publicViewOf(withGangs, 0);
    expect(view.hand).toBe(withGangs.hands[0]);
    expect(view.handCounts[1]).toBe(withGangs.hands[1].length);
    expect(view.wallRemaining).toBe(withGangs.wall.length);
    expect(view.deadWallRemaining).toBe(withGangs.deadWall.length);
    // Own concealed gang tiles remain visible; opponent concealed gang tiles are redacted.
    expect(view.melds[0][0]?.tiles).toHaveLength(4);
    expect(view.melds[1][0]?.tiles).toHaveLength(0);
    // Exposed peng of opponent remains visible.
    expect(view.melds[2][0]?.tiles).toHaveLength(3);

    const visible = visibleTilesFromView(view);
    expect(visible.some((t) => t.kind === 'honor' && t.honor === 'F')).toBe(false);
    expect(visible.some((t) => t.kind === 'honor' && t.honor === 'E')).toBe(true);
  });
});

describe('strongBot — kong declarations & 搶槓 via runBotTurns', () => {
  it('declares a concealed gang via runBotTurns and proceeds to discard cleanly', () => {
    const pool = [...buildWall()];
    const take = (target: Tile): Tile => {
      const idx = pool.findIndex((t) => sameFace(t, target));
      if (idx < 0) throw new Error('pool exhausted');
      return pool.splice(idx, 1)[0]!;
    };
    const seat0Hand = [
      take(sTile('man', 5)),
      take(sTile('man', 5)),
      take(sTile('man', 5)),
      take(sTile('man', 5)),
      take(sTile('pin', 1)),
      take(sTile('pin', 2)),
      take(sTile('pin', 3)),
      take(sTile('sou', 4)),
      take(sTile('sou', 5)),
      take(sTile('sou', 6)),
      take(hTile('E')),
      take(hTile('E')),
      take(sTile('pin', 8)),
      take(sTile('sou', 1)),
    ];
    const seat1 = pool.splice(0, 13);
    const seat2 = pool.splice(0, 13);
    const seat3 = pool.splice(0, 13);
    const deadWall = pool.splice(pool.length - 14, 14);
    let state: GameState = {
      ...emptyState(soloRulesFrom(DEFAULT_RULES)),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: seat0Hand, 1: seat1, 2: seat2, 3: seat3 },
      wall: pool,
      deadWall,
    };
    assertTileConservation(state);

    const dispatched: Action[] = [];
    runBotTurns(
      () => state,
      { 0: strongBot, 1: null, 2: null, 3: null },
      (action) => {
        dispatched.push(action);
        ({ state } = reduce(state, action, 1_700_000_000_000));
      },
    );

    expect(dispatched[0]?.t).toBe('declareGangConcealed');
    expect(state.melds[0].some((m) => m.kind === 'gang-concealed')).toBe(true);
    expect(state.deadWall.length).toBe(13);
    assertTileConservation(state);
  });

  it('declares a promoted gang via runBotTurns, opening a 搶槓 rob window for a tenpai opponent', () => {
    const pool = [...buildWall()];
    const take = (target: Tile): Tile => {
      const idx = pool.findIndex((t) => sameFace(t, target));
      if (idx < 0) throw new Error('pool exhausted');
      return pool.splice(idx, 1)[0]!;
    };
    const peng5p = [take(sTile('pin', 5)), take(sTile('pin', 5)), take(sTile('pin', 5))];
    const seat0Hand = [
      take(sTile('pin', 5)),
      take(sTile('man', 1)),
      take(sTile('man', 2)),
      take(sTile('man', 3)),
      take(sTile('man', 4)),
      take(sTile('man', 5)),
      take(sTile('man', 6)),
      take(sTile('sou', 7)),
      take(sTile('sou', 8)),
      take(sTile('sou', 9)),
      take(hTile('E')),
    ];
    // Seat 1 waits on 5p (4p-5p-6p) -> eligible to rob seat 0's promoted gang!
    const seat1Hand = [
      take(sTile('pin', 4)),
      take(sTile('pin', 6)),
      take(sTile('man', 1)),
      take(sTile('man', 1)),
      take(sTile('man', 1)),
      take(hTile('S')),
      take(hTile('S')),
      take(sTile('sou', 1)),
      take(sTile('sou', 2)),
      take(sTile('sou', 3)),
      take(sTile('pin', 7)),
      take(sTile('pin', 8)),
      take(sTile('pin', 9)),
    ];
    const seat2 = pool.splice(0, 13);
    const seat3 = pool.splice(0, 13);
    const deadWall = pool.splice(pool.length - 14, 14);
    let state: GameState = {
      ...emptyState(soloRulesFrom(DEFAULT_RULES)),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: seat0Hand, 1: seat1Hand, 2: seat2, 3: seat3 },
      melds: { 0: [{ kind: 'peng', tiles: peng5p, from: 2 }], 1: [], 2: [], 3: [] },
      wall: pool,
      deadWall,
    };
    assertTileConservation(state);

    runBotTurns(
      () => state,
      { 0: strongBot, 1: null, 2: null, 3: null },
      (action) => {
        ({ state } = reduce(state, action, 1_700_000_000_000));
      },
    );

    // Promoted gang opened a rob window for seat 1 (human) to declare 搶槓!
    expect(state.phase).toBe('awaitingClaims');
    expect(state.pendingPromotedGang?.seat).toBe(0);

    const { state: robbed } = reduce(
      state,
      { t: 'declareClaim', seat: 1, claim: { kind: 'hu' } },
      1_700_000_001_000,
    );
    expect(robbed.phase).toBe('resolved');
    expect(robbed.lastResult?.kind).toBe('win');
    if (robbed.lastResult?.kind === 'win') {
      expect(robbed.lastResult.winner).toBe(1);
      expect(robbed.lastResult.breakdown.some((b) => b.name === '搶槓')).toBe(true);
    }
  });
});

describe('strongBot — strategy, defense & benchmark', () => {
  it('steers toward a flush under faanMin: 3 by shedding off-suit tiles', () => {
    // 11 man tiles + 2 honors + 1 lone off-suit 5p -> must shed 5p to preserve 混一色.
    const hand14 = [
      sTile('man', 1),
      sTile('man', 2),
      sTile('man', 3),
      sTile('man', 4),
      sTile('man', 5),
      sTile('man', 6),
      sTile('man', 7),
      sTile('man', 8),
      sTile('man', 8, 1),
      sTile('man', 9),
      sTile('man', 9, 1),
      hTile('Z', 0),
      hTile('Z', 1),
      sTile('pin', 5),
    ];
    const state: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMin: 3 }),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: hand14, 1: [], 2: [], 3: [] },
      wall: new Array(40).fill(sTile('sou', 1)),
    };
    const pick = strongBot.pickDiscard({ state, seat: 0 });
    expect(pick.kind === 'suit' && pick.suit === 'pin' && pick.rank === 5).toBe(true);
  });

  it('folds defensively when far from tenpai late against an opponent showing a man flush', () => {
    // Seat 1 has 3 exposed man melds (clear flush threat!), wallRemaining = 10.
    // Seat 0 is far from tenpai (>= 2-shanten) and holds live 5m (extremely dangerous!)
    // alongside 9s which seat 1 already discarded (100% safe genbutsu).
    const hand14 = [
      sTile('man', 5),
      sTile('pin', 2),
      sTile('pin', 4),
      sTile('pin', 7),
      sTile('pin', 9),
      sTile('sou', 1),
      sTile('sou', 3),
      sTile('sou', 6),
      sTile('sou', 9),
      hTile('W'),
      hTile('N'),
      hTile('F'),
      sTile('man', 4),
      sTile('man', 6),
    ];
    const state: GameState = {
      ...emptyState(DEFAULT_RULES),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: hand14, 1: [], 2: [], 3: [] },
      melds: {
        0: [],
        1: [
          { kind: 'chi', tiles: [sTile('man', 1), sTile('man', 2), sTile('man', 3)], from: 0 },
          {
            kind: 'peng',
            tiles: [sTile('man', 9, 0), sTile('man', 9, 1), sTile('man', 9, 2)],
            from: 2,
          },
          { kind: 'chi', tiles: [sTile('man', 7), sTile('man', 8), sTile('man', 9, 3)], from: 0 },
        ],
        2: [],
        3: [],
      },
      discards: {
        0: [],
        1: [sTile('sou', 9, 1), sTile('pin', 1), sTile('sou', 2)],
        2: [sTile('sou', 9, 2)],
        3: [sTile('sou', 9, 3)],
      },
      wall: new Array(10).fill(sTile('pin', 1)),
    };
    const pick = strongBot.pickDiscard({ state, seat: 0 });
    // Must not feed live middle man tiles (4m/5m/6m); should fold safe 9s genbutsu.
    expect(pick.kind === 'suit' && pick.suit === 'man').toBe(false);
    expect(sameFace(pick, sTile('sou', 9))).toBe(true);
  });

  it('is registered in allBots and deterministic across identical calls', () => {
    expect(allBots.strong).toBe(strongBot);
    const state = reduce(emptyState(DEFAULT_RULES), { t: 'startHand', seed: 42, dealer: 0 }).state;
    const a = strongBot.pickDiscard({ state, seat: 0 });
    const b = strongBot.pickDiscard({ state, seat: 0 });
    expect(a).toEqual(b);
  });

  it('looks at each plan once per different discard of a 14-tile single-suit hand', () => {
    const state = turnState({ faanMin: 3 }, '12233445567789m');
    const look = plans.missingFor;
    const looks: string[] = [];
    vi.spyOn(plans, 'missingFor').mockImplementation((plan, counts, ...rest) => {
      looks.push(`${JSON.stringify(plan)} ${counts}`);
      return look(plan, counts, ...rest);
    });
    strongBot.pickDiscard({ state, seat: 0 });
    vi.restoreAllMocks();

    expect(looks.length).toBeGreaterThan(9);
    expect(new Set(looks).size).toBe(looks.length);
  });

  it('steers toward extendedYaku patterns (無字 / 一條龍) when extendedYaku is enabled', () => {
    // 1-2-3-4-5-6-7-8m + 2-3-4p + 8-8s + lone honor W -> shedding W preserves both 一條龍 and 無字.
    const hand14: Tile[] = [
      sTile('man', 1),
      sTile('man', 2),
      sTile('man', 3),
      sTile('man', 4),
      sTile('man', 5),
      sTile('man', 6),
      sTile('man', 7),
      sTile('man', 8),
      sTile('pin', 2),
      sTile('pin', 3),
      sTile('pin', 4),
      sTile('sou', 8, 0),
      sTile('sou', 8, 1),
      hTile('W'),
    ];
    const state: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMin: 3, extendedYaku: true }),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: hand14, 1: [], 2: [], 3: [] },
      wall: new Array(36).fill(sTile('pin', 9)),
    };
    const pick = strongBot.pickDiscard({ state, seat: 0 });
    expect(pick.kind === 'honor' && pick.honor === 'W').toBe(true);
  });

  it('plays cleanly across a deterministic multi-regime matrix (faanMin 0, faanMin 3, extendedYaku + hk-exponential)', () => {
    const regimes = [
      soloRulesFrom({ ...DEFAULT_RULES, faanMin: 0 }),
      soloRulesFrom({ ...DEFAULT_RULES, faanMin: 3 }),
      soloRulesFrom({
        ...DEFAULT_RULES,
        faanMin: 3,
        extendedYaku: true,
        payoutMode: 'hk-exponential',
        faanMax: 10,
      }),
    ];
    const seats: Record<Seat, Bot<AnyBotKind>> = {
      0: strongBot,
      1: heuristicBot,
      2: strongBot,
      3: passiveBot,
    };

    let completedHands = 0;

    for (let rIdx = 0; rIdx < regimes.length; rIdx++) {
      const rules = regimes[rIdx]!;
      for (let h = 0; h < 4; h++) {
        let state = reduce(
          emptyState(rules),
          { t: 'startHand', seed: 5000 + rIdx * 100 + h, dealer: (h % 4) as Seat },
          1_700_000_000_000,
        ).state;
        let steps = 0;
        while (state.phase !== 'resolved' && steps < 400) {
          steps++;
          if (state.phase === 'turn') {
            runBotTurns(
              () => state,
              seats,
              (action) => {
                ({ state } = reduce(state, action, 1_700_000_000_000 + steps * 100));
              },
            );
          } else if (state.phase === 'awaitingClaims' && state.pendingClaims) {
            for (const seat of SEATS) {
              if (state.phase !== 'awaitingClaims' || !state.pendingClaims) break;
              if (seat === state.lastDiscard?.from) continue;
              if (state.pendingClaims.submitted[seat] !== undefined) continue;
              const claim = seats[seat].pickClaim({ state, seat });
              ({ state } = reduce(
                state,
                { t: 'declareClaim', seat, claim },
                1_700_000_000_000 + steps * 100,
              ));
            }
            if (state.phase === 'awaitingClaims') {
              ({ state } = reduce(state, { t: 'resolveClaims', nowMs: 1_700_000_999_000 }));
            }
          }
        }
        expect(state.phase).toBe('resolved');
        assertTileConservation(state);
        // Zero-sum scoreboard check under hk-exponential; non-negative sum under linear.
        const scoreSum = SEATS.reduce((acc: number, s) => acc + state.scoreboard[s], 0);
        if (rules.payoutMode === 'hk-exponential') {
          expect(scoreSum).toBe(0);
        } else {
          expect(scoreSum).toBeGreaterThanOrEqual(0);
        }
        completedHands++;
      }
    }

    expect(completedHands).toBe(12);
  });

  it('prefers full double-suji middle tile over unprotected live tiles when folding', () => {
    // Opponent seat 1 shows 3 exposed melds and discarded 1m + 7m -> 4m is double-suji safe, unlike
    // every other tile of seat 0's hand, which is too far from ready to win in the turns left.
    const hand14: Tile[] = [
      sTile('man', 2),
      sTile('man', 4),
      sTile('man', 6),
      sTile('man', 8),
      sTile('pin', 2),
      sTile('pin', 3),
      sTile('pin', 4),
      sTile('pin', 6),
      sTile('pin', 8),
      sTile('sou', 2),
      sTile('sou', 4),
      sTile('sou', 6),
      sTile('sou', 7),
      sTile('sou', 8),
    ];
    const state: GameState = {
      ...emptyState(DEFAULT_RULES),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: hand14, 1: [], 2: [], 3: [] },
      melds: {
        0: [],
        1: [
          { kind: 'peng', tiles: [hTile('E', 0), hTile('E', 1), hTile('E', 2)], from: 0 },
          { kind: 'peng', tiles: [hTile('Z', 0), hTile('Z', 1), hTile('Z', 2)], from: 2 },
          { kind: 'peng', tiles: [hTile('F', 0), hTile('F', 1), hTile('F', 2)], from: 3 },
        ],
        2: [],
        3: [],
      },
      discards: {
        0: [],
        1: [sTile('man', 1), sTile('man', 7)],
        2: [],
        3: [],
      },
      wall: new Array(10).fill(sTile('pin', 9)),
    };
    const pick = strongBot.pickDiscard({ state, seat: 0 });
    expect(sameFace(pick, sTile('man', 4))).toBe(true);
  });

  it('prefers recently table-passed tile over live tiles against an open-meld threat', () => {
    // Opponent seat 1 shows 2 exposed melds; seat 2 just discarded 5p without seat 1 winning ->
    // 5p is turn-recency safe (12 * 0.28 = 3.36) in seat 0's 3-shanten hand.
    const hand14: Tile[] = [
      sTile('man', 2),
      sTile('man', 4, 0),
      sTile('man', 4, 1),
      sTile('man', 6),
      sTile('man', 8),
      sTile('pin', 2, 0),
      sTile('pin', 2, 1),
      sTile('pin', 5),
      sTile('pin', 8),
      sTile('sou', 2),
      sTile('sou', 4),
      sTile('sou', 6),
      sTile('sou', 8, 0),
      sTile('sou', 8, 1),
    ];
    const state: GameState = {
      ...emptyState(DEFAULT_RULES),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: hand14, 1: [], 2: [], 3: [] },
      melds: {
        0: [],
        1: [
          { kind: 'peng', tiles: [hTile('Z', 0), hTile('Z', 1), hTile('Z', 2)], from: 3 },
          { kind: 'chi', tiles: [sTile('man', 1), sTile('man', 2, 1), sTile('man', 3)], from: 0 },
        ],
        2: [],
        3: [],
      },
      discards: {
        0: [],
        1: [hTile('W')],
        2: [sTile('pin', 5, 1)],
        3: [],
      },
      discardOrder: [
        { from: 1, tile: hTile('W') },
        { from: 2, tile: sTile('pin', 5, 1) },
      ],
      wall: new Array(10).fill(sTile('pin', 9)),
    };
    const pick = strongBot.pickDiscard({ state, seat: 0 });
    expect(sameFace(pick, sTile('pin', 5))).toBe(true);
  });

  it('pursues 七對子 (seven pairs) by keeping pairs and passing disruptive pengs', () => {
    // 6 distinct pairs + 2 singletons (1m, 9s) -> 7-pairs tenpai! Must discard a singleton (1m or 9s),
    // never break any of the 6 pairs.
    const hand14: Tile[] = [
      sTile('man', 2, 0),
      sTile('man', 2, 1),
      sTile('man', 5, 0),
      sTile('man', 5, 1),
      sTile('pin', 3, 0),
      sTile('pin', 3, 1),
      sTile('pin', 7, 0),
      sTile('pin', 7, 1),
      sTile('sou', 4, 0),
      sTile('sou', 4, 1),
      hTile('W', 0),
      hTile('W', 1),
      sTile('man', 1),
      sTile('sou', 9),
    ];
    const state: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMin: 3, allowSevenPairs: true }),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: hand14, 1: [], 2: [], 3: [] },
      wall: new Array(36).fill(sTile('pin', 1)),
    };
    const pick = strongBot.pickDiscard({ state, seat: 0 });
    expect(sameFace(pick, sTile('man', 1)) || sameFace(pick, sTile('sou', 9))).toBe(true);

    // When tenpai for 7-pairs (13 tiles) and opponent discards 2m, must PASS peng (do not destroy 七對子!).
    const hand13 = hand14.slice(0, 13);
    const claimState: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMin: 3, allowSevenPairs: true }),
      phase: 'awaitingClaims',
      turn: 1,
      hands: { 0: hand13, 1: [], 2: [], 3: [] },
      lastDiscard: { tile: sTile('man', 2, 2), from: 1 },
      pendingClaims: {
        discard: { tile: sTile('man', 2, 2), from: 1 },
        deadlineMs: 1_700_000_010_000,
        submitted: {},
      },
      wall: new Array(36).fill(sTile('pin', 1)),
    };
    expect(strongBot.pickClaim({ state: claimState, seat: 0 })).toEqual({ kind: 'pass' });
  });

  it('pursues 十三幺 (thirteen orphans) by shedding middle tiles and passing disruptive pengs', () => {
    // 11 distinct terminals/honors + pair on B + 1 stray middle tile 5p -> 1-shanten for 十三幺!
    const hand14: Tile[] = [
      sTile('man', 1),
      sTile('man', 9),
      sTile('pin', 1),
      sTile('pin', 9),
      sTile('sou', 1),
      sTile('sou', 9),
      hTile('E'),
      hTile('S'),
      hTile('W'),
      hTile('Z'),
      hTile('F'),
      hTile('B', 0),
      hTile('B', 1),
      sTile('pin', 5),
    ];
    const state: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMin: 3, allowThirteenOrphans: true }),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: hand14, 1: [], 2: [], 3: [] },
      wall: new Array(36).fill(sTile('pin', 2)),
    };
    const pick = strongBot.pickDiscard({ state, seat: 0 });
    expect(sameFace(pick, sTile('pin', 5))).toBe(true);

    // Must pass a peng on B when pursuing 1-shanten 十三幺.
    const claimState: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMin: 3, allowThirteenOrphans: true }),
      phase: 'awaitingClaims',
      turn: 2,
      hands: { 0: hand14.slice(0, 13), 1: [], 2: [], 3: [] },
      lastDiscard: { tile: hTile('B', 2), from: 2 },
      pendingClaims: {
        discard: { tile: hTile('B', 2), from: 2 },
        deadlineMs: 1_700_000_010_000,
        submitted: {},
      },
      wall: new Array(36).fill(sTile('pin', 2)),
    };
    expect(strongBot.pickClaim({ state: claimState, seat: 0 })).toEqual({ kind: 'pass' });
  });

  it('claims a needed yakuhai peng (dragon Z) under faanMin: 1 when it advances the hand', () => {
    const hand13: Tile[] = [
      sTile('man', 1),
      sTile('man', 2),
      sTile('man', 3),
      sTile('pin', 4),
      sTile('pin', 5),
      sTile('pin', 6),
      sTile('sou', 4),
      sTile('sou', 5),
      sTile('pin', 8, 0),
      sTile('pin', 8, 1),
      hTile('Z', 0),
      hTile('Z', 1),
      sTile('man', 9),
    ];
    const claimState: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMin: 1 }),
      phase: 'awaitingClaims',
      turn: 2,
      hands: { 0: hand13, 1: [], 2: [], 3: [] },
      lastDiscard: { tile: hTile('Z', 2), from: 2 },
      pendingClaims: {
        discard: { tile: hTile('Z', 2), from: 2 },
        deadlineMs: 1_700_000_010_000,
        submitted: {},
      },
      wall: new Array(36).fill(sTile('pin', 2)),
    };
    expect(strongBot.pickClaim({ state: claimState, seat: 0 })).toEqual({ kind: 'peng' });
  });

  it('completes 4x strongBot self-play stress hands across all 4 RULE_PRESETS with zero illegal actions or deadlocks', () => {
    const seats: Record<Seat, Bot<AnyBotKind>> = {
      0: strongBot,
      1: strongBot,
      2: strongBot,
      3: strongBot,
    };

    let totalHands = 0;

    for (let pIdx = 0; pIdx < RULE_PRESETS.length; pIdx++) {
      const preset = RULE_PRESETS[pIdx]!;
      const rules = soloRulesFrom({ ...DEFAULT_RULES, ...preset.rules });
      let state = reduce(
        emptyState(rules),
        { t: 'startHand', seed: 8000 + pIdx * 50, dealer: 0 },
        1_700_000_000_000,
      ).state;

      // Play up to 3 consecutive hands per preset via `startNextHand` (stopping early if match completes).
      for (let h = 0; h < 3; h++) {
        let steps = 0;
        while (state.phase !== 'resolved' && steps < 450) {
          steps++;
          if (state.phase === 'turn') {
            runBotTurns(
              () => state,
              seats,
              (action) => {
                ({ state } = reduce(state, action, 1_700_000_000_000 + steps * 100));
              },
            );
          } else if (state.phase === 'awaitingClaims' && state.pendingClaims) {
            for (const seat of SEATS) {
              if (state.phase !== 'awaitingClaims' || !state.pendingClaims) break;
              if (seat === state.lastDiscard?.from) continue;
              if (state.pendingClaims.submitted[seat] !== undefined) continue;
              const claim = seats[seat].pickClaim({ state, seat });
              ({ state } = reduce(
                state,
                { t: 'declareClaim', seat, claim },
                1_700_000_000_000 + steps * 100,
              ));
            }
            if (state.phase === 'awaitingClaims') {
              ({ state } = reduce(state, { t: 'resolveClaims', nowMs: 1_700_000_999_000 }));
            }
          }
        }

        expect(state.phase).toBe('resolved');
        assertTileConservation(state);
        const sum = SEATS.reduce((acc: number, s) => acc + state.scoreboard[s], 0);
        if (rules.payoutMode === 'hk-exponential') {
          expect(sum).toBe(0);
        } else {
          expect(sum).toBeGreaterThanOrEqual(0);
        }
        totalHands++;

        const nextRound = nextRoundState(state);
        if (nextRound.matchComplete) break;
        if (h < 2) {
          state = startNextHand(
            state,
            8001 + pIdx * 50 + h,
            1_700_000_000_000 + (h + 1) * 50_000,
          ).state;
          expect(state.dealer).toBe(nextRound.dealer);
          expect(state.prevailingWind).toBe(nextRound.prevailingWind);
        }
      }
    }

    expect(totalHands).toBeGreaterThanOrEqual(12);
  });

  it('breaks equal-ukeire tenpai ties by preferring ryanmen over kanchan', () => {
    // Hand: 123p 789p 456s 88s + 3m 5m 6m (14 tiles):
    //   - discard 3m -> 56m ryanmen waiting 4m/7m; put 4 copies of 7m in discards -> 4 live copies!
    //   - discard 6m -> 35m kanchan waiting 4m -> 4 live copies!
    // Both discards yield identical shanten=0 and ukeire=4, and both 3m/6m have comparable danger
    // (put 3m and 6m both in seat 1/2/3 discards -> identical danger = 0), so waitShapeBonus
    // cleanly breaks the tie for ryanmen (discard 3m) over kanchan (discard 6m)!
    const hand14: Tile[] = [
      sTile('pin', 1),
      sTile('pin', 2),
      sTile('pin', 3),
      sTile('pin', 7),
      sTile('pin', 8),
      sTile('pin', 9),
      sTile('sou', 4),
      sTile('sou', 5),
      sTile('sou', 6),
      sTile('sou', 8, 0),
      sTile('sou', 8, 1),
      sTile('man', 3),
      sTile('man', 5),
      sTile('man', 6),
    ];
    const state: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMin: 0 }),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: hand14, 1: [], 2: [], 3: [] },
      discards: {
        0: [sTile('man', 7, 0), sTile('man', 7, 1)],
        1: [sTile('man', 7, 2), sTile('man', 3, 1), sTile('man', 6, 1)],
        2: [sTile('man', 7, 3), sTile('man', 3, 2), sTile('man', 6, 2)],
        3: [sTile('man', 3, 3), sTile('man', 6, 3)],
      },
      wall: new Array(30).fill(sTile('pin', 4)),
    };
    const pick = strongBot.pickDiscard({ state, seat: 0 });
    expect(sameFace(pick, sTile('man', 3))).toBe(true);
  });

  it('prefers safe keishiki-tenpai retention over reckless middle discard when wall <= 12', () => {
    // Late wall (8 tiles left) against an opponent showing 2 exposed melds.
    // Hand: 123p 789p 456s 88s + 3m 5m 6m:
    //   - discard 6m -> genbutsu to all opponents (danger 0!), keeps tenpai (4 live waits on 4m)
    //   - discard 3m -> unprotected live tile against open-meld threat (high danger!), and no
    //     better wait: every 7m is on the table, so 56m waits on the same 4m
    const hand14: Tile[] = [
      sTile('pin', 1),
      sTile('pin', 2),
      sTile('pin', 3),
      sTile('pin', 7),
      sTile('pin', 8),
      sTile('pin', 9),
      sTile('sou', 4),
      sTile('sou', 5),
      sTile('sou', 6),
      sTile('sou', 8, 0),
      sTile('sou', 8, 1),
      sTile('man', 3),
      sTile('man', 5),
      sTile('man', 6),
    ];
    const state: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMin: 0 }),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: hand14, 1: [], 2: [], 3: [] },
      melds: {
        0: [],
        1: [
          { kind: 'peng', tiles: [hTile('E', 0), hTile('E', 1), hTile('E', 2)], from: 0 },
          { kind: 'peng', tiles: [hTile('Z', 0), hTile('Z', 1), hTile('Z', 2)], from: 2 },
        ],
        2: [],
        3: [],
      },
      discards: {
        0: [sTile('man', 7, 0), sTile('man', 7, 1)],
        1: [sTile('man', 6, 1), sTile('man', 7, 2)],
        2: [sTile('man', 6, 2), sTile('man', 7, 3)],
        3: [sTile('man', 6, 3)],
      },
      wall: new Array(8).fill(sTile('pin', 4)),
    };
    const pick = strongBot.pickDiscard({ state, seat: 0 });
    expect(sameFace(pick, sTile('man', 6))).toBe(true);
  });

  it('folds defensively in low-wall endgame (wall <= 8) when shanten >= 2 even with concealed opponents', () => {
    // Wall has only 6 tiles remaining (<= 2 draws per seat), no opponent has exposed melds,
    // and seat 0 is 3-shanten holding dangerous live middle tiles (4m/5m/6m/5p/5s) plus 9s genbutsu
    // already discarded by all 3 opponents. Must fold 9s rather than tossing live middle tiles!
    const hand14: Tile[] = [
      sTile('man', 4),
      sTile('man', 5),
      sTile('man', 6),
      sTile('pin', 2),
      sTile('pin', 5),
      sTile('pin', 7),
      sTile('sou', 3),
      sTile('sou', 5),
      sTile('sou', 8),
      sTile('sou', 9, 0),
      hTile('E'),
      hTile('S'),
      hTile('W'),
      hTile('N'),
    ];
    const state: GameState = {
      ...emptyState(DEFAULT_RULES),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: hand14, 1: [], 2: [], 3: [] },
      discards: {
        0: [],
        1: [sTile('sou', 9, 1)],
        2: [sTile('sou', 9, 2)],
        3: [sTile('sou', 9, 3)],
      },
      wall: new Array(6).fill(sTile('pin', 1)),
    };
    const pick = strongBot.pickDiscard({ state, seat: 0 });
    expect(sameFace(pick, sTile('sou', 9))).toBe(true);
  });

  it('rejects peng and chi opens that leave 0 live waits (dead hand) or occur on wall === 0', () => {
    // 1-shanten hand where peng on Z advances to tenpai on kanchan 4m (3m-5m),
    // but all 4 copies of 4m are already in table discards (0 live waits), and one draw is left!
    const pengDeadHand: Tile[] = [
      sTile('pin', 1),
      sTile('pin', 2),
      sTile('pin', 3),
      sTile('sou', 7),
      sTile('sou', 8),
      sTile('sou', 9),
      sTile('man', 3),
      sTile('man', 5),
      sTile('pin', 8, 0),
      sTile('pin', 8, 1),
      hTile('Z', 0),
      hTile('Z', 1),
      sTile('sou', 1),
    ];
    const pengDeadState: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMin: 1 }),
      phase: 'awaitingClaims',
      turn: 2,
      hands: { 0: pengDeadHand, 1: [], 2: [], 3: [] },
      lastDiscard: { tile: hTile('Z', 2), from: 2 },
      pendingClaims: {
        discard: { tile: hTile('Z', 2), from: 2 },
        deadlineMs: 1_700_000_010_000,
        submitted: {},
      },
      discards: {
        0: [sTile('man', 4, 0)],
        1: [sTile('man', 4, 1)],
        2: [sTile('man', 4, 2)],
        3: [sTile('man', 4, 3)],
      },
      wall: new Array(4).fill(sTile('pin', 9)),
    };
    expect(strongBot.pickClaim({ state: pengDeadState, seat: 0 })).toEqual({ kind: 'pass' });

    // 1-shanten hand where chi 456p advances to tenpai on kanchan 2s (1s-3s),
    // but all 4 copies of 2s are already discarded (0 live waits), again with one draw left!
    const chiDeadHand: Tile[] = [
      sTile('man', 1),
      sTile('man', 2),
      sTile('man', 3),
      sTile('sou', 7),
      sTile('sou', 8),
      sTile('sou', 9),
      sTile('pin', 4),
      sTile('pin', 5),
      sTile('sou', 1),
      sTile('sou', 3),
      sTile('pin', 8, 0),
      sTile('pin', 8, 1),
      sTile('man', 9),
    ];
    const chiDeadState: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMin: 0 }),
      phase: 'awaitingClaims',
      turn: 3,
      hands: { 0: chiDeadHand, 1: [], 2: [], 3: [] },
      lastDiscard: { tile: sTile('pin', 6), from: 3 },
      pendingClaims: {
        discard: { tile: sTile('pin', 6), from: 3 },
        deadlineMs: 1_700_000_010_000,
        submitted: {},
      },
      discards: {
        0: [sTile('sou', 2, 0)],
        1: [sTile('sou', 2, 1)],
        2: [sTile('sou', 2, 2)],
        3: [sTile('sou', 2, 3)],
      },
      wall: new Array(4).fill(sTile('pin', 9)),
    };
    expect(strongBot.pickClaim({ state: chiDeadState, seat: 0 })).toEqual({ kind: 'pass' });

    // On the final discard (`wall: []`), even a normally live yakuhai peng cannot draw again -> pass!
    const emptyWallPengState: GameState = {
      ...pengDeadState,
      discards: { 0: [], 1: [], 2: [], 3: [] },
      wall: [],
    };
    expect(strongBot.pickClaim({ state: emptyWallPengState, seat: 0 })).toEqual({ kind: 'pass' });
  });

  it('seizes last-tile 河底撈魚 ron and 海底撈月 tsumo wins unlocked by +1 last-tile faan', () => {
    // 1. 河底撈魚 (last-discard ron when wall === []):
    //    Concealed 平和 hand (門前清 +1, 平和 +1 = 2 faan < faanMin: 3),
    //    plus 海底撈月 (+1 on final discard) = 3 faan >= faanMin: 3!
    const tenpai13: Tile[] = [
      sTile('man', 1),
      sTile('man', 2),
      sTile('man', 3),
      sTile('pin', 4),
      sTile('pin', 5),
      sTile('pin', 6),
      sTile('sou', 7),
      sTile('sou', 8),
      sTile('sou', 9),
      sTile('sou', 4),
      sTile('sou', 5),
      sTile('pin', 8, 0),
      sTile('pin', 8, 1),
    ];
    const houteiState: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMin: 3 }),
      phase: 'awaitingClaims',
      turn: 2,
      hands: { 0: tenpai13, 1: [], 2: [], 3: [] },
      lastDiscard: { tile: sTile('sou', 3), from: 2 },
      pendingClaims: {
        discard: { tile: sTile('sou', 3), from: 2 },
        deadlineMs: 1_700_000_010_000,
        submitted: { 1: { kind: 'pass' }, 3: { kind: 'pass' } },
      },
      discards: { 0: [sTile('man', 9, 3)], 1: [], 2: [sTile('sou', 3)], 3: [] },
      discardOrder: [
        { from: 0, tile: sTile('man', 9, 3) },
        { from: 2, tile: sTile('sou', 3) },
      ],
      wall: [],
      deadWall: [hTile('N', 3)],
    };
    expect(strongBot.pickClaim({ state: houteiState, seat: 0 })).toEqual({ kind: 'hu' });
    const { state: wonRon } = reduce(
      houteiState,
      { t: 'declareClaim', seat: 0, claim: { kind: 'hu' } },
      1_700_000_001_000,
    );
    expect(wonRon.phase).toBe('resolved');
    expect(wonRon.lastResult?.kind).toBe('win');
    if (wonRon.lastResult?.kind === 'win') {
      expect(wonRon.lastResult.faan).toBe(3);
      expect(wonRon.lastResult.breakdown.some((b) => b.name === '海底撈月')).toBe(true);
    }

    // 2. 海底撈月 (last-tile self-draw via runBotTurns):
    //    Concealed non-平和 hand (111m triplet): 自摸 (+1) + 門前清 (+1) = 2 faan,
    //    drawing the final wall tile (3s) empties wall -> 海底撈月 (+1) = 3 faan >= faanMin: 3!
    const haiteiHand13: Tile[] = [
      sTile('man', 1, 0),
      sTile('man', 1, 1),
      sTile('man', 1, 2),
      sTile('pin', 4),
      sTile('pin', 5),
      sTile('pin', 6),
      sTile('sou', 7),
      sTile('sou', 8),
      sTile('sou', 9),
      sTile('sou', 4),
      sTile('sou', 5),
      sTile('pin', 8, 0),
      sTile('pin', 8, 1),
    ];
    let haiteiState: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMin: 3 }),
      phase: 'turn',
      turn: 0,
      hasDrawn: false,
      drewThisTurn: false,
      hands: { 0: haiteiHand13, 1: [], 2: [], 3: [] },
      discards: { 0: [sTile('man', 9, 3)], 1: [], 2: [], 3: [] },
      wall: [sTile('sou', 3)],
      deadWall: [hTile('N', 3)],
    };
    runBotTurns(
      () => haiteiState,
      { 0: strongBot, 1: null, 2: null, 3: null },
      (action) => {
        ({ state: haiteiState } = reduce(haiteiState, action, 1_700_000_000_000));
      },
    );
    expect(haiteiState.phase).toBe('resolved');
    expect(haiteiState.lastResult?.kind).toBe('win');
    if (haiteiState.lastResult?.kind === 'win') {
      expect(haiteiState.lastResult.selfDraw).toBe(true);
      expect(haiteiState.lastResult.faan).toBe(3);
      expect(haiteiState.lastResult.breakdown.some((b) => b.name === '海底撈月')).toBe(true);
    }
  });

  it('agrees with defense-folding drills across 20 seeds by picking the safe genbutsu discard', () => {
    for (let seed = 0; seed < 20; seed++) {
      const drill = generateCategoryDrill('defense-folding', `bot-align-${seed}`);
      const state: GameState = {
        ...emptyState(DEFAULT_RULES),
        phase: 'turn',
        turn: 0,
        hasDrawn: true,
        drewThisTurn: true,
        hands: { 0: drill.hand, 1: [], 2: [], 3: [] },
        melds: { 0: [], 1: drill.opponentMelds ?? [], 2: [], 3: [] },
        discards: { 0: [], 1: drill.opponentDiscards ?? [], 2: [], 3: [] },
        wall: new Array(8).fill(sTile('pin', 1, 3)),
      };
      const pick = strongBot.pickDiscard({ state, seat: 0 });
      expect(drill.optimalTiles.some((opt) => sameFace(opt, pick))).toBe(true);
    }
  });

  it('aligns strongBot defensive folding with computeDiscardDangerMap lowest-danger tile', () => {
    const drill = generateCategoryDrill('defense-folding', 'danger-map-sync');
    const state: GameState = {
      ...emptyState(DEFAULT_RULES),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: drill.hand, 1: [], 2: [], 3: [] },
      melds: { 0: [], 1: drill.opponentMelds ?? [], 2: [], 3: [] },
      discards: { 0: [], 1: drill.opponentDiscards ?? [], 2: [], 3: [] },
      wall: new Array(8).fill(sTile('pin', 1, 3)),
    };
    const map = computeDiscardDangerMap(state, 0);
    const pick = strongBot.pickDiscard({ state, seat: 0 });
    const pickedAssessment = map.byFace[faceKey(pick)]!;
    const minScoreInHand = Math.min(...drill.hand.map((t) => map.byFace[faceKey(t)]!.rawDanger));
    expect(pickedAssessment.rawDanger).toBe(minScoreInHand);
    expect(pickedAssessment.reasons).toContain('genbutsu');
  });

  it('folds earlier against a critical-pressure flush opponent (wall = 28) without feeding the suspected flush suit', () => {
    // Wall has 28 tiles remaining (earlier than the standard <= 24 late-wall window),
    // yet seat 1 already shows 3 exposed pin melds + 4 off-suit discards -> pressureLevel === 'critical'!
    // Seat 0 is 3-shanten holding live pin middle tiles (4p/5p/6p) and safe genbutsu 9s.
    const hand14: Tile[] = [
      sTile('pin', 4),
      sTile('pin', 5),
      sTile('pin', 6),
      sTile('man', 1),
      sTile('man', 3),
      sTile('man', 6),
      sTile('man', 8),
      sTile('sou', 2),
      sTile('sou', 5),
      sTile('sou', 7),
      sTile('sou', 9, 0),
      hTile('E'),
      hTile('S'),
      hTile('W'),
    ];
    const state: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMin: 3 }),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: hand14, 1: [], 2: [], 3: [] },
      melds: {
        0: [],
        1: [
          { kind: 'chi', tiles: [sTile('pin', 1), sTile('pin', 2), sTile('pin', 3)], from: 0 },
          { kind: 'chi', tiles: [sTile('pin', 7), sTile('pin', 8), sTile('pin', 9)], from: 0 },
          {
            kind: 'peng',
            tiles: [sTile('pin', 9, 1), sTile('pin', 9, 2), sTile('pin', 9, 3)],
            from: 2,
          },
        ],
        2: [],
        3: [],
      },
      discards: {
        0: [],
        1: [sTile('sou', 9, 1), sTile('man', 2), sTile('man', 9), sTile('sou', 1)],
        2: [sTile('sou', 9, 2)],
        3: [sTile('sou', 9, 3)],
      },
      wall: new Array(28).fill(sTile('man', 4)),
    };

    const threat = estimateOpponentThreat(state, 0, 1);
    expect(threat.pressureLevel).toBe('critical');
    expect(threat.suspectedFlushSuit).toBe('pin');

    const pick = strongBot.pickDiscard({ state, seat: 0 });
    expect(pick.kind === 'suit' && pick.suit === 'pin').toBe(false);
    expect(sameFace(pick, sTile('sou', 9))).toBe(true);
  });

  it('prefers elite/strong live scorable tenpai over dead/unscorable or weak traps via gradeTenpaiHand', () => {
    // 1. Unscorable tenpai trap vs scorable tenpai:
    //    Open chi [123m], concealed 456m 789m 222m 5m 5p under faanMin: 3:
    //    - discard 5m -> open mixed-suit tanki on 5p (0 faan, grade === 'dead' below-faan-min!)
    //    - discard 5p -> open 清一色 tanki on 5m (7 faan, grade === 'strong'!)
    const parsed = parseHandNotation('4567892225m 5p [123m]');
    if (!parsed.ok) throw new Error(parsed.error.message);
    const faanTrapState: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMin: 3 }),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: parsed.concealed, 1: [], 2: [], 3: [] },
      melds: { 0: parsed.melds, 1: [], 2: [], 3: [] },
      discards: { 0: [sTile('man', 5, 2)], 1: [], 2: [], 3: [] },
      wall: new Array(28).fill(sTile('sou', 1, 3)),
    };
    const trapGrade = gradeTenpaiHand({
      concealed: removeFirstFace(parsed.concealed, sTile('man', 5)),
      melds: parsed.melds,
      rules: faanTrapState.rules,
      visible: [sTile('man', 5, 2)],
    });
    expect(trapGrade?.grade).toBe('dead');
    expect(trapGrade?.reasons).toContain('below-faan-min');

    const pick1 = strongBot.pickDiscard({ state: faanTrapState, seat: 0 });
    expect(sameFace(pick1, sTile('pin', 5))).toBe(true);

    // 2. Elite multi-way sanmenchan (11 live copies) vs weak/playable kanchan (2 live copies):
    //    123m 456p 88p + 23456s + 9s -> discarding 9s keeps elite 3-way 23456s (1s/4s/7s = 11 live)
    //    vs discarding 2s/6s which narrows waits!
    const multiParsed = parseHandNotation('123m 456p 88p 234569s');
    if (!multiParsed.ok) throw new Error(multiParsed.error.message);
    const multiState: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMin: 0 }),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: multiParsed.concealed, 1: [], 2: [], 3: [] },
      wall: new Array(30).fill(sTile('man', 9, 3)),
    };
    const pick2 = strongBot.pickDiscard({ state: multiState, seat: 0 });
    expect(sameFace(pick2, sTile('sou', 9))).toBe(true);

    // 3. Unscorable tenpai trap vs high-upside 1-shanten rebuild under faanMin: 3:
    //    Open chi [123m], concealed 456m 789m 56m 2m 88p (11 tiles):
    //    - discard 2m -> open mixed-suit tenpai (0 ron / 1 tsumo < faanMin: 3 -> grade === 'dead'!)
    //    - discard 8p -> live 1-shanten rebuilding toward 清一色 (7 faan)!
    const rebuildParsed = parseHandNotation('456789562m 88p [123m]');
    if (!rebuildParsed.ok) throw new Error(rebuildParsed.error.message);
    const rebuildState: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMin: 3 }),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: rebuildParsed.concealed, 1: [], 2: [], 3: [] },
      melds: { 0: rebuildParsed.melds, 1: [], 2: [], 3: [] },
      wall: new Array(28).fill(sTile('sou', 1, 3)),
    };
    const pick3 = strongBot.pickDiscard({ state: rebuildState, seat: 0 });
    // Must refuse to discard 2m (the sole tenpai discard, which is 'dead' below-faan-min)
    // and instead step back to a live 1-shanten rebuild!
    expect(sameFace(pick3, sTile('man', 2))).toBe(false);
    expect(
      shanten({ hand: removeFirstFace(rebuildParsed.concealed, pick3), exposedMelds: 1 }),
    ).toBe(1);

    // 4. Dead-tenpai claim rejection via gradeTenpaiHand (even when heuristic claimFitsFaanStrategy passes):
    //    Concealed 456p 789s 45s 88p 22m 9p (13 tiles) under faanMin: 3:
    //    Peng on 2m + discard 9p enters open 0-ron / 1-tsumo tenpai (grade === 'dead' below-faan-min) -> pass!
    const pengTrapParsed = parseHandNotation('456p 789s 45s 88p 22m 9p');
    if (!pengTrapParsed.ok) throw new Error(pengTrapParsed.error.message);
    const pengTrapState: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMin: 3 }),
      phase: 'awaitingClaims',
      turn: 2,
      hands: { 0: pengTrapParsed.concealed, 1: [], 2: [], 3: [] },
      lastDiscard: { tile: sTile('man', 2, 2), from: 2 },
      pendingClaims: {
        discard: { tile: sTile('man', 2, 2), from: 2 },
        deadlineMs: 1_700_000_010_000,
        submitted: {},
      },
      wall: new Array(28).fill(sTile('pin', 9, 3)),
    };
    expect(strongBot.pickClaim({ state: pengTrapState, seat: 0 })).toEqual({ kind: 'pass' });

    // Same trap with chi under faanMin: 3: left neighbor discards 1m -> chi [123m] + discard 9p
    // enters open 0-faan tenpai (grade === 'dead' below-faan-min) -> pass!
    const chiTrapParsed = parseHandNotation('456p 789s 45s 88p 23m 9p');
    if (!chiTrapParsed.ok) throw new Error(chiTrapParsed.error.message);
    const chiTrapState: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMin: 3 }),
      phase: 'awaitingClaims',
      turn: 3,
      hands: { 0: chiTrapParsed.concealed, 1: [], 2: [], 3: [] },
      lastDiscard: { tile: sTile('man', 1), from: 3 },
      pendingClaims: {
        discard: { tile: sTile('man', 1), from: 3 },
        deadlineMs: 1_700_000_010_000,
        submitted: {},
      },
      wall: new Array(28).fill(sTile('pin', 9, 3)),
    };
    expect(strongBot.pickClaim({ state: chiTrapState, seat: 0 })).toEqual({ kind: 'pass' });
  });

  it('declines concealed and added kongs that break scorable tenpai or collapse waits to dead', () => {
    // 1. Concealed kong breaks an elite 4-way tenpai (3455556m 123p 789s 9s -> discard 9s waits 3/4/6/7m)
    //    into 1-shanten (346m 123p 789s 9s [5555m]).
    const breakTenpaiHand = [
      sTile('man', 3, 0),
      sTile('man', 4, 0),
      sTile('man', 5, 0),
      sTile('man', 5, 1),
      sTile('man', 5, 2),
      sTile('man', 5, 3),
      sTile('man', 6, 0),
      sTile('pin', 1, 0),
      sTile('pin', 2, 0),
      sTile('pin', 3, 0),
      sTile('sou', 7, 0),
      sTile('sou', 8, 0),
      sTile('sou', 9, 0),
      sTile('sou', 9, 1),
    ];
    const breakConcealedState: GameState = {
      ...emptyState(soloRulesFrom(DEFAULT_RULES)),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: breakTenpaiHand, 1: [], 2: [], 3: [] },
      wall: new Array(30).fill(sTile('pin', 9, 3)),
      deadWall: [hTile('N', 3), hTile('W', 3)],
    };
    expect(strongBot.pickTurnAction?.({ state: breakConcealedState, seat: 0 })).toBeNull();

    // 2. Concealed kong keeps shanten === 0 yet collapses a live strong tenpai into a 0-live-copy dead wait:
    //    34m 5555m 678m 123p 88p (discard 3m -> 456m 555m 78m 123p 88p waiting 6m/9m = 6+ live outs!)
    //    vs concealed kong 5555m -> 34m 678m 123p 88p [5555m] waiting 2m/5m, where all 4 copies of 2m
    //    are already visible in discards and all 4 copies of 5m are inside the kong (0 live outs -> dead!).
    const deadAfterKongHand = [
      sTile('man', 3, 0),
      sTile('man', 4, 0),
      sTile('man', 5, 0),
      sTile('man', 5, 1),
      sTile('man', 5, 2),
      sTile('man', 5, 3),
      sTile('man', 6, 0),
      sTile('man', 7, 0),
      sTile('man', 8, 0),
      sTile('pin', 1, 0),
      sTile('pin', 2, 0),
      sTile('pin', 3, 0),
      sTile('pin', 8, 0),
      sTile('pin', 8, 1),
    ];
    const deadConcealedState: GameState = {
      ...emptyState(soloRulesFrom(DEFAULT_RULES)),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: deadAfterKongHand, 1: [], 2: [], 3: [] },
      discards: {
        0: [sTile('man', 2, 0), sTile('man', 2, 1)],
        1: [sTile('man', 2, 2)],
        2: [sTile('man', 2, 3)],
        3: [],
      },
      wall: new Array(28).fill(sTile('sou', 1, 3)),
      deadWall: [hTile('N', 3), hTile('W', 3)],
    };
    expect(strongBot.pickTurnAction?.({ state: deadConcealedState, seat: 0 })).toBeNull();

    // 3. Added kong (`declareGangPromoted`) that would break an active tenpai into 1-shanten:
    //    Open peng [555m], concealed 45m 123p 789s 88p 9s (discard 9s -> tenpai 45m ryanmen;
    //    promoting 5m drops 5m and breaks tenpai into 1-shanten!).
    const breakAddedState: GameState = {
      ...emptyState(soloRulesFrom(DEFAULT_RULES)),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: {
        0: [
          sTile('man', 4, 0),
          sTile('man', 5, 3),
          sTile('pin', 1, 0),
          sTile('pin', 2, 0),
          sTile('pin', 3, 0),
          sTile('sou', 7, 0),
          sTile('sou', 8, 0),
          sTile('sou', 9, 0),
          sTile('pin', 8, 0),
          sTile('pin', 8, 1),
          sTile('sou', 9, 1),
        ],
        1: [],
        2: [],
        3: [],
      },
      melds: {
        0: [
          {
            kind: 'peng',
            tiles: [sTile('man', 5, 0), sTile('man', 5, 1), sTile('man', 5, 2)],
            from: 2,
          },
        ],
        1: [],
        2: [],
        3: [],
      },
      wall: new Array(30).fill(sTile('sou', 1, 3)),
      deadWall: [hTile('N', 3), hTile('W', 3)],
    };
    expect(strongBot.pickTurnAction?.({ state: breakAddedState, seat: 0 })).toBeNull();
  });

  it('guards added kongs against 搶槓 robbing risk under opponent threat while declaring safe value kongs', () => {
    const pinFlushMelds = [
      {
        kind: 'chi' as const,
        tiles: [sTile('pin', 1), sTile('pin', 2), sTile('pin', 3)],
        from: 0 as const,
      },
      {
        kind: 'chi' as const,
        tiles: [sTile('pin', 7), sTile('pin', 8), sTile('pin', 9)],
        from: 0 as const,
      },
      {
        kind: 'peng' as const,
        tiles: [sTile('pin', 9, 1), sTile('pin', 9, 2), sTile('pin', 9, 3)],
        from: 2 as const,
      },
    ];

    const seat0PromotableHand = [
      sTile('pin', 5, 3),
      sTile('man', 1, 0),
      sTile('man', 2, 0),
      sTile('man', 3, 0),
      sTile('man', 4, 0),
      sTile('man', 5, 0),
      sTile('man', 6, 0),
      sTile('sou', 4, 0),
      sTile('sou', 5, 0),
      sTile('sou', 8, 0),
      sTile('sou', 8, 1),
    ];
    const peng5p = {
      kind: 'peng' as const,
      tiles: [sTile('pin', 5, 0), sTile('pin', 5, 1), sTile('pin', 5, 2)],
      from: 2 as const,
    };

    // 1. Opponent seat 1 shows critical exposed pin-flush threat at wall = 24:
    //    Promoting 5p risks gifting a 搶槓 flush win -> decline!
    const riskyRobState: GameState = {
      ...emptyState(soloRulesFrom(DEFAULT_RULES)),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: seat0PromotableHand, 1: [], 2: [], 3: [] },
      melds: { 0: [peng5p], 1: pinFlushMelds, 2: [], 3: [] },
      discards: {
        0: [sTile('sou', 1, 0)],
        1: [sTile('man', 9, 0), sTile('sou', 2, 0), sTile('man', 8, 0), sTile('sou', 9, 0)],
        2: [],
        3: [],
      },
      wall: new Array(24).fill(sTile('sou', 1, 3)),
      deadWall: [hTile('N', 3), hTile('W', 3)],
    };
    expect(estimateOpponentThreat(riskyRobState, 0, 1).pressureLevel).toBe('critical');
    expect(strongBot.pickTurnAction?.({ state: riskyRobState, seat: 0 })).toBeNull();

    // 2. Final cycle (wallRemaining <= 4): allow added kong for extra replacement draw / 槓上開花 upside.
    const endgameRobState: GameState = {
      ...riskyRobState,
      wall: new Array(4).fill(sTile('sou', 1, 3)),
    };
    expect(strongBot.pickTurnAction?.({ state: endgameRobState, seat: 0 })).toEqual({
      t: 'declareGangPromoted',
      seat: 0,
      tile: sTile('pin', 5, 3),
    });

    // 3. Safe honor added kong (dragon Z peng) against opponent's exposed pin flush:
    //    3 copies in our peng + 1 in hand cannot be robbed by an open-meld opponent -> declare!
    const safeHonorAddedState: GameState = {
      ...riskyRobState,
      hands: {
        0: [hTile('Z', 3), ...seat0PromotableHand.slice(1)],
        1: [],
        2: [],
        3: [],
      },
      melds: {
        0: [{ kind: 'peng', tiles: [hTile('Z', 0), hTile('Z', 1), hTile('Z', 2)], from: 2 }],
        1: pinFlushMelds,
        2: [],
        3: [],
      },
    };
    expect(strongBot.pickTurnAction?.({ state: safeHonorAddedState, seat: 0 })).toEqual({
      t: 'declareGangPromoted',
      seat: 0,
      tile: hTile('Z', 3),
    });

    // 4. Low-threat table (no elevated/critical opponents) & tenpai preserved: declare safe added kong!
    const safeAddedState: GameState = {
      ...riskyRobState,
      melds: { 0: [peng5p], 1: [], 2: [], 3: [] },
      discards: { 0: [], 1: [sTile('man', 9, 0)], 2: [], 3: [] },
      wall: new Array(48).fill(sTile('sou', 1, 3)),
    };
    expect(strongBot.pickTurnAction?.({ state: safeAddedState, seat: 0 })).toEqual({
      t: 'declareGangPromoted',
      seat: 0,
      tile: sTile('pin', 5, 3),
    });

    // 4. Safe value-adding concealed kong (dragon Z quad preserving clean ryanmen tenpai): declare!
    const safeConcealedState: GameState = {
      ...emptyState(soloRulesFrom({ ...DEFAULT_RULES, faanMin: 1 })),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: {
        0: [
          hTile('Z', 0),
          hTile('Z', 1),
          hTile('Z', 2),
          hTile('Z', 3),
          sTile('man', 1, 0),
          sTile('man', 2, 0),
          sTile('man', 3, 0),
          sTile('pin', 4, 0),
          sTile('pin', 5, 0),
          sTile('pin', 6, 0),
          sTile('sou', 4, 0),
          sTile('sou', 5, 0),
          sTile('pin', 8, 0),
          sTile('pin', 8, 1),
        ],
        1: [],
        2: [],
        3: [],
      },
      wall: new Array(36).fill(sTile('sou', 1, 3)),
      deadWall: [hTile('N', 3), hTile('W', 3)],
    };
    expect(strongBot.pickTurnAction?.({ state: safeConcealedState, seat: 0 })).toEqual({
      t: 'declareGangConcealed',
      seat: 0,
      tile: hTile('Z', 0),
    });
  });

  it('declines its own kong when that takes away the only win worth the minimum', () => {
    // All chows, closed and self-drawn, one of the last two 3s makes three faan. With the 1s set
    // aside, the hand waits for a 2s and two faan.
    const kong = (faanMin: 1 | 3) => {
      const rest = {
        deadWall: new Array(14).fill(sTile('pin', 9)),
        discards: { 0: [], 1: [sTile('sou', 3, 0)], 2: [sTile('sou', 3, 1)], 3: [] },
      };
      const state = turnState({ faanMin }, '345678m567p11112s', rest);
      return strongBot.pickTurnAction?.({ state, seat: 0 });
    };
    expect(kong(3)).toBeNull();
    expect(kong(1)).toMatchObject({ t: 'declareGangConcealed' });
  });

  it('keeps a ready hand for the last discards, and plays safe once those are gone too', () => {
    // Without the 9p the hand is ready for seven tiles. Seat 1 has thrown a 6s, so that is safer.
    const throws = (wall: number) => {
      const rest = {
        wall: new Array(wall).fill(sTile('man', 1)),
        discards: { 0: [], 1: [sTile('sou', 6, 3)], 2: [], 3: [] },
      };
      return strongBot.pickDiscard({
        state: turnState({ faanMin: 3 }, '9p2234556677789s', rest),
        seat: 0,
      });
    };
    expect(throws(2)).toMatchObject({ suit: 'pin', rank: 9 });
    expect(throws(0)).toMatchObject({ suit: 'sou', rank: 6 });
  });

  it('takes a chow only the way that keeps the hand on course for the minimum', () => {
    // 3p goes into 1-2-3 for 一條龍; as 2-3-4 it leaves a hand worth two faan at best.
    const rules = { faanMin: 3 as const, extendedYaku: true };
    const state = claimState(rules, '3m12446789p4466s', '3p', 3);
    const claim = strongBot.pickClaim({ state, seat: 0 });
    expect(claim.kind).toBe('chi');
    expect(claim.kind === 'chi' && claim.with.map((t) => t.kind === 'suit' && t.rank)).toEqual([
      1, 2,
    ]);
  });

  it('declines a kong that would open a ready hand below the minimum', () => {
    // Closed, 中 and 東 make three faan on any 6m or 9m; opened, only a self-draw would do.
    const ready = '78m555p99sEEEZZZ';
    const seat = { dealer: 3 as const, prevailingWind: 'E' as const };
    const state = claimState({ faanMin: 3 }, ready, '5p', 1, seat);
    expect(strongBot.pickClaim({ state, seat: 0 })).toEqual({ kind: 'pass' });

    const open = [{ kind: 'peng' as const, tiles: tiles('ZZZ'), from: 2 as const }];
    const alreadyOpen = claimState({ faanMin: 1 }, '78m555p99sEEE', '5p', 1, {
      ...seat,
      melds: { 0: open, 1: [], 2: [], 3: [] },
    });
    expect(strongBot.pickClaim({ state: alreadyOpen, seat: 0 })).toEqual({ kind: 'gang' });
  });

  it('skips concealed and promoted kongs after a chi/peng claim (drewThisTurn=false) and discards cleanly', () => {
    // Concealed quad in hand right after claiming chi/peng (`hasDrawn: true, drewThisTurn: false`):
    const postClaimConcealed = turnState({ faanMin: 1 }, '123m456p45s88pZZZZ', {
      drewThisTurn: false,
      deadWall: [hTile('N', 3), hTile('W', 3)],
    });
    expect(strongBot.pickTurnAction?.({ state: postClaimConcealed, seat: 0 })).toBeNull();
    // Same state after a real draw (`drewThisTurn: true`) DOES propose the concealed kong.
    expect(
      strongBot.pickTurnAction?.({
        state: { ...postClaimConcealed, drewThisTurn: true },
        seat: 0,
      }),
    ).toMatchObject({ t: 'declareGangConcealed', seat: 0, tile: { kind: 'honor', honor: 'Z' } });

    // Promotable peng right after claiming chi/peng (`hasDrawn: true, drewThisTurn: false`):
    const peng5p = {
      kind: 'peng' as const,
      tiles: [sTile('pin', 5, 0), sTile('pin', 5, 1), sTile('pin', 5, 2)],
      from: 1 as const,
    };
    const postClaimPromoted: GameState = {
      ...emptyState(soloRulesFrom({ ...DEFAULT_RULES, faanMin: 1 })),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: false,
      hands: {
        0: [
          sTile('pin', 5, 3),
          sTile('man', 1, 0),
          sTile('man', 2, 0),
          sTile('man', 3, 0),
          sTile('sou', 4, 0),
          sTile('sou', 5, 0),
          sTile('sou', 6, 0),
          sTile('sou', 8, 0),
          sTile('sou', 8, 1),
          hTile('E', 0),
          hTile('E', 1),
        ],
        1: [],
        2: [],
        3: [],
      },
      melds: { 0: [peng5p], 1: [], 2: [], 3: [] },
      discards: { 0: [], 1: [sTile('man', 9, 0)], 2: [], 3: [] },
      wall: new Array(48).fill(sTile('sou', 1, 3)),
      deadWall: [hTile('N', 3), hTile('W', 3)],
    };
    expect(strongBot.pickTurnAction?.({ state: postClaimPromoted, seat: 0 })).toBeNull();
    // Same state after a real draw (`drewThisTurn: true`) DOES propose the promoted kong.
    expect(
      strongBot.pickTurnAction?.({
        state: { ...postClaimPromoted, drewThisTurn: true },
        seat: 0,
      }),
    ).toEqual({ t: 'declareGangPromoted', seat: 0, tile: sTile('pin', 5, 3) });

    // `runBotTurns` must also skip `pickTurnAction` on a post-claim turn and proceed to discard
    // without throwing IllegalActionError (even if a bot would otherwise return a kong action).
    let liveState = postClaimConcealed;
    const dispatched: Action[] = [];
    runBotTurns(
      () => liveState,
      { 0: strongBot, 1: null, 2: null, 3: null },
      (action) => {
        dispatched.push(action);
        ({ state: liveState } = reduce(liveState, action));
      },
    );
    expect(dispatched.map((a) => a.t)).toEqual(['discard']);
  });

  it('avoids feeding an opponent flush suit even at faanMin: 0 when off-suit discards are available', () => {
    // At faanMin: 0, seat 1 exposes 2 man melds and discards only pin/sou tiles.
    // Seat 0 holds a hopeless 3-shanten hand late in the wall with symmetric live middle tiles
    // (5m vs 5p — neither genbutsu, neither connected to pairs). strongBot must detect the man
    // flush tell and shed off-suit rather than live man!
    const hand14: Tile[] = [
      sTile('man', 5),
      sTile('pin', 5),
      sTile('sou', 1),
      sTile('sou', 4),
      sTile('sou', 7),
      sTile('pin', 1),
      sTile('pin', 9),
      sTile('man', 1),
      sTile('man', 9),
      hTile('E'),
      hTile('S'),
      hTile('W'),
      hTile('N'),
      hTile('F'),
    ];
    const state: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMin: 0 }),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: hand14, 1: [], 2: [], 3: [] },
      melds: {
        0: [],
        1: [
          { kind: 'chi', tiles: [sTile('man', 1, 1), sTile('man', 2), sTile('man', 3)], from: 0 },
          { kind: 'chi', tiles: [sTile('man', 7), sTile('man', 8), sTile('man', 9, 1)], from: 0 },
        ],
        2: [],
        3: [],
      },
      discards: {
        0: [],
        1: [sTile('pin', 2), sTile('sou', 2), sTile('pin', 8), sTile('sou', 8)],
        2: [],
        3: [],
      },
      wall: new Array(10).fill(sTile('sou', 3)),
    };
    const pick = strongBot.pickDiscard({ state, seat: 0 });
    expect(pick.kind === 'suit' && pick.suit === 'man').toBe(false);
  });

  it('does not treat an opponent with 1 exposed meld + 1 concealed gang or 3+ in-suit discards as a flush threat', () => {
    // 1. Seat 1 has 1 exposed pin meld + 1 concealed gang (redacted to tiles: [] in PublicPlayerView):
    //    promoting our own 5p peng should NOT be blocked as a flush threat when danger < 2.
    const peng5p = {
      kind: 'peng' as const,
      tiles: [sTile('pin', 5, 0), sTile('pin', 5, 1), sTile('pin', 5, 2)],
      from: 2 as const,
    };
    const promotableHand = [
      sTile('pin', 5, 3),
      sTile('man', 1, 0),
      sTile('man', 2, 0),
      sTile('man', 3, 0),
      sTile('man', 4, 0),
      sTile('man', 5, 0),
      sTile('man', 6, 0),
      sTile('sou', 4, 0),
      sTile('sou', 5, 0),
      sTile('sou', 8, 0),
      sTile('sou', 8, 1),
    ];
    // Seat 1 also discarded 2p + 8p (double-suji safe on 5p) so robAssessment.danger < 2;
    // the ONLY way 5p would be blocked is if seat 1 were falsely flagged with suspectedFlushSuit === 'pin'.
    const concealedGangState: GameState = {
      ...emptyState(soloRulesFrom({ ...DEFAULT_RULES, faanMin: 3 })),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: promotableHand, 1: [], 2: [], 3: [] },
      melds: {
        0: [peng5p],
        1: [
          { kind: 'chi', tiles: [sTile('pin', 1), sTile('pin', 2, 1), sTile('pin', 3)], from: 0 },
          {
            kind: 'gang-concealed',
            tiles: [sTile('pin', 9, 0), sTile('pin', 9, 1), sTile('pin', 9, 2), sTile('pin', 9, 3)],
          },
        ],
        2: [],
        3: [],
      },
      discards: {
        0: [],
        1: [sTile('pin', 2, 0), sTile('pin', 8, 0), sTile('sou', 1), sTile('man', 9)],
        2: [],
        3: [],
      },
      wall: new Array(32).fill(sTile('sou', 1, 3)),
      deadWall: [hTile('N', 3), hTile('W', 3)],
    };
    expect(strongBot.pickTurnAction?.({ state: concealedGangState, seat: 0 })).toEqual({
      t: 'declareGangPromoted',
      seat: 0,
      tile: sTile('pin', 5, 3),
    });

    // 2. Seat 1 has 2 exposed pin melds but discarded 3 pin tiles (2p, 4p, 8p -> > 2 in-suit discards):
    //    not a pin flush threat either, so safe double-suji 5p promotion is allowed!
    const discardedSuitState: GameState = {
      ...concealedGangState,
      melds: {
        0: [peng5p],
        1: [
          { kind: 'chi', tiles: [sTile('pin', 1), sTile('pin', 2, 1), sTile('pin', 3)], from: 0 },
          { kind: 'chi', tiles: [sTile('pin', 7), sTile('pin', 8, 1), sTile('pin', 9)], from: 0 },
        ],
        2: [],
        3: [],
      },
      discards: {
        0: [],
        1: [sTile('pin', 2, 0), sTile('pin', 4, 0), sTile('pin', 8, 0), sTile('man', 9)],
        2: [],
        3: [],
      },
    };
    expect(strongBot.pickTurnAction?.({ state: discardedSuitState, seat: 0 })).toEqual({
      t: 'declareGangPromoted',
      seat: 0,
      tile: sTile('pin', 5, 3),
    });
  });

  it('declines concealed and promoted kongs that collapse a live weak tenpai into a dead wait', () => {
    // 1. Concealed kong: 34m 5555m 678m 123p 88p.
    //    Discarding 3m leaves tenpai on 6m/9m with 1 copy of 6m + 1 copy of 9m = 2 live copies ('weak').
    //    Concealed kong 5555m leaves 34m 678m 123p 88p waiting on 2m/5m with all 2m discarded = 0 live ('dead').
    const weakHand = [
      sTile('man', 3, 0),
      sTile('man', 4, 0),
      sTile('man', 5, 0),
      sTile('man', 5, 1),
      sTile('man', 5, 2),
      sTile('man', 5, 3),
      sTile('man', 6, 0),
      sTile('man', 7, 0),
      sTile('man', 8, 0),
      sTile('pin', 1, 0),
      sTile('pin', 2, 0),
      sTile('pin', 3, 0),
      sTile('pin', 8, 0),
      sTile('pin', 8, 1),
    ];
    const discards = {
      0: [sTile('man', 2, 0), sTile('man', 2, 1), sTile('man', 6, 1), sTile('man', 3, 1)],
      1: [sTile('man', 2, 2), sTile('man', 6, 2), sTile('man', 9, 0), sTile('man', 3, 2)],
      2: [sTile('man', 2, 3), sTile('man', 9, 1), sTile('man', 9, 2), sTile('man', 3, 3)],
      3: [],
    };
    const weakConcealedState: GameState = {
      ...emptyState(soloRulesFrom(DEFAULT_RULES)),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: weakHand, 1: [], 2: [], 3: [] },
      discards,
      wall: new Array(28).fill(sTile('sou', 1, 3)),
      deadWall: [hTile('N', 3), hTile('W', 3)],
    };
    const preGrade = gradeTenpaiHand({
      concealed: removeFirstFace(weakHand, sTile('man', 3, 0)),
      melds: [],
      rules: weakConcealedState.rules,
      visible: [...discards[0], ...discards[1], ...discards[2], sTile('man', 3, 0)],
    });
    expect(preGrade?.grade).toBe('weak');
    expect(strongBot.pickTurnAction?.({ state: weakConcealedState, seat: 0 })).toBeNull();

    // 2. Promoted kong: open peng [555m], hand 34m 5m 678m 123p 88p.
    //    Discarding 3m keeps the same 2-live-copy 'weak' tenpai (6m/9m); promoting 5m collapses it to 'dead' (2m/5m).
    const weakPromotedState: GameState = {
      ...weakConcealedState,
      hands: {
        0: [
          sTile('man', 3, 0),
          sTile('man', 4, 0),
          sTile('man', 5, 3),
          sTile('man', 6, 0),
          sTile('man', 7, 0),
          sTile('man', 8, 0),
          sTile('pin', 1, 0),
          sTile('pin', 2, 0),
          sTile('pin', 3, 0),
          sTile('pin', 8, 0),
          sTile('pin', 8, 1),
        ],
        1: [],
        2: [],
        3: [],
      },
      melds: {
        0: [
          {
            kind: 'peng',
            tiles: [sTile('man', 5, 0), sTile('man', 5, 1), sTile('man', 5, 2)],
            from: 2,
          },
        ],
        1: [],
        2: [],
        3: [],
      },
    };
    expect(strongBot.pickTurnAction?.({ state: weakPromotedState, seat: 0 })).toBeNull();
  });

  it('retains reachable plans on opening faanMin: 5 hands when minMissing >= 7', () => {
    // Opening hand under faanMin: 5 with 5 man + 1 non-yakuhai honor + 8 pin/sou singletons
    // (every 5-faan plan starts >= 7 tiles away: half-flush man is 7+, full-flush/triplets 9+).
    const state = turnState({ faanMin: 5, allowSevenPairs: false }, '23468m2468p1357sW');
    const pub = publicViewOf(state, 0);
    const pos = outlook.positionOf(pub, 3);
    const view = outlook.prospects(plans.countFaces(pub.hand), [], pos);
    expect(view.plan).not.toBeNull();
    expect(view.missing).toBeGreaterThanOrEqual(7);
    expect(Number.isFinite(view.value)).toBe(true);
    expect(view.value).toBeGreaterThan(0);

    // Must steer toward the dominant man half-flush by shedding off-suit pin/sou rather than man.
    const discard = strongBot.pickDiscard({ state, seat: 0 });
    expect(discard.kind === 'suit' && discard.suit === 'man').toBe(false);
  });

  it('keeps live tenpai when a dead yakuhai pair sits alongside a live yakuhai pair', () => {
    const melds = [{ kind: 'chi' as const, tiles: tiles('123m'), from: 3 as const }];
    // Holding dead ZZ (other 2 Z discarded) + live FF + stray 5p -> must discard 5p to stay tenpai on F.
    const state = turnState({ faanMin: 1 }, '456p789sZZFF5p', {
      melds: { 0: melds, 1: [], 2: [], 3: [] },
      discards: { 0: [], 1: tiles('Z'), 2: tiles('Z'), 3: [] },
    });
    const pick = strongBot.pickDiscard({ state, seat: 0 });
    expect(sameFace(pick, sTile('pin', 5))).toBe(true);
  });

  it('claims a value-adding double-wind peng E instead of being blocked by an equal-distance tsumo-only plan', () => {
    // East dealer in East round (E = 2 faan), faanMin: 3, melds [ZZZ] [FFF] (2 faan).
    // Concealed 45m 888s EE is 1 tile from a 2-faan tsumo-only open hand, whereas peng E
    // upgrades it at the same distance (missing = 1) to a 4-faan ron-legal hand!
    const melds = [
      { kind: 'peng' as const, tiles: tiles('ZZZ'), from: 1 as const },
      { kind: 'peng' as const, tiles: tiles('FFF'), from: 2 as const },
    ];
    const state = claimState({ faanMin: 3 }, '45m888sEE', 'E', 1, {
      dealer: 0,
      prevailingWind: 'E',
      melds: { 0: melds, 1: [], 2: [], 3: [] },
    });
    expect(strongBot.pickClaim({ state, seat: 0 })).toEqual({ kind: 'peng' });
  });

  it('steers reachable flush-triplets hands with fewer than 5 distinct held faces by shedding off-suit tiles', () => {
    // 4 triplets in man + 2 off-suit tiles under faanMin: 5 (flush-triplets = 6 faan, needs a 5th face for pair).
    const state = turnState({ faanMin: 5 }, '111222333444m5p8s');
    const pick = strongBot.pickDiscard({ state, seat: 0 });
    expect(sameFace(pick, sTile('pin', 5)) || sameFace(pick, sTile('sou', 8))).toBe(true);
  });
});
