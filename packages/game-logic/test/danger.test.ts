import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULES,
  type GameState,
  SEATS,
  type Tile,
  assessTileDanger,
  computeDiscardDangerMap,
  emptyState,
  estimateOpponentThreat,
  faceKey,
  generateCategoryDrill,
  reduce,
  sujiSafetyMultiplier,
  summarizeFrameDanger,
} from '../src/index.js';

const s = (
  suit: 'man' | 'pin' | 'sou',
  rank: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9,
  copy: 0 | 1 | 2 | 3 = 0,
): Tile => ({ kind: 'suit', suit, rank, copy });

const h = (honor: 'E' | 'S' | 'W' | 'N' | 'Z' | 'F' | 'B', copy: 0 | 1 | 2 | 3 = 0): Tile => ({
  kind: 'honor',
  honor,
  copy,
});

function baseState(overrides?: Partial<GameState>): GameState {
  return {
    ...emptyState(DEFAULT_RULES),
    phase: 'turn',
    turn: 0,
    hasDrawn: true,
    drewThisTurn: true,
    wall: new Array(36).fill(s('pin', 1, 3)),
    deadWall: new Array(14).fill(s('sou', 9, 3)),
    ...overrides,
  };
}

/** How many times `run` looks up a seat's discard pile. One scan of the table takes about ten. */
function countDiscardPileReads(state: GameState, run: (state: GameState) => unknown): number {
  let reads = 0;
  const discards = new Proxy(state.discards, {
    get(piles, seat) {
      reads++;
      return Reflect.get(piles, seat);
    },
  });
  run({ ...state, discards });
  return reads;
}

describe('computeDiscardDangerMap & assessTileDanger', () => {
  it('marks exact all-opponent genbutsu and 4-copy exhausted faces as safe (tier 0, score 0)', () => {
    const st = baseState({
      discards: {
        0: [s('pin', 5, 0)],
        1: [s('sou', 9, 0), s('pin', 5, 1)],
        2: [s('sou', 9, 1), s('pin', 5, 2)],
        3: [s('sou', 9, 2), s('pin', 5, 3)],
      },
      wall: new Array(10).fill(s('pin', 1, 3)),
    });

    const map = computeDiscardDangerMap(st, 0);
    expect(map.viewerSeat).toBe(0);
    expect(map.wallRemaining).toBe(10);
    expect(map.byFace).toHaveLength(34);
    expect(map.threats).toHaveLength(3);

    // 9s was discarded by all 3 opponents -> exact genbutsu (safe, score 0).
    const genbutsu9s = map.byFace[faceKey(s('sou', 9))]!;
    expect(genbutsu9s.danger).toBe(0);
    expect(genbutsu9s.level).toBe('safe');
    expect(genbutsu9s.score).toBe(0);
    expect(genbutsu9s.rawDanger).toBe(0);
    expect(genbutsu9s.reasons).toContain('genbutsu');
    expect(genbutsu9s.threatSeats).toEqual([]);

    // All 4 copies of 5p are visible across table discards -> safe (0).
    const exhausted5p = assessTileDanger(st, 0, s('pin', 5));
    expect(exhausted5p.danger).toBe(0);
    expect(exhausted5p.level).toBe('safe');
    expect(exhausted5p.score).toBe(0);
    expect(exhausted5p.reasons).toContain('all-copies-visible');
    expect(exhausted5p.threatSeats).toEqual([]);

    // 3 visible copies of an honor (impossible to form sequence/pair/triplet) -> safe (0).
    const stHonor3 = baseState({
      discards: {
        0: [h('Z', 0), h('Z', 1)],
        1: [h('Z', 2)],
        2: [],
        3: [],
      },
    });
    const deadHonor = assessTileDanger(stHonor3, 0, h('Z', 3));
    expect(deadHonor.danger).toBe(0);
    expect(deadHonor.level).toBe('safe');
    expect(deadHonor.score).toBe(0);
    expect(deadHonor.reasons).toContain('all-copies-visible');
  });

  it('scores suji-protected tiles strictly lower than unprotected live middle tiles', () => {
    const st = baseState({
      melds: {
        0: [],
        1: [
          { kind: 'peng', tiles: [h('E', 0), h('E', 1), h('E', 2)], from: 0 },
          { kind: 'peng', tiles: [h('Z', 0), h('Z', 1), h('Z', 2)], from: 2 },
        ],
        2: [],
        3: [],
      },
      discards: {
        0: [],
        1: [s('man', 1), s('man', 7)], // protects 4m via double-suji!
        2: [s('man', 4, 1)],
        3: [s('man', 4, 2)],
      },
      wall: new Array(14).fill(s('sou', 1, 3)),
    });

    const suji4m = assessTileDanger(st, 0, s('man', 4));
    const live5m = assessTileDanger(st, 0, s('man', 5));
    expect(suji4m.reasons).toContain('suji-safe');
    expect(suji4m.danger).toBeLessThanOrEqual(1);
    expect(suji4m.level === 'safe' || suji4m.level === 'low').toBe(true);
    expect(suji4m.score).toBeLessThan(live5m.score);
    expect(live5m.reasons).toContain('multi-meld-threat');
    expect(live5m.reasons).toContain('late-middle-tile');
    expect(live5m.threatSeats).toContain(1);

    // Direct sujiSafetyMultiplier sanity checks.
    const g = new Set([faceKey(s('man', 1)), faceKey(s('man', 7))]);
    expect(sujiSafetyMultiplier(s('man', 4), g)).toBe(0.35);
    expect(sujiSafetyMultiplier(s('man', 5), g)).toBe(1.0);
    expect(sujiSafetyMultiplier(h('Z'), g)).toBe(1.0);
  });

  it('flags exposed-flush live middle tiles as high danger (tier 3) with threatSeats pointing to the flush opponent', () => {
    const st = baseState({
      melds: {
        0: [],
        1: [
          { kind: 'chi', tiles: [s('man', 1), s('man', 2), s('man', 3)], from: 0 },
          { kind: 'chi', tiles: [s('man', 7), s('man', 8), s('man', 9)], from: 0 },
          { kind: 'peng', tiles: [s('man', 9, 1), s('man', 9, 2), s('man', 9, 3)], from: 2 },
        ],
        2: [],
        3: [],
      },
      discards: {
        0: [],
        1: [s('sou', 9, 0), s('pin', 2, 0)],
        2: [],
        3: [],
      },
      wall: new Array(10).fill(s('pin', 1, 3)),
    });

    const map = computeDiscardDangerMap(st, 0);
    const threat1 = map.threats.find((t) => t.seat === 1);
    expect(threat1?.flushSuit).toBe('man');

    const live5m = map.byFace[faceKey(s('man', 5))]!;
    expect(live5m.danger).toBe(3);
    expect(live5m.level).toBe('high');
    expect(live5m.score).toBeGreaterThanOrEqual(80);
    expect(live5m.reasons).toContain('exposed-flush-threat');
    expect(live5m.reasons).toContain('multi-meld-threat');
    expect(live5m.reasons).toContain('late-middle-tile');
    expect(live5m.threatSeats).toContain(1);

    // Genbutsu 9s against seat 1 has dramatically lower danger than 5m and carries 'genbutsu'.
    const safe9s = map.byFace[faceKey(s('sou', 9))]!;
    expect(safe9s.score).toBeLessThan(live5m.score / 4);
    expect(safe9s.reasons).toContain('genbutsu');
    expect(safe9s.threatSeats).not.toContain(1);

    // Live honor with 0 copies visible tags 'live-honor'.
    const liveF = map.byFace[faceKey(h('F'))]!;
    expect(liveF.reasons).toContain('live-honor');
  });

  it('respects opponent concealed-gang fog-of-war while counting own concealed gangs', () => {
    const st = baseState({
      melds: {
        0: [
          {
            kind: 'gang-concealed',
            tiles: [s('pin', 3, 0), s('pin', 3, 1), s('pin', 3, 2), s('pin', 3, 3)],
          },
        ],
        1: [
          {
            kind: 'gang-concealed',
            tiles: [s('man', 5, 0), s('man', 5, 1), s('man', 5, 2), s('man', 5, 3)],
          },
          {
            kind: 'gang-concealed',
            tiles: [s('man', 8, 0), s('man', 8, 1), s('man', 8, 2), s('man', 8, 3)],
          },
        ],
        2: [],
        3: [],
      },
      wall: new Array(16).fill(s('sou', 1, 3)),
    });

    const map = computeDiscardDangerMap(st, 0);
    // Own concealed gang of 3p -> all 4 copies visible to seat 0 -> safe!
    const own3p = map.byFace[faceKey(s('pin', 3))]!;
    expect(own3p.danger).toBe(0);
    expect(own3p.reasons).toContain('all-copies-visible');

    // Opponent seat 1's concealed gangs MUST NOT reveal flushSuit 'man' or mark 5m as all-copies-visible!
    const opp1 = map.threats.find((t) => t.seat === 1);
    expect(opp1?.flushSuit).toBeNull();
    const hidden5m = map.byFace[faceKey(s('man', 5))]!;
    expect(hidden5m.reasons).not.toContain('all-copies-visible');
    expect(hidden5m.reasons).not.toContain('exposed-flush-threat');
    expect(hidden5m.danger).toBeGreaterThanOrEqual(2);
  });

  it('recognizes recent-pass tiles and handles copy-less synthetic tiles cleanly', () => {
    const st = baseState({
      melds: {
        0: [],
        1: [
          { kind: 'peng', tiles: [h('Z', 0), h('Z', 1), h('Z', 2)], from: 3 },
          { kind: 'chi', tiles: [s('man', 1), s('man', 2), s('man', 3)], from: 0 },
        ],
        2: [],
        3: [],
      },
      discards: {
        0: [],
        1: [h('W')],
        2: [s('pin', 5, 0)],
        3: [],
      },
      discardOrder: [
        { from: 1, tile: h('W') },
        { from: 2, tile: s('pin', 5, 0) },
      ],
      wall: new Array(12).fill(s('sou', 1, 3)),
    });

    const copyless5p = { kind: 'suit', suit: 'pin', rank: 5 } as unknown as Tile;
    const copyless6p = { kind: 'suit', suit: 'pin', rank: 6 } as unknown as Tile;
    const passed5p = assessTileDanger(st, 0, copyless5p);
    const live6p = assessTileDanger(st, 0, copyless6p);
    expect(passed5p.face).toBe(faceKey(s('pin', 5)));
    expect(passed5p.reasons).toContain('recent-pass');
    expect(passed5p.score).toBeLessThan(live6p.score);
  });

  it('scans the table once for the whole 34-face danger map, not once per face', () => {
    const st = baseState({
      melds: {
        0: [],
        1: [
          { kind: 'chi', tiles: [s('man', 1), s('man', 2), s('man', 3)], from: 0 },
          { kind: 'chi', tiles: [s('man', 7), s('man', 8), s('man', 9)], from: 0 },
        ],
        2: [{ kind: 'peng', tiles: [h('E', 0), h('E', 1), h('E', 2)], from: 1 }],
        3: [],
      },
      discards: {
        0: [s('sou', 1), s('sou', 9), h('N')],
        1: [s('pin', 1), s('pin', 7), s('sou', 2)],
        2: [s('man', 4), s('pin', 8), h('W')],
        3: [s('sou', 5), s('pin', 3), h('B')],
      },
      discardOrder: [
        { from: 0, tile: s('sou', 1) },
        { from: 1, tile: s('pin', 1) },
        { from: 2, tile: s('man', 4) },
        { from: 3, tile: s('sou', 5) },
        { from: 1, tile: s('pin', 7) },
        { from: 2, tile: h('W') },
      ],
      wall: new Array(12).fill(s('pin', 9, 3)),
    });

    expect(computeDiscardDangerMap(st, 0).byFace).toHaveLength(34);
    const pileReads = countDiscardPileReads(st, (state) => computeDiscardDangerMap(state, 0));
    expect(pileReads).toBeLessThan(34);
  });

  it('summarizeFrameDanger returns lastDiscardDanger, highestRiskFaces, safestFaces, and activeThreats cleanly', () => {
    // 1. Fresh hand with zero discards -> lastDiscardDanger is null, no active threats.
    const fresh = baseState({ wall: new Array(60).fill(s('pin', 1, 3)) });
    const freshSummary = summarizeFrameDanger(fresh, 0);
    expect(freshSummary.lastDiscardDanger).toBeNull();
    expect(freshSummary.activeThreats).toEqual([]);
    expect(freshSummary.safestFaces).toHaveLength(5);
    expect(freshSummary.highestRiskFaces).toHaveLength(5);

    // 2. Late hand with exposed man-flush threat on seat 1 and recent 5m discard on table.
    const threatened = baseState({
      melds: {
        0: [],
        1: [
          { kind: 'chi', tiles: [s('man', 1), s('man', 2), s('man', 3)], from: 0 },
          { kind: 'chi', tiles: [s('man', 7), s('man', 8), s('man', 9)], from: 0 },
          { kind: 'peng', tiles: [s('man', 9, 1), s('man', 9, 2), s('man', 9, 3)], from: 2 },
        ],
        2: [],
        3: [],
      },
      discards: {
        0: [],
        1: [s('sou', 9, 0)],
        2: [s('sou', 9, 1), s('man', 5, 0)],
        3: [s('sou', 9, 2)],
      },
      discardOrder: [
        { from: 1, tile: s('sou', 9, 0) },
        { from: 2, tile: s('sou', 9, 1) },
        { from: 3, tile: s('sou', 9, 2) },
        { from: 2, tile: s('man', 5, 0) },
      ],
      lastDiscard: { from: 2, tile: s('man', 5, 0) },
      wall: new Array(10).fill(s('pin', 1, 3)),
    });

    const summary = summarizeFrameDanger(threatened, 0);
    expect(summary.viewerSeat).toBe(0);
    expect(summary.wallRemaining).toBe(10);
    expect(summary.lastDiscardDanger).not.toBeNull();
    expect(summary.lastDiscardDanger?.face).toBe(faceKey(s('man', 5)));
    expect(summary.activeThreats.map((t) => t.seat)).toContain(1);
    expect(summary.highestRiskFaces.length).toBe(5);
    expect(summary.highestRiskFaces[0]!.danger).toBe(3);
    expect(summary.highestRiskFaces[0]!.reasons).toContain('exposed-flush-threat');
    // 9s is exact all-opponent genbutsu -> must rank #1 safest with score 0!
    expect(summary.safestFaces[0]!.face).toBe(faceKey(s('sou', 9)));
    expect(summary.safestFaces[0]!.score).toBe(0);
    expect(summary.safestFaces[0]!.reasons).toContain('genbutsu');

    // One scan of the table covers every face.
    const pileReads = countDiscardPileReads(threatened, (st) => summarizeFrameDanger(st, 0));
    expect(pileReads).toBeLessThan(34);

    // summarizeFrameDanger attaches ordered opponentThreats for all 3 opponents.
    expect(summary.opponentThreats).toHaveLength(3);
    expect(summary.opponentThreats![0]?.seat).toBe(1);
    expect(summary.opponentThreats![0]?.pressureLevel).toBe('critical');
    expect(summary.opponentThreats![0]?.suspectedFlushSuit).toBe('man');
  });

  it('rates the latest discard on the table its thrower faced, whoever is viewing', () => {
    const before = baseState({
      hands: { 0: [h('B'), s('man', 1), s('man', 9)], 1: [], 2: [], 3: [] },
      discards: { 0: [], 1: [h('N')], 2: [], 3: [] },
      discardOrder: [{ from: 1, tile: h('N') }],
    });
    const faced = assessTileDanger(before, 0, h('B'));
    expect(faced.level).toBe('low');
    expect(faced.reasons).toEqual(['live-honor']);

    const { state: after } = reduce(before, { t: 'discard', seat: 0, tile: h('B') }, 0);
    for (const viewer of SEATS) {
      expect(summarizeFrameDanger(after, viewer).lastDiscardDanger).toEqual(faced);
    }
  });

  it("leaves the tiles of another player's concealed gang out of the rating of their discard", () => {
    const gang = (tiles: Tile[]): Partial<GameState> => ({
      melds: { 0: [{ kind: 'gang-concealed', tiles }], 1: [], 2: [], 3: [] },
      discards: { 0: [s('pin', 3, 3)], 1: [], 2: [], 3: [] },
      discardOrder: [{ from: 0, tile: s('pin', 3, 3) }],
    });
    // An online recording fills a hidden gang with placeholders, here three of the discarded face.
    const placeholders = [s('pin', 3, 0), s('pin', 3, 1), s('pin', 3, 2), s('pin', 4, 0)];
    const real = [s('sou', 5, 0), s('sou', 5, 1), s('sou', 5, 2), s('sou', 5, 3)];
    expect(summarizeFrameDanger(baseState(gang(placeholders)), 1).lastDiscardDanger).toEqual(
      summarizeFrameDanger(baseState(gang(real)), 1).lastDiscardDanger,
    );
  });

  it('never calls a genbutsu certain, because a player may win on a tile they discarded', () => {
    const waiting = [
      ...([1, 2, 3] as const).map((rank) => s('man', rank)),
      ...([4, 5, 6] as const).map((rank) => s('pin', rank)),
      ...([7, 8, 9, 4, 5] as const).map((rank) => s('sou', rank)),
      s('pin', 8, 0),
      s('pin', 8, 1),
    ];
    const threeSou = { from: 1, tile: s('sou', 3, 0) } as const;
    const before = baseState({
      hands: { 0: [s('sou', 3, 1), h('E')], 1: waiting, 2: [], 3: [] },
      discards: { 0: [], 1: [threeSou.tile], 2: [], 3: [] },
      discardOrder: [threeSou],
    });
    const discarded = reduce(before, { t: 'discard', seat: 0, tile: s('sou', 3, 1) }, 0).state;
    const { state } = reduce(discarded, { t: 'declareClaim', seat: 1, claim: { kind: 'hu' } }, 0);
    expect(state.lastResult).toMatchObject({ kind: 'win', winner: 1, from: 0 });

    for (let seed = 0; seed < 20; seed++) {
      const drill = generateCategoryDrill('defense-folding', `genbutsu-${seed}`);
      expect(`${drill.prompt} ${drill.explanation}`).not.toMatch(/100%|\bsafe\b/);
    }
  });

  it('rates the last copy of a suited tile by the runs it can still complete', () => {
    const waiting = [
      ...([1, 2, 3] as const).map((rank) => s('man', rank)),
      ...([4, 5, 6] as const).map((rank) => s('pin', rank)),
      ...([7, 8, 9, 6, 7] as const).map((rank) => s('sou', rank)),
      s('pin', 8, 0),
      s('pin', 8, 1),
    ];
    const thrown = ([0, 1, 2] as const).map((copy) => s('sou', 5, copy));
    const before = baseState({
      hands: { 0: [s('sou', 5, 3), h('E')], 1: waiting, 2: [], 3: [] },
      discards: { 0: [], 1: [], 2: thrown, 3: [] },
      wall: new Array(12).fill(s('pin', 1, 3)),
    });
    const discarded = reduce(before, { t: 'discard', seat: 0, tile: s('sou', 5, 3) }, 0).state;
    const { state } = reduce(discarded, { t: 'declareClaim', seat: 1, claim: { kind: 'hu' } }, 0);
    expect(state.lastResult).toMatchObject({ kind: 'win', winner: 1, from: 0 });

    const last = assessTileDanger(before, 0, s('sou', 5, 3));
    expect(last.reasons).not.toContain('all-copies-visible');
    const oneFewer = { ...before, discards: { ...before.discards, 2: thrown.slice(1) } };
    expect(last).toEqual(assessTileDanger(oneFewer, 0, s('sou', 5, 3)));
    expect(last.score).toBeGreaterThan(0);
    expect(summarizeFrameDanger(before, 0).safestFaces.map((f) => f.face)).not.toContain(last.face);
  });

  it('estimateOpponentThreat scales cleanly from early/low to mid/elevated to late flush/critical while respecting fog-of-war', () => {
    // 1. Waiting lobby -> 0% low.
    const waiting = estimateOpponentThreat(emptyState(DEFAULT_RULES), 0, 1);
    expect(waiting.pressureLevel).toBe('low');
    expect(waiting.estimatedTenpaiPct).toBe(0);
    expect(waiting.signals).toEqual([]);

    // 2. Early wall, 0 melds, normal honor discards -> low pressure.
    const early = baseState({
      wall: new Array(60).fill(s('pin', 1, 3)),
      discards: { 0: [], 1: [h('N'), h('W')], 2: [], 3: [] },
    });
    const earlyEst = estimateOpponentThreat(early, 0, 1);
    expect(earlyEst.pressureLevel).toBe('low');
    expect(earlyEst.exposedMelds).toBe(0);
    expect(earlyEst.suspectedFlushSuit).toBeNull();
    expect(earlyEst.estimatedTenpaiPct).toBeLessThan(25);

    // 3. Mid wall, 2 mixed-suit peng melds (all-triplets tell, no flush) + early middle discards -> elevated pressure.
    const mid = baseState({
      wall: new Array(34).fill(s('pin', 1, 3)),
      melds: {
        0: [],
        1: [
          { kind: 'peng', tiles: [s('pin', 2, 0), s('pin', 2, 1), s('pin', 2, 2)], from: 0 },
          { kind: 'peng', tiles: [s('man', 9, 0), s('man', 9, 1), s('man', 9, 2)], from: 2 },
        ],
        2: [],
        3: [],
      },
      discards: {
        0: [],
        1: [s('pin', 4), s('pin', 5), s('sou', 5), s('sou', 6)],
        2: [],
        3: [],
      },
    });
    const midEst = estimateOpponentThreat(mid, 0, 1);
    expect(midEst.pressureLevel).toBe('elevated');
    expect(midEst.signals).toContain('multiple-melds');
    expect(midEst.signals).toContain('all-triplets-tell');
    expect(midEst.signals).toContain('early-middle-discards');
    expect(midEst.estimatedTenpaiPct).toBeGreaterThan(earlyEst.estimatedTenpaiPct);

    // 4. Late wall, 3 exposed man melds + 4 off-suit discards -> critical pressure!
    const lateFlush = baseState({
      wall: new Array(10).fill(s('pin', 1, 3)),
      melds: {
        0: [],
        1: [
          { kind: 'chi', tiles: [s('man', 1), s('man', 2), s('man', 3)], from: 0 },
          { kind: 'chi', tiles: [s('man', 7), s('man', 8), s('man', 9)], from: 0 },
          { kind: 'peng', tiles: [s('man', 9, 1), s('man', 9, 2), s('man', 9, 3)], from: 2 },
        ],
        2: [],
        3: [],
      },
      discards: {
        0: [],
        1: [s('pin', 1), s('pin', 8), s('sou', 2), s('sou', 9)],
        2: [],
        3: [],
      },
    });
    const lateEst = estimateOpponentThreat(lateFlush, 0, 1);
    expect(lateEst.pressureLevel).toBe('critical');
    expect(lateEst.suspectedFlushSuit).toBe('man');
    expect(lateEst.estimatedTenpaiPct).toBeGreaterThanOrEqual(80);
    expect(lateEst.signals).toContain('three-plus-melds');
    expect(lateEst.signals).toContain('exposed-flush-tell');
    expect(lateEst.signals).toContain('heavy-offsuit-discards');
    expect(lateEst.signals).toContain('late-wall-pressure');

    // 5. Fog-of-war: 2 concealed gangs MUST NOT leak flushSuit or all-triplets tell.
    const concealedGangs = baseState({
      wall: new Array(30).fill(s('pin', 1, 3)),
      melds: {
        0: [],
        1: [
          {
            kind: 'gang-concealed',
            tiles: [s('man', 2, 0), s('man', 2, 1), s('man', 2, 2), s('man', 2, 3)],
          },
          {
            kind: 'gang-concealed',
            tiles: [s('man', 8, 0), s('man', 8, 1), s('man', 8, 2), s('man', 8, 3)],
          },
        ],
        2: [],
        3: [],
      },
    });
    const fogEst = estimateOpponentThreat(concealedGangs, 0, 1);
    expect(fogEst.exposedMelds).toBe(2);
    expect(fogEst.suspectedFlushSuit).toBeNull();
    expect(fogEst.signals).not.toContain('exposed-flush-tell');
    expect(fogEst.signals).not.toContain('all-triplets-tell');
  });
});
