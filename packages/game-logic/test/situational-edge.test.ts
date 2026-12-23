import { describe, expect, it } from 'vitest';
import {
  type CompactFrameStream,
  DEFAULT_RULES,
  type GameState,
  SEATS,
  type Tile,
  assertTileConservation,
  buildWall,
  classifyWaitShape,
  computeHandPayout,
  decodeFrameDeltas,
  decomposeWinningHand,
  emptyState,
  encodeFrameDeltas,
  findScoringRule,
  gradeTenpaiHand,
  parseHandNotation,
  reduce,
  scoreHand,
  soloRulesFrom,
  tenpaiWaitBreakdown,
  tileId,
  tileLabel,
  validateCompactFrameStream,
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

function mustParse(notation: string) {
  const res = parseHandNotation(notation);
  if (!res.ok) throw new Error(res.error.message);
  return res;
}

describe('rare situational & multi-wait HK Mahjong invariants', () => {
  it('scores 四槓子 + 清一色 + 槓上開花 / 槓上槓 with faanMax cap, zero-sum hk-exponential payout, and 18-tile decomposition', () => {
    const parsed = mustParse('5m (1111m) [3333m] (7777m) [9999m] + 5m');
    const winTile = parsed.winningTile!;
    const rules10 = {
      ...DEFAULT_RULES,
      faanMin: 3 as const,
      faanMax: 10,
      payoutMode: 'hk-exponential' as const,
    };
    const filler = s('sou', 1, 3);
    const baseState: GameState = {
      ...emptyState(rules10),
      phase: 'turn',
      dealer: 0,
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: [...parsed.concealed, winTile], 1: [], 2: [], 3: [] },
      melds: { 0: parsed.melds, 1: [], 2: [], 3: [] },
      discards: { 0: [filler], 1: [], 2: [], 3: [] },
      wall: [filler],
      deadWall: [filler],
      gangReplacementCount: 1,
    };

    // 1. Single kong replacement (槓上開花 +2) + 四槓子 (+13) + 清一色 (+7) + 自摸 (+1) -> capped at 10!
    const singleKong = scoreHand({
      state: baseState,
      winner: 0,
      winningTile: winTile,
      selfDraw: true,
    });
    expect(singleKong.faan).toBe(10);
    const names1 = singleKong.breakdown.map((b) => b.name);
    expect(names1).toContain('四槓子');
    expect(names1).toContain('清一色');
    expect(names1).toContain('槓上開花');
    expect(names1).toContain('自摸');
    // 對對和 is superseded by 四槓子.
    expect(names1).not.toContain('對對和');
    for (const entry of singleKong.breakdown) {
      expect(findScoringRule(entry.name)).not.toBeNull();
    }

    // Zero-sum hk-exponential payout at cap 10: 2^10 = 1024 -> +3072 / -1024 each.
    const payout = computeHandPayout(
      { winner: 0, from: 0, selfDraw: true, faan: singleKong.faan },
      rules10,
    );
    expect(SEATS.reduce((acc: number, seat) => acc + payout[seat], 0)).toBe(0);
    expect(payout[0]).toBe(3 * 1024);
    expect(payout[1]).toBe(-1024);

    // 2. Double kong replacement (槓上槓 +9) under faanMax: 13 -> capped at 13!
    const doubleKongState: GameState = {
      ...baseState,
      rules: { ...rules10, faanMax: 13 },
      gangReplacementCount: 2,
    };
    const doubleKong = scoreHand({
      state: doubleKongState,
      winner: 0,
      winningTile: winTile,
      selfDraw: true,
    });
    expect(doubleKong.faan).toBe(13);
    expect(doubleKong.breakdown.map((b) => b.name)).toContain('槓上槓');
    expect(doubleKong.breakdown.map((b) => b.name)).not.toContain('槓上開花');

    // 3. Decomposition conserves all 18 tiles (4 gangs × 4 + pair × 2).
    const decomp = decomposeWinningHand(
      [...parsed.concealed, winTile],
      parsed.melds,
      doubleKongState.rules,
    );
    expect(decomp?.kind).toBe('standard');
    if (decomp?.kind === 'standard') {
      expect(decomp.groups).toHaveLength(4);
      expect(decomp.groups.every((g) => g.type === 'gang')).toBe(true);
      const outIds = [...decomp.groups.flatMap((g) => g.tiles), ...decomp.pair]
        .map(tileId)
        .sort((a, b) => a - b);
      expect(outIds).toHaveLength(18);
      expect(outIds).toEqual(parsed.allTiles.map(tileId).sort((a, b) => a - b));
    }
  });

  it('verifies 九蓮寶燈 true 9-way wait across all 9 ranks (1m..9m), elite tenpai grade, and 9 winning decompositions', () => {
    const parsed = mustParse('1112345678999m');
    const rules = { ...DEFAULT_RULES, faanMin: 3 as const, faanMax: 13 };
    const filler = s('sou', 1, 3);
    const state: GameState = {
      ...emptyState(rules),
      phase: 'turn',
      dealer: 0,
      turn: 0,
      hands: { 0: parsed.concealed, 1: [], 2: [], 3: [] },
      discards: { 0: [filler], 1: [], 2: [], 3: [] },
      wall: [filler],
    };

    const waits = tenpaiWaitBreakdown(state, 0);
    expect(waits).toHaveLength(9);
    expect(waits.map((w) => tileLabel(w.face))).toEqual([
      '1m',
      '2m',
      '3m',
      '4m',
      '5m',
      '6m',
      '7m',
      '8m',
      '9m',
    ]);
    for (const w of waits) {
      expect(w.meetsFaanMin).toBe(true);
      expect(w.ronFaan).toBe(13);
      expect(w.tsumoFaan).toBe(13);
      expect(w.ronEntries.some((e) => e.name === '九蓮寶燈')).toBe(true);
      expect(w.tsumoEntries.some((e) => e.name === '九蓮寶燈')).toBe(true);

      // Every 1m..9m completion decomposes cleanly while conserving all 14 tiles.
      const completed = [...parsed.concealed, { ...w.face, copy: 3 as const }];
      const decomp = decomposeWinningHand(completed, [], rules);
      expect(decomp?.kind).toBe('standard');
      if (decomp?.kind === 'standard') {
        expect(decomp.groups).toHaveLength(4);
        expect(decomp.pair).toHaveLength(2);
      }
    }

    expect(classifyWaitShape({ hand: parsed.concealed })?.kind).toBe('multi');
    const grade = gradeTenpaiHand(state, 0);
    expect(grade?.grade).toBe('elite');
    expect(grade?.totalLiveCopies).toBe(23); // 36 man tiles - 13 in hand
    expect(grade?.scorableLiveCopies).toBe(23);
    expect(grade?.maxFaan).toBe(13);
  });

  it('verifies 十三幺 true 13-way wait across all 13 terminals & honors, elite tenpai grade, and 13 winning decompositions', () => {
    const parsed = mustParse('19m 19p 19s ESWNZFB');
    const rules = {
      ...DEFAULT_RULES,
      faanMin: 5 as const,
      faanMax: 13,
      allowThirteenOrphans: true,
    };
    const filler = s('sou', 5, 3);
    const state: GameState = {
      ...emptyState(rules),
      phase: 'turn',
      dealer: 0,
      turn: 0,
      hands: { 0: parsed.concealed, 1: [], 2: [], 3: [] },
      discards: { 0: [filler], 1: [], 2: [], 3: [] },
      wall: [filler],
    };

    const waits = tenpaiWaitBreakdown(state, 0);
    expect(waits).toHaveLength(13);
    for (const w of waits) {
      expect(w.remainingCopies).toBe(3);
      expect(w.meetsFaanMin).toBe(true);
      expect(w.ronFaan).toBe(13);
      expect(w.tsumoFaan).toBe(13);
      expect(w.ronEntries.some((e) => e.name === '十三幺')).toBe(true);

      const completed = [...parsed.concealed, { ...w.face, copy: 1 as const }];
      const decomp = decomposeWinningHand(completed, [], rules);
      expect(decomp?.kind).toBe('thirteen-orphans');
      if (decomp?.kind === 'thirteen-orphans') {
        expect(decomp.singles).toHaveLength(12);
        expect(decomp.pair).toHaveLength(2);
        const outIds = [...decomp.singles, ...decomp.pair].map(tileId).sort((a, b) => a - b);
        expect(outIds).toEqual(completed.map(tileId).sort((a, b) => a - b));
      }
    }

    expect(classifyWaitShape({ hand: parsed.concealed })?.kind).toBe('thirteen-orphans');
    const grade = gradeTenpaiHand(state, 0);
    expect(grade?.grade).toBe('elite');
    expect(grade?.totalLiveCopies).toBe(39); // 13 × 3
    expect(grade?.scorableLiveCopies).toBe(39);
    expect(grade?.maxFaan).toBe(13);
  });

  it('enforces 天糊 / 地糊 / 人糊 mutual exclusivity and concealed-gang cancellation', () => {
    const win14 = mustParse('123m 456p 789s 456s 88p').concealed;
    const winTile = win14[win14.length - 1]!;
    const rules = { ...DEFAULT_RULES, faanMin: 0 as const, faanMax: 13 };

    // 1. 天糊: dealer self-draw with 0 discards & 0 melds.
    const heavenState: GameState = {
      ...emptyState(rules),
      phase: 'turn',
      dealer: 0,
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: win14, 1: [], 2: [], 3: [] },
      wall: [s('sou', 1, 3)],
    };
    const heaven = scoreHand({
      state: heavenState,
      winner: 0,
      winningTile: winTile,
      selfDraw: true,
    });
    expect(
      heaven.breakdown.filter((b) => ['天糊', '地糊', '人糊'].includes(b.name)).map((b) => b.name),
    ).toEqual(['天糊']);

    // 2. 地糊: non-dealer ron on dealer's very first discard (0 melds).
    const earthState: GameState = {
      ...emptyState(rules),
      phase: 'awaitingClaims',
      dealer: 0,
      turn: 0,
      hands: { 0: [], 1: win14.slice(0, 13), 2: [], 3: [] },
      discards: { 0: [winTile], 1: [], 2: [], 3: [] },
      wall: [s('sou', 1, 3)],
    };
    const earth = scoreHand({
      state: earthState,
      winner: 1,
      winningTile: winTile,
      selfDraw: false,
    });
    expect(
      earth.breakdown.filter((b) => ['天糊', '地糊', '人糊'].includes(b.name)).map((b) => b.name),
    ).toEqual(['地糊']);

    // 3. 人糊: non-dealer self-draw before own first discard (after dealer discarded, 0 melds).
    const manState: GameState = {
      ...emptyState(rules),
      phase: 'turn',
      dealer: 0,
      turn: 1,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: [], 1: win14, 2: [], 3: [] },
      discards: { 0: [s('man', 9, 3)], 1: [], 2: [], 3: [] },
      wall: [s('sou', 1, 3)],
    };
    const man = scoreHand({ state: manState, winner: 1, winningTile: winTile, selfDraw: true });
    expect(
      man.breakdown.filter((b) => ['天糊', '地糊', '人糊'].includes(b.name)).map((b) => b.name),
    ).toEqual(['人糊']);

    // 4. Concealed gang on turn 1 cancels ALL three blessings (天糊 / 地糊 / 人糊).
    const concealedGangMeld = {
      kind: 'gang-concealed' as const,
      tiles: [h('Z', 0), h('Z', 1), h('Z', 2), h('Z', 3)],
    };
    const gangHand11 = mustParse('123m 456p 789s 88p').concealed;
    const gangHeaven = scoreHand({
      state: {
        ...heavenState,
        hands: { 0: gangHand11, 1: [], 2: [], 3: [] },
        melds: { 0: [concealedGangMeld], 1: [], 2: [], 3: [] },
      },
      winner: 0,
      winningTile: gangHand11[gangHand11.length - 1]!,
      selfDraw: true,
    });
    expect(gangHeaven.breakdown.some((b) => ['天糊', '地糊', '人糊'].includes(b.name))).toBe(false);

    const gangMan = scoreHand({
      state: {
        ...manState,
        melds: { 0: [concealedGangMeld], 1: [], 2: [], 3: [] },
      },
      winner: 1,
      winningTile: winTile,
      selfDraw: true,
    });
    expect(gangMan.breakdown.some((b) => ['天糊', '地糊', '人糊'].includes(b.name))).toBe(false);
  });

  it('losslessly encodes, validates, and decodes a full 4-kong (四槓子 + 槓上槓) reduce sequence via replay-codec', () => {
    const rules = soloRulesFrom({
      ...DEFAULT_RULES,
      faanMin: 3,
      faanMax: 13,
      payoutMode: 'hk-exponential',
    });

    // Build a 136-tile conserved starting state where seat 0 holds 3 concealed quads + 1 pair,
    // and deadWall supplies the 4th quad + winning pair tile across 4 consecutive concealed gangs!
    const all136 = buildWall();
    const takeFace = (pred: (t: Tile) => boolean, count: number): Tile[] => {
      const taken: Tile[] = [];
      for (let i = all136.length - 1; i >= 0 && taken.length < count; i--) {
        if (pred(all136[i]!)) {
          taken.push(all136.splice(i, 1)[0]!);
        }
      }
      if (taken.length !== count) throw new Error('setup: insufficient tiles');
      return taken;
    };

    const quad1 = takeFace((t) => t.kind === 'suit' && t.suit === 'man' && t.rank === 1, 4);
    const quad2 = takeFace((t) => t.kind === 'suit' && t.suit === 'man' && t.rank === 3, 4);
    const quad3 = takeFace((t) => t.kind === 'suit' && t.suit === 'man' && t.rank === 7, 4);
    const quad4 = takeFace((t) => t.kind === 'suit' && t.suit === 'man' && t.rank === 9, 4);
    const pair5 = takeFace((t) => t.kind === 'suit' && t.suit === 'man' && t.rank === 5, 2);

    // Seat 0 starts with quad1(4) + quad2(4) + quad3(4) + quad4[0..1](2) = 14 tiles.
    // deadWall pulls via shift() (FIFO from front!): quad4[2], quad4[3], pair5[0], pair5[1].
    const seat0Hand = [...quad1, ...quad2, ...quad3, quad4[0]!, quad4[1]!];
    const seat1Hand = all136.splice(0, 13);
    const seat2Hand = all136.splice(0, 13);
    const seat3Hand = all136.splice(0, 13);
    const deadFiller = all136.splice(0, 10);
    const deadWall = [quad4[2]!, quad4[3]!, pair5[0]!, pair5[1]!, ...deadFiller];
    const wall = all136; // remaining tiles

    let state: GameState = {
      ...emptyState(rules),
      phase: 'turn',
      seed: 4444,
      dealer: 0,
      roundStartDealer: 0,
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: seat0Hand, 1: seat1Hand, 2: seat2Hand, 3: seat3Hand },
      wall,
      deadWall,
    };
    assertTileConservation(state);

    const states: GameState[] = [state];
    const step = (action: Parameters<typeof reduce>[1], idx: number) => {
      state = reduce(state, action, 1_700_000_000_000 + idx * 100).state;
      assertTileConservation(state);
      states.push(state);
    };

    // 4 consecutive concealed gangs -> deadWall pops quad4[2], quad4[3], pair5[0], pair5[1]!
    step({ t: 'declareGangConcealed', seat: 0, tile: quad1[0]! }, 1);
    step({ t: 'declareGangConcealed', seat: 0, tile: quad2[0]! }, 2);
    step({ t: 'declareGangConcealed', seat: 0, tile: quad3[0]! }, 3);
    step({ t: 'declareGangConcealed', seat: 0, tile: quad4[0]! }, 4);
    expect(state.melds[0]).toHaveLength(4);
    expect(state.gangReplacementCount).toBe(4);
    expect(state.hands[0]).toHaveLength(2);

    // Self-draw win on the 4th kong replacement: 四槓子 + 槓上槓 + 清一色 + 自摸 + 門前清!
    step({ t: 'declareWin', seat: 0, selfDraw: true }, 5);
    expect(state.phase).toBe('resolved');
    expect(state.lastResult?.kind).toBe('win');
    if (state.lastResult?.kind === 'win') {
      expect(state.lastResult.faan).toBe(13);
      expect(state.lastResult.breakdown.map((b) => b.name)).toContain('四槓子');
      expect(state.lastResult.breakdown.map((b) => b.name)).toContain('槓上槓');
    }

    // Lossless encode -> JSON round-trip -> validateCompactFrameStream -> decodeFrameDeltas.
    const encoded = encodeFrameDeltas(states);
    const serialized = JSON.parse(JSON.stringify(encoded)) as CompactFrameStream;
    const validation = validateCompactFrameStream(serialized);
    expect(validation.ok).toBe(true);
    if (validation.ok) {
      const decoded = decodeFrameDeltas(validation.stream);
      expect(decoded).toEqual(states);
      for (const frame of decoded) {
        assertTileConservation(frame);
      }
    }
  });
});
