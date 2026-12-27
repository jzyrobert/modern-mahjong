import { describe, expect, it } from 'vitest';
import {
  assertTileConservation,
  type CompactFrameStream,
  canScoredHu,
  chiOptions,
  DEFAULT_RULES,
  decodeFrameDeltas,
  decodeValidatedCompactFrameStream,
  emptyState,
  encodeFrameDeltas,
  faceKey,
  type GameState,
  getRulePreset,
  legalClaimsFor,
  nextRoundState,
  rankDiscards,
  reduce,
  removeFirstFace,
  SEATS,
  type Seat,
  scoredTsumoFaan,
  shanten,
  soloRulesFrom,
  specialShapeOptionsFromRules,
  startNextHand,
  type Tile,
  validateCompactFrameStream,
} from '../src/index.js';

const s = (
  suit: 'man' | 'pin' | 'sou',
  rank: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9,
  copy: 0 | 1 | 2 | 3 = 0,
): Tile => ({ kind: 'suit', suit, rank, copy });

function recordMultiHandStates(opts: {
  rules: GameState['rules'];
  baseSeed: number;
  handCount: number;
}): GameState[] {
  const states: GameState[] = [];
  let state = emptyState(opts.rules);
  states.push(state);

  let start = reduce(
    state,
    { t: 'startHand', seed: opts.baseSeed, dealer: 0 },
    1_700_000_000_000,
  ).state;
  state = start;
  states.push(state);

  for (let h = 0; h < opts.handCount; h++) {
    let steps = 0;
    while (state.phase !== 'resolved' && steps < 420) {
      steps++;
      const nowMs = 1_700_000_000_000 + h * 150_000 + steps * 100;
      if (state.phase === 'turn') {
        const seat = state.turn;
        if (!state.hasDrawn) {
          state = reduce(state, { t: 'draw', seat }, nowMs).state;
          states.push(state);
          continue;
        }
        if (state.drewThisTurn && scoredTsumoFaan(state, seat) !== null) {
          state = reduce(state, { t: 'declareWin', seat, selfDraw: true }, nowMs).state;
          states.push(state);
          continue;
        }
        if (state.deadWall.length > 0 && state.drewThisTurn) {
          // Promote existing peng when possible.
          const prom = state.melds[seat]
            .filter((m) => m.kind === 'peng' && m.tiles[0])
            .map((m) => state.hands[seat].find((t) => faceKey(t) === faceKey(m.tiles[0]!)))
            .find((t) => t !== undefined);
          if (prom) {
            state = reduce(state, { t: 'declareGangPromoted', seat, tile: prom }, nowMs).state;
            states.push(state);
            continue;
          }
          // Declare concealed gang when holding 4 of a kind.
          const counts = new Uint8Array(34);
          let gangTile: Tile | null = null;
          for (const t of state.hands[seat]) {
            const k = faceKey(t);
            counts[k]!++;
            if (counts[k] === 4) {
              gangTile = t;
              break;
            }
          }
          if (gangTile) {
            state = reduce(state, { t: 'declareGangConcealed', seat, tile: gangTile }, nowMs).state;
            states.push(state);
            continue;
          }
        }
        const special = specialShapeOptionsFromRules(state.rules);
        const ranked = rankDiscards({
          hand: state.hands[seat],
          exposedMelds: state.melds[seat].length,
          ...special,
          yakuhai: { dealer: state.dealer, prevailingWind: state.prevailingWind, seat },
        });
        state = reduce(state, { t: 'discard', seat, tile: ranked[0]!.tile }, nowMs).state;
        states.push(state);
      } else if (state.phase === 'awaitingClaims' && state.pendingClaims && state.lastDiscard) {
        let acted = false;
        for (const seat of SEATS) {
          if (state.phase !== 'awaitingClaims' || !state.pendingClaims || !state.lastDiscard) break;
          if (seat === state.lastDiscard.from) continue;
          if (state.pendingClaims.submitted[seat] !== undefined) continue;
          const tile = state.lastDiscard.tile;
          const legal = legalClaimsFor(state, seat);
          const special = specialShapeOptionsFromRules(state.rules);
          const curSh = shanten({
            hand: state.hands[seat],
            exposedMelds: state.melds[seat].length,
            ...special,
          });
          let claim:
            | { kind: 'hu' }
            | { kind: 'peng' }
            | { kind: 'chi'; with: [Tile, Tile] }
            | { kind: 'pass' } = { kind: 'pass' };
          if (canScoredHu(state, seat, tile)) {
            claim = { kind: 'hu' };
          } else if (legal.includes('peng')) {
            const after = removeFirstFace(removeFirstFace(state.hands[seat], tile), tile);
            const best = rankDiscards({
              hand: after,
              exposedMelds: state.melds[seat].length + 1,
              ...special,
              yakuhai: { dealer: state.dealer, prevailingWind: state.prevailingWind, seat },
            })[0];
            if (best && best.shanten < curSh) claim = { kind: 'peng' };
          } else if (legal.includes('chi') && seat === 1) {
            const opt = chiOptions(state.hands[seat], tile)[0];
            if (opt) {
              const after = removeFirstFace(removeFirstFace(state.hands[seat], opt[0]), opt[1]);
              const best = rankDiscards({
                hand: after,
                exposedMelds: state.melds[seat].length + 1,
                ...special,
                yakuhai: { dealer: state.dealer, prevailingWind: state.prevailingWind, seat },
              })[0];
              if (best && best.shanten < curSh) claim = { kind: 'chi', with: opt };
            }
          }
          state = reduce(state, { t: 'declareClaim', seat, claim }, nowMs).state;
          states.push(state);
          acted = true;
        }
        if (!acted && state.phase === 'awaitingClaims') {
          state = reduce(state, { t: 'resolveClaims', nowMs: nowMs + 10_000 }).state;
          states.push(state);
        }
      }
    }
    expect(state.phase).toBe('resolved');
    assertTileConservation(state);
    if (h + 1 < opts.handCount) {
      const next = nextRoundState(state);
      if (next.matchComplete) break;
      start = startNextHand(
        state,
        opts.baseSeed + h + 1,
        1_700_000_000_000 + (h + 1) * 150_000,
      ).state;
      state = start;
      states.push(state);
    }
  }
  return states;
}

describe('encodeFrameDeltas / decodeFrameDeltas — lossless replay delta codec', () => {
  it('round-trips empty and single-frame streams cleanly', () => {
    const emptyStream = encodeFrameDeltas([]);
    expect(emptyStream).toEqual({ v: 1, base: null, deltas: [] });
    expect(decodeFrameDeltas(emptyStream)).toEqual([]);

    const single = reduce(
      emptyState(DEFAULT_RULES),
      { t: 'startHand', seed: 101, dealer: 0 },
      1_700_000_000_000,
    ).state;
    const stream = encodeFrameDeltas([single]);
    expect(stream.v).toBe(1);
    expect(stream.base).not.toBeNull();
    expect(stream.deltas).toHaveLength(0);
    const decoded = decodeFrameDeltas(JSON.parse(JSON.stringify(stream)) as CompactFrameStream);
    expect(decoded).toEqual([single]);
  });

  it('decodes a tile to the same object wherever a stream names it', () => {
    const { v, base } = encodeFrameDeltas([emptyState(DEFAULT_RULES)]);
    const deltas = [{ w: [0, -1] }, { w: [-1, 0] }];
    const [, one, other] = decodeFrameDeltas({ v, base, deltas });
    expect(one!.wall).toEqual([s('man', 1), { kind: 'suit', suit: 'man', rank: 1 }]);
    expect(other!.wall[0]).toBe(one!.wall[1]);
    expect(other!.wall[1]).toBe(one!.wall[0]);
  });

  it('achieves 100% lossless deep-equality round-trip and >= 5x JSON byte reduction across a full 4-hand East match', () => {
    const preset = getRulePreset('competitive-east');
    const rules = soloRulesFrom({ ...DEFAULT_RULES, ...preset.rules, faanMin: 0 });
    const states = recordMultiHandStates({ rules, baseSeed: 6100, handCount: 4 });
    expect(states.length).toBeGreaterThanOrEqual(100);

    const encoded = encodeFrameDeltas(states);
    const rawJson = JSON.stringify(states);
    const compactJson = JSON.stringify(encoded);
    const compressionRatio = rawJson.length / compactJson.length;

    // Must crush the >= 5x JSON size reduction target (typically 15x-40x).
    expect(compressionRatio).toBeGreaterThanOrEqual(5);

    const parsed = JSON.parse(compactJson) as CompactFrameStream;
    const decoded = decodeFrameDeltas(parsed);
    expect(decoded).toHaveLength(states.length);
    expect(decoded).toEqual(states);

    // Frames share unchanged parts with each other, but never with the source stream.
    decoded[1]!.wall.pop();
    expect(parsed).toEqual(JSON.parse(compactJson));
  });

  it('losslessly preserves concealed/promoted gangs, rob-kong windows, draws, wins, online timers, redacted states, and copy-less tiles', () => {
    const timerRules = { ...DEFAULT_RULES, turnTimeoutMs: 20_000 };
    const m5 = (copy: 0 | 1 | 2 | 3) => s('man', 5, copy);
    const base = reduce(
      emptyState(timerRules),
      { t: 'startHand', seed: 77, dealer: 0 },
      1_700_000_000_000,
    ).state;

    // Synthetic state exercising promoted gang robWindow, turnDeadlineMs, concealed gang, and copy-less tiles.
    const copylessTile = { kind: 'suit', suit: 'pin', rank: 3 } as unknown as Tile;
    const robWindowState: GameState = {
      ...base,
      phase: 'awaitingClaims',
      turn: 0,
      hasDrawn: false,
      drewThisTurn: false,
      turnDeadlineMs: undefined,
      lastDiscard: { tile: m5(3), from: 0 },
      pendingPromotedGang: { seat: 0, tile: m5(3), meldIdx: 0 },
      pendingClaims: {
        discard: { tile: m5(3), from: 0 },
        deadlineMs: 1_700_000_003_000,
        softExpiryMs: 1_700_000_008_000,
        hardDeadlineMs: 1_700_000_012_000,
        submitted: {
          1: { kind: 'pass' },
          2: { kind: 'chi', with: [s('man', 3, 0), s('man', 4, 0)] },
          3: { kind: 'hu' },
        },
      },
      melds: {
        0: [
          { kind: 'peng', tiles: [m5(0), m5(1), m5(2)], from: 1 },
          {
            kind: 'gang-concealed',
            tiles: [s('sou', 9, 0), s('sou', 9, 1), s('sou', 9, 2), s('sou', 9, 3)],
          },
        ],
        1: [],
        2: [],
        3: [],
      },
      gangReplacementCount: 1,
    };

    // Redacted spectator-like state (empty wall + empty hidden hands + copy-less synthetic tile).
    const redactedState: GameState = {
      ...emptyState(soloRulesFrom(DEFAULT_RULES)),
      phase: 'resolved',
      seed: 77,
      wall: [],
      deadWall: [],
      hands: { 0: [copylessTile], 1: [], 2: [], 3: [] },
      discards: { 0: [copylessTile], 1: [], 2: [], 3: [] },
      discardOrder: [{ tile: copylessTile, from: 0 }],
      lastResult: { kind: 'draw', reason: 'wall-empty' },
      scoreboard: { 0: 12, 1: -4, 2: -4, 3: -4 },
    };

    const sequence = [base, robWindowState, redactedState];
    const encoded = encodeFrameDeltas(sequence);
    const decoded = decodeFrameDeltas(JSON.parse(JSON.stringify(encoded)) as CompactFrameStream);
    expect(decoded).toEqual(sequence);
    expect('copy' in decoded[2]!.hands[0][0]!).toBe(false);
  });

  it('rejects corrupt codec versions, invalid tile codes, and out-of-bounds patches', () => {
    const valid = encodeFrameDeltas([
      reduce(emptyState(DEFAULT_RULES), { t: 'startHand', seed: 1, dealer: 0 }).state,
    ]);

    expect(() => decodeFrameDeltas({ ...valid, v: 2 } as unknown as CompactFrameStream)).toThrow(
      /unsupported codec version/,
    );

    expect(() => decodeFrameDeltas({ v: 1, base: null, deltas: [{ tu: 1 }] })).toThrow(
      /non-empty deltas require a base frame/,
    );

    expect(() => decodeFrameDeltas({ ...valid, deltas: [{ w: { pop: 999 } }] })).toThrow(
      /invalid pop count/,
    );

    expect(() => decodeFrameDeltas({ ...valid, deltas: [{ h: { 0: { del: 50 } } }] })).toThrow(
      /invalid del index/,
    );

    expect(() => decodeFrameDeltas({ ...valid, deltas: [{ w: [999] }] })).toThrow(
      /tile code out of range/,
    );

    expect(() =>
      decodeFrameDeltas({ ...valid, deltas: [{ p: 'corrupt-phase' as GameState['phase'] }] }),
    ).toThrow(/invalid phase/);
  });

  it('validateCompactFrameStream safely validates untrusted JSON without throwing on any corrupt shape', () => {
    const valid = encodeFrameDeltas([
      emptyState(DEFAULT_RULES),
      reduce(emptyState(DEFAULT_RULES), { t: 'startHand', seed: 5, dealer: 0 }).state,
    ]);

    const okRes = validateCompactFrameStream(JSON.parse(JSON.stringify(valid)));
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(decodeFrameDeltas(okRes.stream)).toHaveLength(2);
    }

    const okEmpty = validateCompactFrameStream({ v: 1, base: null, deltas: [] });
    expect(okEmpty.ok).toBe(true);

    // Exhaustive malformed inputs — none may throw, all must return { ok: false, error }.
    const corruptCases: unknown[] = [
      null,
      undefined,
      'not-an-object',
      42,
      [],
      {},
      { v: 2, base: null, deltas: [] },
      { v: 1, base: null, deltas: 'not-array' },
      { v: 1, base: null, deltas: [{ tu: 1 }] },
      { v: 1, base: 'not-an-object', deltas: [] },
      { v: 1, base: { p: 'turn' }, deltas: [] }, // missing arrays
      { ...valid, deltas: [{ w: { pop: 999 } }] },
      { ...valid, deltas: [{ h: { 0: { del: -1 } } }] },
      { ...valid, deltas: [{ w: [999] }] },
      { ...valid, deltas: [{ dl: 9 }] },
      { ...valid, deltas: [{ sb: [1, 2] }] },
      { ...valid, deltas: [{ r: { faanMin: 7 } }] },
      { ...valid, deltas: [{ pc: { d: [0, 0], dl: Number.NaN, s: {} } }] },
      JSON.parse('{"v":1,"base":null,"deltas":[],"__proto__":{"polluted":true}}'),
    ];
    for (const c of corruptCases) {
      const res = validateCompactFrameStream(c);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.length).toBeGreaterThan(0);
      }
    }

    // Respects custom maxFrames bound cleanly.
    const bounded = validateCompactFrameStream(valid, { maxFrames: 1 });
    expect(bounded.ok).toBe(false);
    if (!bounded.ok) {
      expect(bounded.error).toMatch(/maximum frame count/);
    }
  });

  it('rejects frames holding more tiles, melds or patterns than a real table can', () => {
    const valid = encodeFrameDeltas([
      reduce(emptyState(DEFAULT_RULES), { t: 'startHand', seed: 5, dealer: 0 }).state,
    ]);
    const base = valid.base!;
    const zeros = (n: number) => new Array<number>(n).fill(0);
    const pairs = (n: number) => Array.from({ length: n }, () => [0, 0] as [number, Seat]);
    const meld = { k: 'peng' as const, t: [0, 1, 2] };
    const win = (entries: number) => ({
      k: 'win' as const,
      w: 0 as Seat,
      f: 1 as Seat,
      t: 0,
      sd: false,
      fn: 1,
      b: Array.from({ length: entries }, () => ({ n: 'x', e: 'x', f: 1, t: [0] })),
    });

    const atLimit: CompactFrameStream[] = [
      { ...valid, base: { ...base, w: zeros(136) } },
      { ...valid, deltas: [{ do: pairs(136) }, { m: { 0: [meld, meld, meld, meld] } }] },
      { ...valid, deltas: [{ lr: win(64) }] },
    ];
    for (const stream of atLimit) expect(validateCompactFrameStream(stream).ok).toBe(true);

    const overLimit: [CompactFrameStream, RegExp][] = [
      [{ ...valid, base: { ...base, w: zeros(137) } }, /exceeds 136 tiles/],
      [{ ...valid, base: { ...base, do: pairs(137) } }, /exceeds 136 tiles/],
      [{ ...valid, deltas: [{ dw: zeros(137) }] }, /exceeds 136 tiles/],
      [{ ...valid, deltas: [{ h: { 2: { push: zeros(136) } } }] }, /exceeds 136 tiles/],
      [
        { ...valid, deltas: [{ do: pairs(100) }, { do: { push: pairs(37) } }] },
        /exceeds 136 tiles/,
      ],
      [{ ...valid, deltas: [{ m: { 1: [meld, meld, meld, meld, meld] } }] }, /exceeds 4 melds/],
      [{ ...valid, deltas: [{ m: { 1: [{ ...meld, t: zeros(5) }] } }] }, /exceeds 4 tiles/],
      [{ ...valid, deltas: [{ lr: win(65) }] }, /exceeds 64 entries/],
    ];
    for (const [stream, error] of overLimit) {
      const res = validateCompactFrameStream(stream);
      expect(res.ok ? 'accepted' : res.error).toMatch(error);
    }
  });

  it('spends memory on what a delta changes, not on every tile of every frame', () => {
    const opening = reduce(emptyState(DEFAULT_RULES), { t: 'startHand', seed: 5, dealer: 0 }).state;
    const [first, idle, drew] = decodeFrameDeltas({
      ...encodeFrameDeltas([opening]),
      deltas: [{}, { w: { pop: 1 } }],
    });
    expect(first).toEqual(opening);
    expect(idle!.wall).toBe(first!.wall);
    expect(idle!.hands[0]).toBe(first!.hands[0]);
    expect(drew!.wall).toHaveLength(first!.wall.length - 1);
    expect(drew!.deadWall).toBe(first!.deadWall);
  });

  it('decodeValidatedCompactFrameStream validates and decodes in a single pass without throwing', () => {
    const emptyRes = decodeValidatedCompactFrameStream({ v: 1, base: null, deltas: [] });
    expect(emptyRes).toEqual({ ok: true, states: [] });

    const states = recordMultiHandStates({
      rules: soloRulesFrom({ ...DEFAULT_RULES, faanMin: 0 }),
      baseSeed: 6200,
      handCount: 2,
    });
    const encoded = JSON.parse(JSON.stringify(encodeFrameDeltas(states))) as CompactFrameStream;

    const decoded = decodeValidatedCompactFrameStream(encoded);
    expect(decoded.ok).toBe(true);
    if (decoded.ok) {
      expect(decoded.states).toEqual(states);
    }

    // Enforces maxFrames up front without throwing.
    const overMax = decodeValidatedCompactFrameStream(encoded, { maxFrames: 2 });
    expect(overMax.ok).toBe(false);
    if (!overMax.ok) {
      expect(overMax.error).toMatch(/maximum frame count/);
    }

    // Rejects dangerous keys and corrupt patches cleanly.
    const polluted: unknown = JSON.parse(
      '{"v":1,"base":null,"deltas":[],"__proto__":{"polluted":true}}',
    );
    expect(decodeValidatedCompactFrameStream(polluted).ok).toBe(false);
    expect(
      decodeValidatedCompactFrameStream({ ...encoded, deltas: [{ w: { pop: 999 } }] }).ok,
    ).toBe(false);
  });
});
