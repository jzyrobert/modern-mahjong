import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULES,
  type GameState,
  type Tile,
  emptyState,
  reduce,
  scoreHand,
  tenpaiWaitBreakdown,
} from '../src/index.js';

function suit(suit: 'man' | 'pin' | 'sou', rank: number, copy: 0 | 1 | 2 | 3): Tile {
  return { kind: 'suit', suit, rank: rank as 1, copy };
}
function honor(h: 'E' | 'S' | 'W' | 'N' | 'Z' | 'F' | 'B', copy: 0 | 1 | 2 | 3): Tile {
  return { kind: 'honor', honor: h, copy };
}

function stateWith(hand: Tile[]): GameState {
  return {
    ...emptyState(DEFAULT_RULES),
    hands: { 0: hand, 1: [], 2: [], 3: [] },
    melds: { 0: [], 1: [], 2: [], 3: [] },
  };
}

describe('scoring — full flush (清一色)', () => {
  it('one suit, no honors, not nine-gates shape — 7 (flush) + 1 (self-draw) + 1 (concealed)', () => {
    const winningTile = suit('man', 9, 0);
    // 1m1m1m 2m3m4m 5m6m7m 8m8m8m + 9m9m. Single suit, no honors, but
    // rank 9 has only 2 copies so the nine-gates shape doesn't match —
    // a vanilla 清一色.
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 1, 1),
      suit('man', 1, 2),
      suit('man', 2, 0),
      suit('man', 3, 0),
      suit('man', 4, 0),
      suit('man', 5, 0),
      suit('man', 6, 0),
      suit('man', 7, 0),
      suit('man', 8, 0),
      suit('man', 8, 1),
      suit('man', 8, 2),
      suit('man', 9, 1),
    ];
    const state = stateWith(hand);
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: true });
    expect(r.breakdown.find((b) => b.name === '清一色')?.faan).toBe(7);
    expect(r.breakdown.find((b) => b.name === '九蓮寶燈')).toBeUndefined();
    expect(r.breakdown.find((b) => b.name === '自摸')?.faan).toBe(1);
    expect(r.breakdown.find((b) => b.name === '門前清')?.faan).toBe(1);
  });
});

describe('scoring — nine gates (九蓮寶燈)', () => {
  it('pure 1112345678999 + 14th tile of same suit replaces full flush', () => {
    const winningTile = suit('pin', 9, 1);
    // 1p1p1p1p 2p 3p 4p 5p 6p 7p 8p 9p9p (13) + 9p (winning) = 14.
    // counts = [4, 1, 1, 1, 1, 1, 1, 1, 3] — satisfies the
    // 1112345678999 base (≥3 ones, ≥3 nines, ≥1 of each 2-8).
    const hand: Tile[] = [
      suit('pin', 1, 0),
      suit('pin', 1, 1),
      suit('pin', 1, 2),
      suit('pin', 1, 3),
      suit('pin', 2, 0),
      suit('pin', 3, 0),
      suit('pin', 4, 0),
      suit('pin', 5, 0),
      suit('pin', 6, 0),
      suit('pin', 7, 0),
      suit('pin', 8, 0),
      suit('pin', 9, 0),
      suit('pin', 9, 2),
    ];
    const state = stateWith(hand);
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: true });
    expect(r.breakdown.find((b) => b.name === '九蓮寶燈')?.faan).toBe(13);
    expect(r.breakdown.find((b) => b.name === '清一色')).toBeUndefined();
  });
});

describe('scoring — half flush (混一色)', () => {
  it('one suit + honors only', () => {
    const winningTile = honor('E', 0);
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 2, 0),
      suit('man', 3, 0),
      suit('man', 4, 0),
      suit('man', 5, 0),
      suit('man', 6, 0),
      suit('man', 7, 0),
      suit('man', 8, 0),
      suit('man', 9, 0),
      honor('E', 1),
      honor('E', 2),
      honor('E', 3),
      honor('S', 0),
    ];
    const state = stateWith(hand);
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: false });
    expect(r.breakdown.find((b) => b.name === '混一色')?.faan).toBe(3);
  });
});

describe('scoring — all honors (字一色)', () => {
  it('every tile is an honor', () => {
    const winningTile = honor('B', 0);
    const hand: Tile[] = [
      honor('E', 0),
      honor('E', 1),
      honor('E', 2),
      honor('S', 0),
      honor('S', 1),
      honor('S', 2),
      honor('W', 0),
      honor('W', 1),
      honor('W', 2),
      honor('N', 0),
      honor('N', 1),
      honor('N', 2),
      honor('B', 1),
    ];
    const state = stateWith(hand);
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: false });
    expect(r.breakdown.find((b) => b.name === '字一色')?.faan).toBe(10);
    expect(r.faan).toBeGreaterThanOrEqual(10);
  });
});

describe('scoring — thirteen orphans (十三幺)', () => {
  it('one of each terminal + one of each honor, with one paired = 13', () => {
    const winningTile = honor('B', 1);
    // Pair on 紅中(B). One of each terminal + each honor for the rest.
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 9, 0),
      suit('pin', 1, 0),
      suit('pin', 9, 0),
      suit('sou', 1, 0),
      suit('sou', 9, 0),
      honor('E', 0),
      honor('S', 0),
      honor('W', 0),
      honor('N', 0),
      honor('Z', 0),
      honor('F', 0),
      honor('B', 0),
    ];
    const state = stateWith(hand);
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: false });
    expect(r.breakdown.find((b) => b.name === '十三幺')?.faan).toBe(13);
  });
});

describe('scoring — seven pairs (七對子)', () => {
  it('seven distinct pairs in a fully-concealed hand = 4', () => {
    const winningTile = suit('sou', 7, 1);
    const hand: Tile[] = [
      suit('man', 2, 0),
      suit('man', 2, 1),
      suit('man', 5, 0),
      suit('man', 5, 1),
      suit('pin', 3, 0),
      suit('pin', 3, 1),
      suit('pin', 6, 0),
      suit('pin', 6, 1),
      suit('sou', 4, 0),
      suit('sou', 4, 1),
      suit('sou', 7, 0),
      honor('E', 0),
      honor('E', 1),
    ];
    const state = stateWith(hand);
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: false });
    expect(r.breakdown.find((b) => b.name === '七對子')?.faan).toBe(4);
  });
});

describe('scoring — all sequences (平和)', () => {
  it('four sequences + non-yakuhai pair scores 平和', () => {
    const winningTile = suit('man', 5, 0);
    // 1m2m3m 4m5m6m 7m8m9m 1p2p3p + 5s5s. All sequences + a non-yakuhai
    // pair (5s isn't dragon, prevailing-wind, or seat-wind).
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 2, 0),
      suit('man', 3, 0),
      suit('man', 4, 0),
      suit('man', 6, 0),
      suit('man', 7, 0),
      suit('man', 8, 0),
      suit('man', 9, 0),
      suit('pin', 1, 0),
      suit('pin', 2, 0),
      suit('pin', 3, 0),
      suit('sou', 5, 0),
      suit('sou', 5, 1),
    ];
    const state = stateWith(hand);
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: false });
    expect(r.breakdown.find((b) => b.name === '平和')?.faan).toBe(1);
  });

  it('rejects 平和 when the concealed tiles include a non-honor triplet', () => {
    // Reproduces the user-reported bug: a hand with 9p9p9p (a pung of
    // 9-dot) was being scored as 平和 because the previous detector
    // only checked for honors. Concealed: 9p9p9p 1m2m3m 3m4m5m 4m5m6m
    // + 1s1s pair. The 9p triplet means this is NOT all sequences.
    const winningTile = suit('man', 4, 0);
    const hand: Tile[] = [
      suit('pin', 9, 0),
      suit('pin', 9, 1),
      suit('pin', 9, 2),
      suit('man', 1, 0),
      suit('man', 2, 0),
      suit('man', 3, 0),
      suit('man', 3, 1),
      suit('man', 5, 0),
      suit('man', 5, 1),
      suit('man', 6, 0),
      suit('sou', 1, 0),
      suit('sou', 1, 1),
      suit('man', 4, 1),
    ];
    const state = stateWith(hand);
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: false });
    expect(r.breakdown.find((b) => b.name === '平和')).toBeUndefined();
    // The hand should still score 對對和? No — the 9p triplet alone
    // isn't enough to flip "all triplets" on. Just verify the bogus
    // 平和 entry is gone.
  });
});

describe('scoring — terminals (清么九 / 混么九)', () => {
  it('only 1s and 9s, no honors → 清么九 (13), no 對對和', () => {
    const winningTile = suit('sou', 9, 0);
    // 1m1m1m 9m9m9m 1p1p1p 9p9p9p + 9s9s. All terminals, all triplets.
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 1, 1),
      suit('man', 1, 2),
      suit('man', 9, 0),
      suit('man', 9, 1),
      suit('man', 9, 2),
      suit('pin', 1, 0),
      suit('pin', 1, 1),
      suit('pin', 1, 2),
      suit('pin', 9, 0),
      suit('pin', 9, 1),
      suit('pin', 9, 2),
      suit('sou', 9, 1),
    ];
    const state = stateWith(hand);
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: false });
    expect(r.breakdown.find((b) => b.name === '清么九')?.faan).toBe(13);
    expect(r.breakdown.find((b) => b.name === '對對和')).toBeUndefined();
    expect(r.breakdown.find((b) => b.name === '混么九')).toBeUndefined();
  });

  it('1s/9s with honors → 混么九 (4) replacing 對對和', () => {
    const winningTile = honor('S', 0);
    // 1m1m1m 9m9m9m 1p1p1p E E E + S S. Mixed terminals + honors.
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 1, 1),
      suit('man', 1, 2),
      suit('man', 9, 0),
      suit('man', 9, 1),
      suit('man', 9, 2),
      suit('pin', 1, 0),
      suit('pin', 1, 1),
      suit('pin', 1, 2),
      honor('E', 0),
      honor('E', 1),
      honor('E', 2),
      honor('S', 1),
    ];
    const state = stateWith(hand);
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: false });
    expect(r.breakdown.find((b) => b.name === '混么九')?.faan).toBe(4);
    expect(r.breakdown.find((b) => b.name === '對對和')).toBeUndefined();
    expect(r.breakdown.find((b) => b.name === '清么九')).toBeUndefined();
  });
});

describe('scoring — round/seat wind stacking', () => {
  it('triplet of the round wind that also matches seat wind counts twice', () => {
    const winningTile = suit('man', 1, 0);
    // Dealer (seat 0) is round-East. Triplet of East should
    // satisfy both 圈風 and 門風 → 2 fan total.
    const hand: Tile[] = [
      honor('E', 0),
      honor('E', 1),
      honor('E', 2),
      suit('pin', 2, 0),
      suit('pin', 3, 0),
      suit('pin', 4, 0),
      suit('sou', 5, 0),
      suit('sou', 6, 0),
      suit('sou', 7, 0),
      suit('man', 1, 1),
      suit('man', 1, 2),
      suit('man', 2, 0),
      suit('man', 3, 0),
    ];
    const state = stateWith(hand);
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: false });
    const round = r.breakdown.find((b) => b.name.startsWith('圈風'));
    const seat = r.breakdown.find((b) => b.name.startsWith('門風'));
    expect(round?.faan).toBe(1);
    expect(seat?.faan).toBe(1);
  });
});

describe('scoring — all concealed triplets (四暗刻)', () => {
  it('four concealed triplets + pair on self-draw → 8 fan, replaces 對對和', () => {
    const winningTile = suit('man', 5, 0);
    // 1m1m1m 9m9m9m 5p5p5p 3s3s3s + 5m5m. All triplets, all concealed.
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 1, 1),
      suit('man', 1, 2),
      suit('man', 9, 0),
      suit('man', 9, 1),
      suit('man', 9, 2),
      suit('pin', 5, 0),
      suit('pin', 5, 1),
      suit('pin', 5, 2),
      suit('sou', 3, 0),
      suit('sou', 3, 1),
      suit('sou', 3, 2),
      suit('man', 5, 1),
    ];
    const state = stateWith(hand);
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: true });
    expect(r.breakdown.find((b) => b.name === '四暗刻')?.faan).toBe(8);
    expect(r.breakdown.find((b) => b.name === '對對和')).toBeUndefined();
  });

  it('ron on a triplet-completer is only 對對和, not 四暗刻', () => {
    const winningTile = suit('man', 5, 0);
    // Same shape as above but the winning tile completes the
    // 5m triplet rather than the pair — convention treats that
    // triplet as exposed, so we get 三暗刻 (not yet scored) and
    // 對對和 (3) instead of 四暗刻.
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 1, 1),
      suit('man', 1, 2),
      suit('man', 9, 0),
      suit('man', 9, 1),
      suit('man', 9, 2),
      suit('pin', 5, 0),
      suit('pin', 5, 1),
      suit('pin', 5, 2),
      suit('sou', 3, 0),
      suit('sou', 3, 1),
      suit('man', 5, 1),
      suit('man', 5, 2),
    ];
    const state = stateWith(hand);
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: false });
    expect(r.breakdown.find((b) => b.name === '四暗刻')).toBeUndefined();
    expect(r.breakdown.find((b) => b.name === '對對和')?.faan).toBe(3);
  });
});

describe('scoring — all gangs (四槓子)', () => {
  it('four exposed gangs + pair = 13, replaces 對對和', () => {
    const winningTile = suit('man', 5, 0);
    const gangs = [
      {
        kind: 'gang-exposed' as const,
        tiles: [suit('man', 1, 0), suit('man', 1, 1), suit('man', 1, 2), suit('man', 1, 3)],
        from: 1 as const,
      },
      {
        kind: 'gang-concealed' as const,
        tiles: [suit('pin', 9, 0), suit('pin', 9, 1), suit('pin', 9, 2), suit('pin', 9, 3)],
      },
      {
        kind: 'gang-promoted' as const,
        tiles: [suit('sou', 4, 0), suit('sou', 4, 1), suit('sou', 4, 2), suit('sou', 4, 3)],
        from: 2 as const,
      },
      {
        kind: 'gang-exposed' as const,
        tiles: [honor('E', 0), honor('E', 1), honor('E', 2), honor('E', 3)],
        from: 3 as const,
      },
    ];
    const state: GameState = {
      ...emptyState(DEFAULT_RULES),
      hands: { 0: [suit('man', 5, 1)], 1: [], 2: [], 3: [] },
      melds: { 0: gangs, 1: [], 2: [], 3: [] },
    };
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: true });
    expect(r.breakdown.find((b) => b.name === '四槓子')?.faan).toBe(13);
    expect(r.breakdown.find((b) => b.name === '對對和')).toBeUndefined();
  });
});

describe('scoring — concealed hand (門前清) on a discard win', () => {
  it('ron with no exposed melds still scores 門前清', () => {
    const winningTile = suit('man', 1, 0);
    const hand: Tile[] = [
      suit('man', 1, 1),
      suit('man', 1, 2),
      suit('man', 2, 0),
      suit('man', 3, 0),
      suit('man', 4, 0),
      suit('pin', 5, 0),
      suit('pin', 6, 0),
      suit('pin', 7, 0),
      suit('sou', 2, 0),
      suit('sou', 3, 0),
      suit('sou', 4, 0),
      honor('S', 0),
      honor('S', 1),
    ];
    const state = stateWith(hand);
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: false });
    expect(r.breakdown.find((b) => b.name === '門前清')?.faan).toBe(1);
  });
});

describe('scoring — last tile (海底撈月)', () => {
  it('self-draw on the last live wall tile scores 1', () => {
    const winningTile = suit('man', 5, 0);
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 1, 1),
      suit('man', 1, 2),
      suit('man', 9, 0),
      suit('man', 9, 1),
      suit('man', 9, 2),
      suit('pin', 5, 0),
      suit('pin', 5, 1),
      suit('pin', 5, 2),
      suit('sou', 3, 0),
      suit('sou', 3, 1),
      suit('sou', 3, 2),
      suit('man', 5, 1),
    ];
    const state: GameState = { ...stateWith(hand), wall: [] };
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: true });
    expect(r.breakdown.find((b) => b.name === '海底撈月')?.faan).toBe(1);
  });

  it('does not fire when the win came off a gang replacement (槓上開花 covers it)', () => {
    const winningTile = suit('man', 5, 0);
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 1, 1),
      suit('man', 1, 2),
      suit('man', 9, 0),
      suit('man', 9, 1),
      suit('man', 9, 2),
      suit('pin', 5, 0),
      suit('pin', 5, 1),
      suit('pin', 5, 2),
      suit('sou', 3, 0),
      suit('sou', 3, 1),
      suit('sou', 3, 2),
      suit('man', 5, 1),
    ];
    const state: GameState = { ...stateWith(hand), wall: [], gangReplacementCount: 1 };
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: true });
    expect(r.breakdown.find((b) => b.name === '海底撈月')).toBeUndefined();
    expect(r.breakdown.find((b) => b.name === '槓上開花')?.faan).toBe(2);
  });
});

describe('scoring — kong replacement (槓上開花 / 槓上槓)', () => {
  it('first gang replacement → 槓上開花 (2)', () => {
    const winningTile = suit('man', 5, 0);
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('pin', 2, 0),
      suit('pin', 3, 0),
      suit('pin', 4, 0),
      suit('sou', 5, 0),
      suit('sou', 6, 0),
      suit('sou', 7, 0),
      suit('sou', 8, 0),
      suit('sou', 9, 0),
      honor('E', 0),
      honor('E', 1),
      suit('man', 1, 1),
      suit('man', 1, 2),
    ];
    const state: GameState = { ...stateWith(hand), gangReplacementCount: 1 };
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: true });
    expect(r.breakdown.find((b) => b.name === '槓上開花')?.faan).toBe(2);
  });

  it('chained second gang replacement → 槓上槓 (9)', () => {
    const winningTile = suit('man', 5, 0);
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('pin', 2, 0),
      suit('pin', 3, 0),
      suit('pin', 4, 0),
      suit('sou', 5, 0),
      suit('sou', 6, 0),
      suit('sou', 7, 0),
      suit('sou', 8, 0),
      suit('sou', 9, 0),
      honor('E', 0),
      honor('E', 1),
      suit('man', 1, 1),
      suit('man', 1, 2),
    ];
    const state: GameState = { ...stateWith(hand), gangReplacementCount: 2 };
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: true });
    expect(r.breakdown.find((b) => b.name === '槓上槓')?.faan).toBe(9);
    expect(r.breakdown.find((b) => b.name === '槓上開花')).toBeUndefined();
  });
});

describe('scoring — robbing the kong (搶槓)', () => {
  it('adds +1 fan when robbingKong is set on a ron win', () => {
    const winningTile = suit('man', 5, 0);
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('pin', 2, 0),
      suit('pin', 3, 0),
      suit('pin', 4, 0),
      suit('sou', 5, 0),
      suit('sou', 6, 0),
      suit('sou', 7, 0),
      suit('sou', 8, 0),
      suit('sou', 9, 0),
      honor('E', 0),
      honor('E', 1),
      suit('man', 1, 1),
      suit('man', 1, 2),
    ];
    const state = stateWith(hand);
    const r = scoreHand({
      state,
      winner: 0,
      winningTile,
      selfDraw: false,
      robbingKong: true,
    });
    expect(r.breakdown.find((b) => b.name === '搶槓')?.faan).toBe(1);
  });

  it('omits the fan when robbingKong is unset (default ron)', () => {
    const winningTile = suit('man', 5, 0);
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('pin', 2, 0),
      suit('pin', 3, 0),
      suit('pin', 4, 0),
      suit('sou', 5, 0),
      suit('sou', 6, 0),
      suit('sou', 7, 0),
      suit('sou', 8, 0),
      suit('sou', 9, 0),
      honor('E', 0),
      honor('E', 1),
      suit('man', 1, 1),
      suit('man', 1, 2),
    ];
    const state = stateWith(hand);
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: false });
    expect(r.breakdown.find((b) => b.name === '搶槓')).toBeUndefined();
  });
});

describe('scoring — blessings (天/地/人糊)', () => {
  it('天糊: dealer self-draw on opening 14-tile hand → 13', () => {
    const winningTile = suit('man', 5, 0);
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 2, 0),
      suit('man', 3, 0),
      suit('pin', 4, 0),
      suit('pin', 5, 0),
      suit('pin', 6, 0),
      suit('sou', 7, 0),
      suit('sou', 8, 0),
      suit('sou', 9, 0),
      suit('man', 5, 1),
      suit('man', 5, 2),
      honor('E', 0),
      honor('E', 1),
    ];
    // dealer = 0 (default), no discards anywhere, no melds.
    const state = stateWith(hand);
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: true });
    expect(r.breakdown.find((b) => b.name === '天糊')?.faan).toBe(13);
  });

  it("地糊: non-dealer rons on dealer's first discard → 13", () => {
    const winningTile = suit('man', 5, 0);
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 2, 0),
      suit('man', 3, 0),
      suit('pin', 4, 0),
      suit('pin', 5, 0),
      suit('pin', 6, 0),
      suit('sou', 7, 0),
      suit('sou', 8, 0),
      suit('sou', 9, 0),
      suit('man', 5, 1),
      suit('man', 5, 2),
      honor('E', 0),
      honor('E', 1),
    ];
    const state: GameState = {
      ...stateWith(hand),
      // dealer = 0, dealer has discarded the winning tile, others empty.
      discards: { 0: [winningTile], 1: [], 2: [], 3: [] },
    };
    const r = scoreHand({ state, winner: 1, winningTile, selfDraw: false });
    expect(r.breakdown.find((b) => b.name === '地糊')?.faan).toBe(13);
  });

  it('人糊: non-dealer wins on first own self-draw → 13', () => {
    const winningTile = suit('man', 5, 0);
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 2, 0),
      suit('man', 3, 0),
      suit('pin', 4, 0),
      suit('pin', 5, 0),
      suit('pin', 6, 0),
      suit('sou', 7, 0),
      suit('sou', 8, 0),
      suit('sou', 9, 0),
      suit('man', 5, 1),
      suit('man', 5, 2),
      honor('E', 0),
      honor('E', 1),
    ];
    const state: GameState = {
      ...stateWith(hand),
      // Dealer has discarded once; non-dealer (seat 1) has not
      // discarded at all yet, no melds anywhere.
      discards: { 0: [suit('pin', 9, 3)], 1: [], 2: [], 3: [] },
    };
    const r = scoreHand({ state, winner: 1, winningTile, selfDraw: true });
    expect(r.breakdown.find((b) => b.name === '人糊')?.faan).toBe(13);
  });
});

describe('scoring — small/large dragons', () => {
  it('all three dragon triplets = 大三元', () => {
    const winningTile = suit('man', 1, 0);
    const hand: Tile[] = [
      honor('Z', 0),
      honor('Z', 1),
      honor('Z', 2),
      honor('F', 0),
      honor('F', 1),
      honor('F', 2),
      honor('B', 0),
      honor('B', 1),
      honor('B', 2),
      suit('man', 1, 1),
      suit('man', 2, 0),
      suit('man', 3, 0),
      suit('man', 1, 2),
    ];
    const state = stateWith(hand);
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: false });
    const dragons = r.breakdown.find((b) => b.name === '大三元');
    expect(dragons?.faan).toBe(8);
    // Tile composition should include all 9 dragon tiles (3 each of Z/F/B).
    expect(dragons?.tiles).toHaveLength(9);
    expect(dragons?.tiles.filter((t) => t.kind === 'honor' && t.honor === 'Z')).toHaveLength(3);
    expect(dragons?.tiles.filter((t) => t.kind === 'honor' && t.honor === 'F')).toHaveLength(3);
    expect(dragons?.tiles.filter((t) => t.kind === 'honor' && t.honor === 'B')).toHaveLength(3);
  });

  it('two dragon triplets + dragon pair = 小三元, not 大三元', () => {
    const winningTile = suit('man', 5, 0);
    // Z Z Z (中), F F F (發), B B (白 pair) + 5m5m5m + 1p2p3p. 二
    // dragon triplets + a third dragon as a pair = 小三元.
    const hand: Tile[] = [
      honor('Z', 0),
      honor('Z', 1),
      honor('Z', 2),
      honor('F', 0),
      honor('F', 1),
      honor('F', 2),
      honor('B', 0),
      honor('B', 1),
      suit('man', 5, 1),
      suit('man', 5, 2),
      suit('pin', 1, 0),
      suit('pin', 2, 0),
      suit('pin', 3, 0),
    ];
    const state = stateWith(hand);
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: false });
    expect(r.breakdown.find((b) => b.name === '小三元')?.faan).toBe(5);
    expect(r.breakdown.find((b) => b.name === '大三元')).toBeUndefined();
  });

  it('one dragon triplet + dragon pair scores neither 大三元 nor 小三元', () => {
    const winningTile = suit('man', 5, 0);
    // Z Z Z (中) + B B (白 pair) — only one dragon triplet, so 小三元
    // (which requires two) shouldn't fire either.
    const hand: Tile[] = [
      honor('Z', 0),
      honor('Z', 1),
      honor('Z', 2),
      honor('B', 0),
      honor('B', 1),
      suit('man', 5, 1),
      suit('man', 5, 2),
      suit('man', 6, 0),
      suit('man', 7, 0),
      suit('man', 8, 0),
      suit('pin', 1, 0),
      suit('pin', 2, 0),
      suit('pin', 3, 0),
    ];
    const state = stateWith(hand);
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: false });
    expect(r.breakdown.find((b) => b.name === '大三元')).toBeUndefined();
    expect(r.breakdown.find((b) => b.name === '小三元')).toBeUndefined();
  });
});

/**
 * Negative coverage. Catalog tests in `scoring-catalog.test.ts` already
 * confirm every rule's example hand triggers the rule it claims to —
 * positive coverage is exhaustive. The cases below pin down the
 * detector boundaries: hands that look like they should score
 * something but mustn't, and hands where one rule has to suppress
 * another. The 9p-pung 平和 bug (`describe('scoring — all
 * sequences')` above) was the canonical example — caught only after
 * shipping; the goal here is to lock the rest of the boundary cases
 * before the next regression.
 */
describe('scoring — boundary negatives', () => {
  it('清一色 only fires for pure single-suit; honors make it 混一色 instead', () => {
    const winningTile = suit('man', 5, 0);
    // All-man + East pair — exactly one honor face means single-suit
    // detection has to cede to 混一色 (half flush) and skip 清一色.
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 2, 0),
      suit('man', 3, 0),
      suit('man', 4, 0),
      suit('man', 5, 1),
      suit('man', 6, 0),
      suit('man', 7, 0),
      suit('man', 8, 0),
      suit('man', 9, 0),
      suit('man', 9, 1),
      suit('man', 9, 2),
      honor('E', 0),
      honor('E', 1),
    ];
    const state = stateWith(hand);
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: false });
    expect(r.breakdown.find((b) => b.name === '混一色')?.faan).toBe(3);
    expect(r.breakdown.find((b) => b.name === '清一色')).toBeUndefined();
  });

  it('清一色 does not fire for a multi-suit hand', () => {
    const winningTile = suit('man', 5, 0);
    // Mixed suits, no honors — neither flush should fire.
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 2, 0),
      suit('man', 3, 0),
      suit('man', 4, 0),
      suit('man', 5, 1),
      suit('pin', 4, 0),
      suit('pin', 5, 0),
      suit('pin', 6, 0),
      suit('sou', 7, 0),
      suit('sou', 8, 0),
      suit('sou', 9, 0),
      suit('sou', 1, 0),
      suit('sou', 1, 1),
    ];
    const state = stateWith(hand);
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: false });
    expect(r.breakdown.find((b) => b.name === '清一色')).toBeUndefined();
    expect(r.breakdown.find((b) => b.name === '混一色')).toBeUndefined();
    expect(r.breakdown.find((b) => b.name === '九蓮寶燈')).toBeUndefined();
  });

  it('混一色 does not fire when the hand has no suited tiles (字一色 path)', () => {
    const winningTile = honor('B', 0);
    // All-honors hand. 字一色 wins; 混一色 (which still allows
    // honors) must not piggyback.
    const hand: Tile[] = [
      honor('E', 0),
      honor('E', 1),
      honor('E', 2),
      honor('S', 0),
      honor('S', 1),
      honor('S', 2),
      honor('W', 0),
      honor('W', 1),
      honor('W', 2),
      honor('N', 0),
      honor('N', 1),
      honor('N', 2),
      honor('B', 1),
    ];
    const state = stateWith(hand);
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: false });
    expect(r.breakdown.find((b) => b.name === '字一色')?.faan).toBe(10);
    expect(r.breakdown.find((b) => b.name === '混一色')).toBeUndefined();
  });

  it('字一色 does not fire when even one suited tile is present', () => {
    const winningTile = honor('B', 0);
    // 11 honors + a single 1m suited pair — 字一色 cannot fire.
    const hand: Tile[] = [
      honor('E', 0),
      honor('E', 1),
      honor('E', 2),
      honor('S', 0),
      honor('S', 1),
      honor('S', 2),
      honor('W', 0),
      honor('W', 1),
      honor('W', 2),
      honor('B', 1),
      honor('B', 2),
      suit('man', 1, 0),
      suit('man', 1, 1),
    ];
    const state = stateWith(hand);
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: false });
    expect(r.breakdown.find((b) => b.name === '字一色')).toBeUndefined();
    // The suited pair makes it 混一色 (single suit + honors) instead.
    expect(r.breakdown.find((b) => b.name === '混一色')?.faan).toBe(3);
  });

  it('對對和 does not fire when an exposed chi is in play', () => {
    const winningTile = suit('man', 5, 0);
    // 4m5m6m chi exposed + 1m1m1m + 9p9p9p + E E E + 5m5m. Three
    // concealed triplets + an exposed chi blocks 對對和.
    const chi = {
      kind: 'chi' as const,
      tiles: [suit('man', 4, 0), suit('man', 5, 1), suit('man', 6, 0)],
      from: 3 as const,
    };
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 1, 1),
      suit('man', 1, 2),
      suit('pin', 9, 0),
      suit('pin', 9, 1),
      suit('pin', 9, 2),
      honor('E', 0),
      honor('E', 1),
      honor('E', 2),
      suit('man', 5, 2),
    ];
    const state: GameState = {
      ...emptyState(DEFAULT_RULES),
      hands: { 0: hand, 1: [], 2: [], 3: [] },
      melds: { 0: [chi], 1: [], 2: [], 3: [] },
    };
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: false });
    expect(r.breakdown.find((b) => b.name === '對對和')).toBeUndefined();
  });

  it('七對子 does not fire when any meld is exposed (must be fully concealed)', () => {
    const winningTile = suit('sou', 7, 0);
    // Concealed half is six pairs (12 tiles); seat already exposed a
    // peng (3 tiles). Standard hand with one exposed peng — must not
    // surface as 七對子, and it should fail to win at all on this
    // shape (no fourth set), so the seven-pairs detector being off is
    // the load-bearing check here.
    const peng = {
      kind: 'peng' as const,
      tiles: [honor('E', 0), honor('E', 1), honor('E', 2)],
      from: 1 as const,
    };
    const hand: Tile[] = [
      suit('man', 2, 0),
      suit('man', 2, 1),
      suit('man', 5, 0),
      suit('man', 5, 1),
      suit('pin', 3, 0),
      suit('pin', 3, 1),
      suit('pin', 6, 0),
      suit('pin', 6, 1),
      suit('sou', 4, 0),
      suit('sou', 4, 1),
      suit('sou', 7, 1),
    ];
    const state: GameState = {
      ...emptyState(DEFAULT_RULES),
      hands: { 0: hand, 1: [], 2: [], 3: [] },
      melds: { 0: [peng], 1: [], 2: [], 3: [] },
    };
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: false });
    expect(r.breakdown.find((b) => b.name === '七對子')).toBeUndefined();
  });

  it('十三幺 does not fire when one terminal/honor is missing', () => {
    const winningTile = honor('B', 1);
    // Same as the canonical 十三幺 example but with 1s replaced by
    // a duplicate 9s — 12 distinct kinds + a doubled face = the
    // detector's `counts.size !== 13` short-circuit fires.
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 9, 0),
      suit('pin', 1, 0),
      suit('pin', 9, 0),
      suit('sou', 9, 0),
      suit('sou', 9, 1),
      honor('E', 0),
      honor('S', 0),
      honor('W', 0),
      honor('N', 0),
      honor('Z', 0),
      honor('F', 0),
      honor('B', 0),
    ];
    const state = stateWith(hand);
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: false });
    expect(r.breakdown.find((b) => b.name === '十三幺')).toBeUndefined();
  });

  it('平和 is suppressed when the pair is a yakuhai (dragon)', () => {
    const winningTile = suit('man', 5, 0);
    // Four chi + a 中 (dragon) pair. All-runs shape but the pair is
    // a yakuhai, so 平和 must skip — otherwise the user double-dips
    // (the dragon pair already implies 役牌 if completed, and the
    // canonical 平和 rule excludes yakuhai pairs).
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 2, 0),
      suit('man', 3, 0),
      suit('man', 4, 0),
      suit('man', 6, 0),
      suit('man', 7, 0),
      suit('man', 8, 0),
      suit('man', 9, 0),
      suit('pin', 1, 0),
      suit('pin', 2, 0),
      suit('pin', 3, 0),
      honor('Z', 0),
      honor('Z', 1),
    ];
    const state = stateWith(hand);
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: false });
    expect(r.breakdown.find((b) => b.name === '平和')).toBeUndefined();
  });

  it('scores real 14-tile self-drawn seven pairs as 七對子 (not 四暗刻) via scoreHand and reducer', () => {
    const winningTile = honor('E', 1);
    const hand14: Tile[] = [
      suit('man', 1, 0),
      suit('man', 1, 1),
      suit('man', 4, 0),
      suit('man', 4, 1),
      suit('pin', 7, 0),
      suit('pin', 7, 1),
      suit('pin', 9, 0),
      suit('pin', 9, 1),
      suit('sou', 2, 0),
      suit('sou', 2, 1),
      suit('sou', 5, 0),
      suit('sou', 5, 1),
      honor('E', 0),
      winningTile,
    ];
    const state: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMin: 0 }),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: hand14, 1: [], 2: [], 3: [] },
      melds: { 0: [], 1: [], 2: [], 3: [] },
      wall: [suit('man', 3, 0)],
      // Keep discards non-empty so 人糊/天糊 don't fire.
      discards: { 0: [suit('man', 2, 0)], 1: [], 2: [], 3: [] },
    };

    const direct = scoreHand({ state, winner: 0, winningTile, selfDraw: true });
    expect(direct.breakdown.find((b) => b.name === '七對子')?.faan).toBe(4);
    expect(direct.breakdown.find((b) => b.name === '四暗刻')).toBeUndefined();
    expect(direct.faan).toBe(6); // 七對子 (4) + 門前清 (1) + 自摸 (1)

    const { state: resolved } = reduce(state, { t: 'declareWin', seat: 0, selfDraw: true });
    expect(resolved.phase).toBe('resolved');
    expect(resolved.lastResult?.kind).toBe('win');
    if (resolved.lastResult?.kind === 'win') {
      expect(resolved.lastResult.faan).toBe(6);
      expect(resolved.lastResult.breakdown.find((b) => b.name === '七對子')?.faan).toBe(4);
      expect(resolved.lastResult.breakdown.find((b) => b.name === '四暗刻')).toBeUndefined();
    }
  });

  it('handles 14-effective-tile self-draw with exposed gang (3 tiles per meld)', () => {
    const winningTile = suit('sou', 9, 1);
    const gangTiles: Tile[] = [
      suit('man', 1, 0),
      suit('man', 1, 1),
      suit('man', 1, 2),
      suit('man', 1, 3),
    ];
    const hand11: Tile[] = [
      suit('man', 2, 0),
      suit('man', 2, 1),
      suit('man', 2, 2),
      suit('pin', 3, 0),
      suit('pin', 3, 1),
      suit('pin', 3, 2),
      suit('sou', 4, 0),
      suit('sou', 4, 1),
      suit('sou', 4, 2),
      suit('sou', 9, 0),
      winningTile,
    ];
    const state: GameState = {
      ...emptyState(DEFAULT_RULES),
      hands: { 0: hand11, 1: [], 2: [], 3: [] },
      melds: { 0: [{ kind: 'gang-exposed', tiles: gangTiles, from: 1 }], 1: [], 2: [], 3: [] },
      wall: [suit('man', 5, 0)],
      discards: { 0: [suit('man', 5, 0)], 1: [], 2: [], 3: [] },
    };
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: true });
    expect(r.breakdown.find((b) => b.name === '對對和')?.faan).toBe(3);
    expect(r.breakdown.find((b) => b.name === '自摸')?.faan).toBe(1);
    expect(r.faan).toBe(4);
  });

  it('scores overlapping seven-pairs/standard hand according to allowSevenPairs', () => {
    const winningTile = suit('sou', 8, 1);
    // 223344m 556677p 88s — both 7 distinct pairs and 4 runs + pair.
    const hand13: Tile[] = [
      suit('man', 2, 0),
      suit('man', 2, 1),
      suit('man', 3, 0),
      suit('man', 3, 1),
      suit('man', 4, 0),
      suit('man', 4, 1),
      suit('pin', 5, 0),
      suit('pin', 5, 1),
      suit('pin', 6, 0),
      suit('pin', 6, 1),
      suit('pin', 7, 0),
      suit('pin', 7, 1),
      suit('sou', 8, 0),
    ];
    const base = {
      ...stateWith(hand13),
      wall: [suit('man', 9, 1)],
      discards: { 0: [suit('man', 9, 0)], 1: [], 2: [], 3: [] },
    };

    const withSp = scoreHand({
      state: { ...base, rules: { ...DEFAULT_RULES, allowSevenPairs: true } },
      winner: 0,
      winningTile,
      selfDraw: true,
    });
    expect(withSp.breakdown.find((b) => b.name === '七對子')?.faan).toBe(4);
    expect(withSp.breakdown.find((b) => b.name === '平和')).toBeUndefined();
    expect(withSp.faan).toBe(6);

    const withoutSp = scoreHand({
      state: { ...base, rules: { ...DEFAULT_RULES, allowSevenPairs: false } },
      winner: 0,
      winningTile,
      selfDraw: true,
    });
    expect(withoutSp.breakdown.find((b) => b.name === '七對子')).toBeUndefined();
    expect(withoutSp.breakdown.find((b) => b.name === '平和')?.faan).toBe(1);
    expect(withoutSp.faan).toBe(3); // 平和 (1) + 門前清 (1) + 自摸 (1)
  });

  it('suppresses 十三幺 when allowThirteenOrphans is false', () => {
    const winningTile = honor('B', 0);
    const hand13: Tile[] = [
      suit('man', 1, 0),
      suit('man', 9, 0),
      suit('pin', 1, 0),
      suit('pin', 9, 0),
      suit('sou', 1, 0),
      suit('sou', 9, 0),
      honor('E', 0),
      honor('E', 1),
      honor('S', 0),
      honor('W', 0),
      honor('N', 0),
      honor('Z', 0),
      honor('F', 0),
    ];
    const state: GameState = {
      ...stateWith(hand13),
      rules: { ...DEFAULT_RULES, allowThirteenOrphans: false },
    };
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: false });
    expect(r.breakdown.find((b) => b.name === '十三幺')).toBeUndefined();
  });

  it('two dragon triplets WITHOUT a third dragon pair must NOT score 小三元', () => {
    const winningTile = suit('man', 9, 1);
    const hand: Tile[] = [
      honor('Z', 0),
      honor('Z', 1),
      honor('Z', 2),
      honor('F', 0),
      honor('F', 1),
      honor('F', 2),
      suit('man', 1, 0),
      suit('man', 2, 0),
      suit('man', 3, 0),
      suit('pin', 4, 0),
      suit('pin', 5, 0),
      suit('pin', 6, 0),
      suit('man', 9, 0),
    ];
    const state = stateWith(hand);
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: false });
    expect(r.breakdown.find((b) => b.name === '小三元')).toBeUndefined();
    expect(r.breakdown.find((b) => b.name === '大三元')).toBeUndefined();
    expect(r.breakdown.filter((b) => b.name.startsWith('三元牌'))).toHaveLength(2);
  });

  it('three wind triplets WITHOUT a fourth wind pair must NOT score 小四喜', () => {
    const winningTile = suit('man', 9, 1);
    const hand: Tile[] = [
      honor('E', 0),
      honor('E', 1),
      honor('E', 2),
      honor('S', 0),
      honor('S', 1),
      honor('S', 2),
      honor('W', 0),
      honor('W', 1),
      honor('W', 2),
      suit('pin', 4, 0),
      suit('pin', 5, 0),
      suit('pin', 6, 0),
      suit('man', 9, 0),
    ];
    const state = stateWith(hand);
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: false });
    expect(r.breakdown.find((b) => b.name === '小四喜')).toBeUndefined();
    expect(r.breakdown.find((b) => b.name === '大四喜')).toBeUndefined();
  });

  it('consecutive concealed triplets (111m 222m 333m 555p 99s) score 四暗刻 and 對對和', () => {
    const winningTile = suit('sou', 9, 1);
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 1, 1),
      suit('man', 1, 2),
      suit('man', 2, 0),
      suit('man', 2, 1),
      suit('man', 2, 2),
      suit('man', 3, 0),
      suit('man', 3, 1),
      suit('man', 3, 2),
      suit('pin', 5, 0),
      suit('pin', 5, 1),
      suit('pin', 5, 2),
      suit('sou', 9, 0),
    ];
    const state = stateWith(hand);
    const selfDrawRes = scoreHand({ state, winner: 0, winningTile, selfDraw: true });
    expect(selfDrawRes.breakdown.find((b) => b.name === '四暗刻')?.faan).toBe(8);

    // With one exposed peng, consecutive concealed triplets still score 對對和.
    const exposedState: GameState = {
      ...state,
      hands: { 0: hand.slice(0, 9).concat([suit('sou', 9, 0)]), 1: [], 2: [], 3: [] },
      melds: {
        0: [
          {
            kind: 'peng',
            tiles: [suit('pin', 5, 0), suit('pin', 5, 1), suit('pin', 5, 2)],
            from: 1,
          },
        ],
        1: [],
        2: [],
        3: [],
      },
    };
    const openRes = scoreHand({ state: exposedState, winner: 0, winningTile, selfDraw: false });
    expect(openRes.breakdown.find((b) => b.name === '對對和')?.faan).toBe(3);
  });

  it('平和 is suppressed when the pair is the winner’s seat wind', () => {
    const winningTile = honor('S', 1);
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 2, 0),
      suit('man', 3, 0),
      suit('man', 4, 0),
      suit('man', 5, 0),
      suit('man', 6, 0),
      suit('pin', 1, 0),
      suit('pin', 2, 0),
      suit('pin', 3, 0),
      suit('sou', 4, 0),
      suit('sou', 5, 0),
      suit('sou', 6, 0),
      honor('S', 0),
    ];
    // dealer=0, prevailing=E -> seat 1's seat wind is S (yakuhai), seat 2's is W (non-yakuhai).
    const base = {
      ...emptyState(DEFAULT_RULES),
      dealer: 0 as const,
      prevailingWind: 'E' as const,
      wall: [suit('pin', 9, 3)],
      discards: { 0: [suit('pin', 9, 0)], 1: [suit('pin', 9, 1)], 2: [suit('pin', 9, 2)], 3: [] },
    };
    const seat1Res = scoreHand({
      state: { ...base, hands: { 0: [], 1: hand, 2: [], 3: [] } },
      winner: 1,
      winningTile,
      selfDraw: false,
    });
    expect(seat1Res.breakdown.find((b) => b.name === '平和')).toBeUndefined();

    const seat2Res = scoreHand({
      state: { ...base, hands: { 0: [], 1: [], 2: hand, 3: [] } },
      winner: 2,
      winningTile,
      selfDraw: false,
    });
    expect(seat2Res.breakdown.find((b) => b.name === '平和')?.faan).toBe(1);
  });

  it('人糊 does not fire when another seat has already claimed a meld', () => {
    const winningTile = suit('man', 5, 0);
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 2, 0),
      suit('man', 3, 0),
      suit('pin', 4, 0),
      suit('pin', 5, 0),
      suit('pin', 6, 0),
      suit('sou', 7, 0),
      suit('sou', 8, 0),
      suit('sou', 9, 0),
      suit('man', 5, 1),
      suit('man', 5, 2),
      honor('E', 0),
      honor('E', 1),
    ];
    const state: GameState = {
      ...emptyState(DEFAULT_RULES),
      hands: { 0: [], 1: hand, 2: [], 3: [] },
      melds: {
        0: [],
        1: [],
        2: [{ kind: 'peng', tiles: [honor('W', 0), honor('W', 1), honor('W', 2)], from: 0 }],
        3: [],
      },
      discards: { 0: [], 1: [], 2: [suit('pin', 9, 0)], 3: [] },
      wall: [suit('pin', 9, 1)],
    };
    const r = scoreHand({ state, winner: 1, winningTile, selfDraw: true });
    expect(r.breakdown.find((b) => b.name === '人糊')).toBeUndefined();
  });

  it('concealed gang preserves 門前清 and 四暗刻', () => {
    const winningTile = suit('sou', 9, 1);
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 1, 1),
      suit('man', 1, 2),
      suit('pin', 4, 0),
      suit('pin', 4, 1),
      suit('pin', 4, 2),
      suit('sou', 7, 0),
      suit('sou', 7, 1),
      suit('sou', 7, 2),
      suit('sou', 9, 0),
    ];
    const state: GameState = {
      ...emptyState(DEFAULT_RULES),
      hands: { 0: hand, 1: [], 2: [], 3: [] },
      melds: {
        0: [
          {
            kind: 'gang-concealed',
            tiles: [honor('E', 0), honor('E', 1), honor('E', 2), honor('E', 3)],
          },
        ],
        1: [],
        2: [],
        3: [],
      },
      wall: [suit('man', 9, 0)],
      discards: { 0: [suit('man', 9, 1)], 1: [], 2: [], 3: [] },
    };
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: true });
    expect(r.breakdown.find((b) => b.name === '門前清')?.faan).toBe(1);
    expect(r.breakdown.find((b) => b.name === '四暗刻')?.faan).toBe(8);
  });

  it('全帶么 scores 2 faan when every set (including runs) and pair contains a terminal/honor', () => {
    const winningTile = honor('E', 1);
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 2, 0),
      suit('man', 3, 0),
      suit('man', 7, 0),
      suit('man', 8, 0),
      suit('man', 9, 0),
      suit('pin', 1, 0),
      suit('pin', 2, 0),
      suit('pin', 3, 0),
      suit('sou', 9, 0),
      suit('sou', 9, 1),
      suit('sou', 9, 2),
      honor('E', 0),
    ];
    const state = stateWith(hand);
    const r = scoreHand({ state, winner: 0, winningTile, selfDraw: false });
    expect(r.breakdown.find((b) => b.name === '全帶么')?.faan).toBe(2);

    // Replacing 1p2p3p with 2p3p4p (no terminal in that run) must suppress 全帶么.
    const nonOutsideHand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 2, 0),
      suit('man', 3, 0),
      suit('man', 7, 0),
      suit('man', 8, 0),
      suit('man', 9, 0),
      suit('pin', 2, 0),
      suit('pin', 3, 0),
      suit('pin', 4, 0),
      suit('sou', 9, 0),
      suit('sou', 9, 1),
      suit('sou', 9, 2),
      honor('E', 0),
    ];
    const r2 = scoreHand({
      state: stateWith(nonOutsideHand),
      winner: 0,
      winningTile,
      selfDraw: false,
    });
    expect(r2.breakdown.find((b) => b.name === '全帶么')).toBeUndefined();
  });

  it('caps total faan at rules.faanMax and applies hk-exponential zero-sum payout in declareWin', () => {
    // 13-orphans hand (13 faan + 門前清 1 + 自摸 1 + 混么九 4 = 19 raw faan)
    const hand14: Tile[] = [
      suit('man', 1, 0),
      suit('man', 9, 0),
      suit('pin', 1, 0),
      suit('pin', 9, 0),
      suit('sou', 1, 0),
      suit('sou', 9, 0),
      honor('E', 0),
      honor('S', 0),
      honor('W', 0),
      honor('N', 0),
      honor('Z', 0),
      honor('F', 0),
      honor('B', 0),
      honor('B', 1),
    ];
    const state: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMax: 10, payoutMode: 'hk-exponential' }),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: hand14, 1: [], 2: [], 3: [] },
      wall: [suit('man', 5, 0)],
      discards: { 0: [suit('man', 4, 0)], 1: [], 2: [], 3: [] },
    };
    const { state: won } = reduce(state, { t: 'declareWin', seat: 0, selfDraw: true });
    expect(won.lastResult?.kind).toBe('win');
    if (won.lastResult?.kind === 'win') {
      expect(won.lastResult.faan).toBe(10);
    }
    // base = 2^10 = 1024; self-draw -> +3072 to winner, -1024 to each opponent.
    expect(won.scoreboard).toEqual({ 0: 3072, 1: -1024, 2: -1024, 3: -1024 });
  });
});

describe('scoring — opt-in extended yaku (extendedYaku)', () => {
  it('omits 三暗刻 and 一條龍 when extendedYaku is unset/false', () => {
    const sanankouHand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 1, 1),
      suit('man', 1, 2),
      suit('pin', 4, 0),
      suit('pin', 4, 1),
      suit('pin', 4, 2),
      suit('sou', 7, 0),
      suit('sou', 7, 1),
      suit('sou', 7, 2),
      suit('pin', 2, 0),
      suit('pin', 3, 0),
      suit('pin', 4, 3),
      suit('man', 9, 0),
    ];
    const r1 = scoreHand({
      state: stateWith(sanankouHand),
      winner: 0,
      winningTile: suit('man', 9, 1),
      selfDraw: true,
    });
    expect(r1.breakdown.find((b) => b.name === '三暗刻')).toBeUndefined();

    const ittsuHand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 2, 0),
      suit('man', 3, 0),
      suit('man', 4, 0),
      suit('man', 5, 0),
      suit('man', 6, 0),
      suit('man', 7, 0),
      suit('man', 8, 0),
      suit('pin', 2, 0),
      suit('pin', 3, 0),
      suit('pin', 4, 0),
      suit('sou', 5, 0),
      suit('sou', 5, 1),
    ];
    const r2 = scoreHand({
      state: stateWith(ittsuHand),
      winner: 0,
      winningTile: suit('man', 9, 0),
      selfDraw: true,
    });
    expect(r2.breakdown.find((b) => b.name === '一條龍')).toBeUndefined();
  });

  it('scores 三暗刻 (+2) on 3 concealed triplets and respects ron-on-triplet & 四暗刻 exclusivity', () => {
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 1, 1),
      suit('man', 1, 2),
      suit('pin', 4, 0),
      suit('pin', 4, 1),
      suit('pin', 4, 2),
      suit('sou', 7, 0),
      suit('sou', 7, 1),
      suit('pin', 2, 0),
      suit('pin', 3, 0),
      suit('pin', 4, 3),
      suit('man', 9, 0),
      suit('man', 9, 1),
    ];
    const extState: GameState = {
      ...stateWith(hand),
      rules: { ...DEFAULT_RULES, extendedYaku: true },
    };

    // Self-draw on 7s completes the 3rd concealed triplet -> 三暗刻 (+2).
    const zimo = scoreHand({
      state: extState,
      winner: 0,
      winningTile: suit('sou', 7, 2),
      selfDraw: true,
    });
    expect(zimo.breakdown.find((b) => b.name === '三暗刻')?.faan).toBe(2);

    // Ron on 7s exposes the 3rd triplet -> only 2 concealed triplets -> NO 三暗刻.
    const ronOnTriplet = scoreHand({
      state: extState,
      winner: 0,
      winningTile: suit('sou', 7, 2),
      selfDraw: false,
    });
    expect(ronOnTriplet.breakdown.find((b) => b.name === '三暗刻')).toBeUndefined();

    // Concealed gang counts toward 三暗刻 even with an exposed chi.
    const gangHand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 1, 1),
      suit('man', 1, 2),
      suit('pin', 4, 0),
      suit('pin', 4, 1),
      suit('pin', 4, 2),
      suit('man', 9, 0),
    ];
    const gangState: GameState = {
      ...emptyState({ ...DEFAULT_RULES, extendedYaku: true }),
      hands: { 0: gangHand, 1: [], 2: [], 3: [] },
      melds: {
        0: [
          {
            kind: 'gang-concealed',
            tiles: [suit('sou', 7, 0), suit('sou', 7, 1), suit('sou', 7, 2), suit('sou', 7, 3)],
          },
          {
            kind: 'chi',
            tiles: [suit('pin', 1, 0), suit('pin', 2, 0), suit('pin', 3, 0)],
            from: 3,
          },
        ],
        1: [],
        2: [],
        3: [],
      },
      wall: [suit('sou', 2, 0)],
      discards: { 0: [suit('sou', 3, 0)], 1: [], 2: [], 3: [] },
    };
    const withGang = scoreHand({
      state: gangState,
      winner: 0,
      winningTile: suit('man', 9, 1),
      selfDraw: false,
    });
    expect(withGang.breakdown.find((b) => b.name === '三暗刻')?.faan).toBe(2);

    // 四暗刻 must not also award 三暗刻.
    const fourConcealed: Tile[] = [
      suit('man', 1, 0),
      suit('man', 1, 1),
      suit('man', 1, 2),
      suit('pin', 4, 0),
      suit('pin', 4, 1),
      suit('pin', 4, 2),
      suit('sou', 7, 0),
      suit('sou', 7, 1),
      suit('sou', 7, 2),
      honor('E', 0),
      honor('E', 1),
      honor('E', 2),
      suit('man', 9, 0),
    ];
    const fourRes = scoreHand({
      state: { ...stateWith(fourConcealed), rules: { ...DEFAULT_RULES, extendedYaku: true } },
      winner: 0,
      winningTile: suit('man', 9, 1),
      selfDraw: true,
    });
    expect(fourRes.breakdown.find((b) => b.name === '四暗刻')?.faan).toBe(8);
    expect(fourRes.breakdown.find((b) => b.name === '三暗刻')).toBeUndefined();
  });

  it('scores 一條龍 (+2) concealed or via exposed chi, and rejects non-decomposable 1-9 overlaps', () => {
    const concealedHand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 2, 0),
      suit('man', 3, 0),
      suit('man', 4, 0),
      suit('man', 5, 0),
      suit('man', 6, 0),
      suit('man', 7, 0),
      suit('man', 8, 0),
      suit('pin', 2, 0),
      suit('pin', 3, 0),
      suit('pin', 4, 0),
      suit('sou', 5, 0),
      suit('sou', 5, 1),
    ];
    const r1 = scoreHand({
      state: { ...stateWith(concealedHand), rules: { ...DEFAULT_RULES, extendedYaku: true } },
      winner: 0,
      winningTile: suit('man', 9, 0),
      selfDraw: false,
    });
    const ittsu1 = r1.breakdown.find((b) => b.name === '一條龍');
    expect(ittsu1?.faan).toBe(2);
    expect(ittsu1?.tiles).toHaveLength(9);

    // With exposed 1-2-3m chi + concealed 4-5-6m & 7-8-9m.
    const openHand: Tile[] = [
      suit('man', 4, 0),
      suit('man', 5, 0),
      suit('man', 6, 0),
      suit('man', 7, 0),
      suit('man', 8, 0),
      suit('pin', 2, 0),
      suit('pin', 3, 0),
      suit('pin', 4, 0),
      suit('sou', 5, 0),
      suit('sou', 5, 1),
    ];
    const openState: GameState = {
      ...emptyState({ ...DEFAULT_RULES, extendedYaku: true }),
      hands: { 0: openHand, 1: [], 2: [], 3: [] },
      melds: {
        0: [
          {
            kind: 'chi',
            tiles: [suit('man', 1, 0), suit('man', 2, 0), suit('man', 3, 0)],
            from: 3,
          },
        ],
        1: [],
        2: [],
        3: [],
      },
      wall: [suit('sou', 2, 0)],
      discards: { 0: [suit('sou', 3, 0)], 1: [], 2: [], 3: [] },
    };
    const r2 = scoreHand({
      state: openState,
      winner: 0,
      winningTile: suit('man', 9, 0),
      selfDraw: false,
    });
    expect(r2.breakdown.find((b) => b.name === '一條龍')?.faan).toBe(2);

    // Contains every rank 1..9 of man (11m + 234m + 456m + 777m + 789m),
    // but removing 123+456+789 leaves 1m, 4m, 777m which cannot form pair + group!
    const fakeStraight: Tile[] = [
      suit('man', 1, 0),
      suit('man', 1, 1),
      suit('man', 2, 0),
      suit('man', 3, 0),
      suit('man', 4, 0),
      suit('man', 4, 1),
      suit('man', 5, 0),
      suit('man', 6, 0),
      suit('man', 7, 0),
      suit('man', 7, 1),
      suit('man', 7, 2),
      suit('man', 7, 3),
      suit('man', 8, 0),
    ];
    const r3 = scoreHand({
      state: { ...stateWith(fakeStraight), rules: { ...DEFAULT_RULES, extendedYaku: true } },
      winner: 0,
      winningTile: suit('man', 9, 0),
      selfDraw: false,
    });
    expect(r3.breakdown.find((b) => b.name === '一條龍')).toBeUndefined();
  });

  it('scores 全求人 (+1) on 4 claimed melds + ron only when extendedYaku is enabled', () => {
    const fourOpenMelds = [
      {
        kind: 'chi' as const,
        tiles: [suit('man', 1, 0), suit('man', 2, 0), suit('man', 3, 0)],
        from: 3 as const,
      },
      {
        kind: 'chi' as const,
        tiles: [suit('pin', 4, 0), suit('pin', 5, 0), suit('pin', 6, 0)],
        from: 3 as const,
      },
      {
        kind: 'chi' as const,
        tiles: [suit('sou', 7, 0), suit('sou', 8, 0), suit('sou', 9, 0)],
        from: 3 as const,
      },
      {
        kind: 'peng' as const,
        tiles: [honor('E', 0), honor('E', 1), honor('E', 2)],
        from: 1 as const,
      },
    ];
    const baseOpen: GameState = {
      ...emptyState({ ...DEFAULT_RULES, extendedYaku: true }),
      hands: { 0: [suit('man', 5, 0)], 1: [], 2: [], 3: [] },
      melds: { 0: fourOpenMelds, 1: [], 2: [], 3: [] },
      wall: [suit('sou', 2, 0)],
      discards: { 0: [suit('sou', 3, 0)], 1: [], 2: [], 3: [] },
    };

    // Ron with 4 claimed melds + extendedYaku -> 全求人 (+1).
    const ronRes = scoreHand({
      state: baseOpen,
      winner: 0,
      winningTile: suit('man', 5, 1),
      selfDraw: false,
    });
    expect(ronRes.breakdown.find((b) => b.name === '全求人')?.faan).toBe(1);

    // Self-draw must NOT award 全求人.
    const tsumoRes = scoreHand({
      state: baseOpen,
      winner: 0,
      winningTile: suit('man', 5, 1),
      selfDraw: true,
    });
    expect(tsumoRes.breakdown.find((b) => b.name === '全求人')).toBeUndefined();

    // A concealed gang breaks 全求人 (not all 4 sets are claimed melds).
    const withConcealedGang: GameState = {
      ...baseOpen,
      melds: {
        ...baseOpen.melds,
        0: [
          ...fourOpenMelds.slice(0, 3),
          {
            kind: 'gang-concealed',
            tiles: [honor('E', 0), honor('E', 1), honor('E', 2), honor('E', 3)],
          },
        ],
      },
    };
    const gangRes = scoreHand({
      state: withConcealedGang,
      winner: 0,
      winningTile: suit('man', 5, 1),
      selfDraw: false,
    });
    expect(gangRes.breakdown.find((b) => b.name === '全求人')).toBeUndefined();

    // Disabled when extendedYaku is unset/false.
    const defaultRes = scoreHand({
      state: { ...baseOpen, rules: DEFAULT_RULES },
      winner: 0,
      winningTile: suit('man', 5, 1),
      selfDraw: false,
    });
    expect(defaultRes.breakdown.find((b) => b.name === '全求人')).toBeUndefined();
  });

  it('scores 無字 (+1) when zero honors are present only when extendedYaku is enabled', () => {
    const suitedHand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 2, 0),
      suit('man', 3, 0),
      suit('pin', 4, 0),
      suit('pin', 5, 0),
      suit('pin', 6, 0),
      suit('sou', 7, 0),
      suit('sou', 8, 0),
      suit('sou', 9, 0),
      suit('pin', 2, 0),
      suit('pin', 3, 0),
      suit('sou', 8, 1),
      suit('sou', 8, 2),
    ];
    const ext = scoreHand({
      state: { ...stateWith(suitedHand), rules: { ...DEFAULT_RULES, extendedYaku: true } },
      winner: 0,
      winningTile: suit('pin', 4, 1),
      selfDraw: false,
    });
    expect(ext.breakdown.find((b) => b.name === '無字')?.faan).toBe(1);

    // Off by default.
    const off = scoreHand({
      state: stateWith(suitedHand),
      winner: 0,
      winningTile: suit('pin', 4, 1),
      selfDraw: false,
    });
    expect(off.breakdown.find((b) => b.name === '無字')).toBeUndefined();

    // With an honor pair -> NO 無字.
    const withHonorPair: Tile[] = [...suitedHand.slice(0, 11), honor('W', 0), honor('W', 1)];
    const hasHonor = scoreHand({
      state: { ...stateWith(withHonorPair), rules: { ...DEFAULT_RULES, extendedYaku: true } },
      winner: 0,
      winningTile: suit('pin', 4, 1),
      selfDraw: false,
    });
    expect(hasHonor.breakdown.find((b) => b.name === '無字')).toBeUndefined();
  });
});

describe('tenpaiWaitBreakdown', () => {
  it('returns [] when the seat is not in tenpai', () => {
    const notTenpai: Tile[] = [
      suit('man', 1, 0),
      suit('man', 4, 0),
      suit('man', 7, 0),
      suit('pin', 2, 0),
      suit('pin', 5, 0),
      suit('pin', 8, 0),
      suit('sou', 3, 0),
      suit('sou', 6, 0),
      suit('sou', 9, 0),
      honor('E', 0),
      honor('S', 0),
      honor('W', 0),
      honor('N', 0),
    ];
    expect(tenpaiWaitBreakdown(stateWith(notTenpai), 0)).toEqual([]);
  });

  it('previews live remaining copies (preserving opponent concealed-gang fog-of-war) and ron/tsumo faan', () => {
    // Concealed hand waiting on 3s and 6s (123m 456p 789s 45s 88p):
    //   ron: 門前清 (1) + 平和 (1) = 2 faan
    //   tsumo: 自摸 (1) + 門前清 (1) + 平和 (1) = 3 faan
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 2, 0),
      suit('man', 3, 0),
      suit('pin', 4, 0),
      suit('pin', 5, 0),
      suit('pin', 6, 0),
      suit('sou', 7, 0),
      suit('sou', 8, 0),
      suit('sou', 9, 0),
      suit('sou', 4, 0),
      suit('sou', 5, 0),
      suit('pin', 8, 0),
      suit('pin', 8, 1),
    ];
    const state: GameState = {
      ...stateWith(hand),
      rules: { ...DEFAULT_RULES, faanMin: 3 },
      wall: [suit('man', 9, 0)],
      discards: {
        0: [suit('sou', 3, 0)],
        1: [suit('sou', 3, 1)],
        2: [],
        3: [],
      },
      // Opponent's concealed gang of 6s must NOT be deducted (fog-of-war)!
      melds: {
        0: [],
        1: [
          {
            kind: 'gang-concealed',
            tiles: [suit('sou', 6, 0), suit('sou', 6, 1), suit('sou', 6, 2), suit('sou', 6, 3)],
          },
        ],
        2: [],
        3: [],
      },
    };

    const preview = tenpaiWaitBreakdown(state, 0);
    expect(preview).toHaveLength(2);
    const wait3s = preview.find(
      (w) => w.face.kind === 'suit' && w.face.suit === 'sou' && w.face.rank === 3,
    );
    const wait6s = preview.find(
      (w) => w.face.kind === 'suit' && w.face.suit === 'sou' && w.face.rank === 6,
    );
    expect(wait3s).toBeDefined();
    expect(wait6s).toBeDefined();

    // Two 3s are in public discards -> 2 remaining; opponent concealed gang 6s is hidden -> 4 remaining.
    expect(wait3s?.remainingCopies).toBe(2);
    expect(wait6s?.remainingCopies).toBe(4);
    expect(wait3s?.ronFaan).toBe(2);
    expect(wait3s?.tsumoFaan).toBe(3);
    expect(wait3s?.tsumoEntries.some((e) => e.name === '自摸')).toBe(true);
    expect(wait3s?.meetsFaanMin).toBe(true);

    // Under faanMin: 5, neither ron (2) nor tsumo (3) meets faanMin.
    const highMin = tenpaiWaitBreakdown({ ...state, rules: { ...DEFAULT_RULES, faanMin: 5 } }, 0);
    expect(highMin.every((w) => !w.meetsFaanMin)).toBe(true);
  });
});

describe('scoring — Wave 7 deep edge-case audit', () => {
  it('海底撈月 fires on last wall self-draw and final discard ron, but NOT on 搶槓 when wall is empty', () => {
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 2, 0),
      suit('man', 3, 0),
      suit('pin', 4, 0),
      suit('pin', 5, 0),
      suit('pin', 6, 0),
      suit('sou', 7, 0),
      suit('sou', 8, 0),
      suit('sou', 9, 0),
      suit('sou', 4, 0),
      suit('sou', 5, 0),
      suit('pin', 8, 0),
      suit('pin', 8, 1),
    ];
    const emptyWall: GameState = {
      ...stateWith(hand),
      wall: [],
      discards: { 0: [suit('man', 9, 3)], 1: [], 2: [], 3: [] },
    };

    const tsumoLast = scoreHand({
      state: emptyWall,
      winner: 0,
      winningTile: suit('sou', 3, 0),
      selfDraw: true,
    });
    expect(tsumoLast.breakdown.find((b) => b.name === '海底撈月')?.faan).toBe(1);

    const ronLast = scoreHand({
      state: emptyWall,
      winner: 0,
      winningTile: suit('sou', 3, 0),
      selfDraw: false,
    });
    expect(ronLast.breakdown.find((b) => b.name === '海底撈月')?.faan).toBe(1);

    // Robbing a promoted kong when the wall happens to be empty must score 搶槓, NOT 海底撈月!
    const robAtEmptyWall = scoreHand({
      state: emptyWall,
      winner: 0,
      winningTile: suit('sou', 3, 0),
      selfDraw: false,
      robbingKong: true,
    });
    expect(robAtEmptyWall.breakdown.find((b) => b.name === '搶槓')?.faan).toBe(1);
    expect(robAtEmptyWall.breakdown.find((b) => b.name === '海底撈月')).toBeUndefined();
  });

  it('清么九, 混么九, and 字一色 work with gang-concealed melds while preserving 門前清 and suppressing 對對和', () => {
    // 清么九 with concealed gang of 1m.
    const pureTermState: GameState = {
      ...emptyState(DEFAULT_RULES),
      hands: {
        0: [
          suit('man', 9, 0),
          suit('man', 9, 1),
          suit('man', 9, 2),
          suit('pin', 1, 0),
          suit('pin', 1, 1),
          suit('pin', 1, 2),
          suit('pin', 9, 0),
          suit('pin', 9, 1),
          suit('pin', 9, 2),
          suit('sou', 1, 0),
        ],
        1: [],
        2: [],
        3: [],
      },
      melds: {
        0: [
          {
            kind: 'gang-concealed',
            tiles: [suit('man', 1, 0), suit('man', 1, 1), suit('man', 1, 2), suit('man', 1, 3)],
          },
        ],
        1: [],
        2: [],
        3: [],
      },
      wall: [suit('sou', 5, 0)],
      discards: { 0: [suit('sou', 5, 1)], 1: [], 2: [], 3: [] },
    };
    const rPure = scoreHand({
      state: pureTermState,
      winner: 0,
      winningTile: suit('sou', 1, 1),
      selfDraw: false,
    });
    expect(rPure.breakdown.find((b) => b.name === '清么九')?.faan).toBe(13);
    expect(rPure.breakdown.find((b) => b.name === '門前清')?.faan).toBe(1);
    expect(rPure.breakdown.find((b) => b.name === '對對和')).toBeUndefined();

    // 混么九 with concealed gang of East.
    const mixedTermState: GameState = {
      ...pureTermState,
      melds: {
        ...pureTermState.melds,
        0: [
          {
            kind: 'gang-concealed',
            tiles: [honor('E', 0), honor('E', 1), honor('E', 2), honor('E', 3)],
          },
        ],
      },
    };
    const rMixed = scoreHand({
      state: mixedTermState,
      winner: 0,
      winningTile: suit('sou', 1, 1),
      selfDraw: false,
    });
    expect(rMixed.breakdown.find((b) => b.name === '混么九')?.faan).toBe(4);
    expect(rMixed.breakdown.find((b) => b.name === '門前清')?.faan).toBe(1);
    expect(rMixed.breakdown.find((b) => b.name === '對對和')).toBeUndefined();

    // 字一色 with concealed gang of 中.
    const allHonorsState: GameState = {
      ...emptyState(DEFAULT_RULES),
      hands: {
        0: [
          honor('E', 0),
          honor('E', 1),
          honor('E', 2),
          honor('S', 0),
          honor('S', 1),
          honor('S', 2),
          honor('W', 0),
          honor('W', 1),
          honor('W', 2),
          honor('B', 0),
        ],
        1: [],
        2: [],
        3: [],
      },
      melds: {
        0: [
          {
            kind: 'gang-concealed',
            tiles: [honor('Z', 0), honor('Z', 1), honor('Z', 2), honor('Z', 3)],
          },
        ],
        1: [],
        2: [],
        3: [],
      },
      wall: [suit('sou', 5, 0)],
      discards: { 0: [suit('sou', 5, 1)], 1: [], 2: [], 3: [] },
    };
    const rHonors = scoreHand({
      state: allHonorsState,
      winner: 0,
      winningTile: honor('B', 1),
      selfDraw: false,
    });
    expect(rHonors.breakdown.find((b) => b.name === '字一色')?.faan).toBe(10);
    expect(rHonors.breakdown.find((b) => b.name === '門前清')?.faan).toBe(1);
    expect(rHonors.breakdown.find((b) => b.name === '對對和')).toBeUndefined();
  });

  it('七對子 stacks with 混一色, 清一色, 字一色, and 門前清 while never triggering 平和 or 對對和', () => {
    // 清一色 + 七對子 on a ryanpeikou-like hand (11223344556699m) -> must NOT fire 平和!
    const fullFlushSp: Tile[] = [
      suit('man', 1, 0),
      suit('man', 1, 1),
      suit('man', 2, 0),
      suit('man', 2, 1),
      suit('man', 3, 0),
      suit('man', 3, 1),
      suit('man', 4, 0),
      suit('man', 4, 1),
      suit('man', 5, 0),
      suit('man', 5, 1),
      suit('man', 6, 0),
      suit('man', 6, 1),
      suit('man', 9, 0),
    ];
    const r1 = scoreHand({
      state: { ...stateWith(fullFlushSp), wall: [suit('sou', 1, 0)] },
      winner: 0,
      winningTile: suit('man', 9, 1),
      selfDraw: false,
    });
    expect(r1.breakdown.find((b) => b.name === '七對子')?.faan).toBe(4);
    expect(r1.breakdown.find((b) => b.name === '清一色')?.faan).toBe(7);
    expect(r1.breakdown.find((b) => b.name === '門前清')?.faan).toBe(1);
    expect(r1.breakdown.find((b) => b.name === '平和')).toBeUndefined();
    expect(r1.breakdown.find((b) => b.name === '對對和')).toBeUndefined();

    // 混一色 + 七對子
    const halfFlushSp: Tile[] = [
      ...fullFlushSp.slice(0, 10),
      honor('E', 0),
      honor('E', 1),
      honor('Z', 0),
    ];
    const r2 = scoreHand({
      state: { ...stateWith(halfFlushSp), wall: [suit('sou', 1, 0)] },
      winner: 0,
      winningTile: honor('Z', 1),
      selfDraw: false,
    });
    expect(r2.breakdown.find((b) => b.name === '七對子')?.faan).toBe(4);
    expect(r2.breakdown.find((b) => b.name === '混一色')?.faan).toBe(3);
    expect(r2.breakdown.find((b) => b.name === '平和')).toBeUndefined();
    expect(r2.breakdown.find((b) => b.name === '對對和')).toBeUndefined();

    // 字一色 + 七對子 (7 distinct honor pairs)
    const honorSp: Tile[] = [
      honor('E', 0),
      honor('E', 1),
      honor('S', 0),
      honor('S', 1),
      honor('W', 0),
      honor('W', 1),
      honor('N', 0),
      honor('N', 1),
      honor('Z', 0),
      honor('Z', 1),
      honor('F', 0),
      honor('F', 1),
      honor('B', 0),
    ];
    const r3 = scoreHand({
      state: { ...stateWith(honorSp), wall: [suit('sou', 1, 0)] },
      winner: 0,
      winningTile: honor('B', 1),
      selfDraw: false,
    });
    expect(r3.breakdown.find((b) => b.name === '字一色')?.faan).toBe(10);
    expect(r3.breakdown.find((b) => b.name === '七對子')?.faan).toBe(4);
    expect(r3.breakdown.find((b) => b.name === '門前清')?.faan).toBe(1);
    expect(r3.breakdown.find((b) => b.name === '混一色')).toBeUndefined();
    expect(r3.breakdown.find((b) => b.name === '對對和')).toBeUndefined();
  });

  it('九蓮寶燈 handles 4-of-a-kind 1/9 vs middle 2..8 winning tile and rejects concealed gangs', () => {
    const base13: Tile[] = [
      suit('man', 1, 0),
      suit('man', 1, 1),
      suit('man', 1, 2),
      suit('man', 2, 0),
      suit('man', 3, 0),
      suit('man', 4, 0),
      suit('man', 5, 0),
      suit('man', 6, 0),
      suit('man', 7, 0),
      suit('man', 8, 0),
      suit('man', 9, 0),
      suit('man', 9, 1),
      suit('man', 9, 2),
    ];
    for (const win of [suit('man', 1, 3), suit('man', 5, 1), suit('man', 9, 3)]) {
      const r = scoreHand({
        state: { ...stateWith(base13), wall: [suit('sou', 1, 0)] },
        winner: 0,
        winningTile: win,
        selfDraw: false,
      });
      expect(r.breakdown.find((b) => b.name === '九蓮寶燈')?.faan).toBe(13);
      expect(r.breakdown.find((b) => b.name === '清一色')).toBeUndefined();
    }

    // Concealed gang of 1m breaks 九蓮寶燈 -> falls back to 清一色 (7) + 門前清 (1).
    const withGang: GameState = {
      ...emptyState(DEFAULT_RULES),
      hands: {
        0: [
          suit('man', 2, 0),
          suit('man', 3, 0),
          suit('man', 4, 0),
          suit('man', 5, 0),
          suit('man', 6, 0),
          suit('man', 7, 0),
          suit('man', 8, 0),
          suit('man', 9, 0),
          suit('man', 9, 1),
          suit('man', 9, 2),
        ],
        1: [],
        2: [],
        3: [],
      },
      melds: {
        0: [
          {
            kind: 'gang-concealed',
            tiles: [suit('man', 1, 0), suit('man', 1, 1), suit('man', 1, 2), suit('man', 1, 3)],
          },
        ],
        1: [],
        2: [],
        3: [],
      },
      wall: [suit('sou', 1, 0)],
      discards: { 0: [suit('sou', 2, 0)], 1: [], 2: [], 3: [] },
    };
    const rGang = scoreHand({
      state: withGang,
      winner: 0,
      winningTile: suit('man', 5, 1),
      selfDraw: false,
    });
    expect(rGang.breakdown.find((b) => b.name === '九蓮寶燈')).toBeUndefined();
    expect(rGang.breakdown.find((b) => b.name === '清一色')?.faan).toBe(7);
    expect(rGang.breakdown.find((b) => b.name === '門前清')?.faan).toBe(1);
  });

  it('opening concealed gang voids 天糊/地糊/人糊, and 人糊 requires at least one prior discard', () => {
    const hand10: Tile[] = [
      suit('man', 1, 0),
      suit('man', 2, 0),
      suit('man', 3, 0),
      suit('pin', 4, 0),
      suit('pin', 5, 0),
      suit('pin', 6, 0),
      suit('sou', 7, 0),
      suit('sou', 8, 0),
      suit('sou', 9, 0),
      honor('E', 0),
    ];
    const withConcealedGang: GameState = {
      ...emptyState(DEFAULT_RULES),
      hands: { 0: hand10, 1: hand10, 2: [], 3: [] },
      melds: {
        0: [
          {
            kind: 'gang-concealed',
            tiles: [suit('man', 5, 0), suit('man', 5, 1), suit('man', 5, 2), suit('man', 5, 3)],
          },
        ],
        1: [],
        2: [],
        3: [],
      },
      wall: [suit('pin', 9, 0)],
    };
    // Dealer with concealed gang before any discard -> NO 天糊!
    const rTen = scoreHand({
      state: withConcealedGang,
      winner: 0,
      winningTile: honor('E', 1),
      selfDraw: true,
    });
    expect(rTen.breakdown.find((b) => b.name === '天糊')).toBeUndefined();

    // Non-dealer with zero total discards on table -> NO 人糊!
    const noDiscardsYet: GameState = {
      ...emptyState(DEFAULT_RULES),
      hands: {
        0: [],
        1: [...hand10, suit('man', 5, 0), suit('man', 5, 1), suit('man', 5, 2)],
        2: [],
        3: [],
      },
      wall: [suit('pin', 9, 0)],
    };
    const rRen = scoreHand({
      state: noDiscardsYet,
      winner: 1,
      winningTile: honor('E', 1),
      selfDraw: true,
    });
    expect(rRen.breakdown.find((b) => b.name === '人糊')).toBeUndefined();
  });

  it('搶槓 stacks with 門前清 on closed hand only, and 槓上槓 chain resets on discard', () => {
    const hand10: Tile[] = [
      suit('man', 1, 0),
      suit('man', 2, 0),
      suit('man', 3, 0),
      suit('pin', 4, 0),
      suit('pin', 5, 0),
      suit('pin', 6, 0),
      suit('sou', 7, 0),
      suit('sou', 8, 0),
      suit('sou', 9, 0),
      honor('E', 0),
    ];
    const closedRob = scoreHand({
      state: {
        ...stateWith([...hand10, suit('man', 5, 0), suit('man', 5, 1), suit('man', 5, 2)]),
        wall: [suit('pin', 9, 0)],
      },
      winner: 0,
      winningTile: honor('E', 1),
      selfDraw: false,
      robbingKong: true,
    });
    expect(closedRob.breakdown.find((b) => b.name === '搶槓')?.faan).toBe(1);
    expect(closedRob.breakdown.find((b) => b.name === '門前清')?.faan).toBe(1);

    const openRob = scoreHand({
      state: {
        ...emptyState(DEFAULT_RULES),
        hands: { 0: hand10, 1: [], 2: [], 3: [] },
        melds: {
          0: [
            {
              kind: 'peng',
              tiles: [suit('man', 5, 0), suit('man', 5, 1), suit('man', 5, 2)],
              from: 1,
            },
          ],
          1: [],
          2: [],
          3: [],
        },
        wall: [suit('pin', 9, 0)],
      },
      winner: 0,
      winningTile: honor('E', 1),
      selfDraw: false,
      robbingKong: true,
    });
    expect(openRob.breakdown.find((b) => b.name === '搶槓')?.faan).toBe(1);
    expect(openRob.breakdown.find((b) => b.name === '門前清')).toBeUndefined();

    // Verify engine discard resets gangReplacementCount from 1 -> 0 so a non-consecutive second
    // gang yields 槓上開花 (2) rather than 槓上槓 (9).
    const startGangState: GameState = {
      ...emptyState(DEFAULT_RULES),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: {
        0: [
          suit('man', 5, 0),
          suit('man', 5, 1),
          suit('man', 5, 2),
          suit('man', 5, 3),
          suit('pin', 1, 0),
          suit('pin', 2, 0),
          suit('pin', 3, 0),
          suit('sou', 4, 0),
          suit('sou', 5, 0),
          suit('sou', 6, 0),
          honor('E', 0),
          honor('E', 1),
          suit('man', 9, 0),
          suit('pin', 9, 0),
        ],
        1: [],
        2: [],
        3: [],
      },
      wall: [suit('sou', 1, 0), suit('sou', 2, 0)],
      deadWall: [suit('sou', 8, 0), suit('sou', 9, 0)],
    };
    const afterGang1 = reduce(
      startGangState,
      { t: 'declareGangConcealed', seat: 0, tile: suit('man', 5, 0) },
      1_700_000_000_000,
    ).state;
    expect(afterGang1.gangReplacementCount).toBe(1);
    const afterDiscard = reduce(
      afterGang1,
      { t: 'discard', seat: 0, tile: suit('pin', 9, 0) },
      1_700_000_001_000,
    ).state;
    expect(afterDiscard.gangReplacementCount).toBe(0);
  });

  it('never stacks 搶槓 (robbingKong) onto a self-draw win and forwards robbingKong to tenpaiWaitBreakdown ron waits only', () => {
    const winningTile = suit('man', 5, 0);
    const hand: Tile[] = [
      suit('man', 1, 0),
      suit('man', 1, 1),
      suit('man', 1, 2),
      suit('pin', 2, 0),
      suit('pin', 3, 0),
      suit('pin', 4, 0),
      suit('sou', 5, 0),
      suit('sou', 6, 0),
      suit('sou', 7, 0),
      suit('sou', 8, 0),
      suit('sou', 9, 0),
      honor('E', 0),
      honor('E', 1),
    ];
    const state: GameState = {
      ...stateWith(hand),
      discards: { 0: [suit('pin', 9, 0)], 1: [], 2: [], 3: [] },
      wall: [],
    };
    const selfDrawWithRob = scoreHand({
      state,
      winner: 0,
      winningTile,
      selfDraw: true,
      robbingKong: true,
    });
    expect(selfDrawWithRob.breakdown.find((b) => b.name === '自摸')?.faan).toBe(1);
    expect(selfDrawWithRob.breakdown.find((b) => b.name === '搶槓')).toBeUndefined();
    // Since robbingKong is ignored on self-draw, 海底撈月 still applies on an empty wall.
    expect(selfDrawWithRob.breakdown.find((b) => b.name === '海底撈月')?.faan).toBe(1);

    // tenpaiWaitBreakdown with robbingKong: true adds 搶槓 (+1) to ron waits only, never tsumo waits.
    const tenpaiState: GameState = {
      ...emptyState({ ...DEFAULT_RULES, faanMin: 3, extendedYaku: true }),
      dealer: 0,
      prevailingWind: 'E',
      hands: { 0: [], 1: [suit('man', 5, 0)], 2: [], 3: [] },
      melds: {
        0: [],
        1: [
          {
            kind: 'chi',
            tiles: [suit('man', 1, 0), suit('man', 2, 0), suit('man', 3, 0)],
            from: 0,
          },
          {
            kind: 'chi',
            tiles: [suit('pin', 4, 0), suit('pin', 5, 0), suit('pin', 6, 0)],
            from: 0,
          },
          {
            kind: 'chi',
            tiles: [suit('sou', 7, 0), suit('sou', 8, 0), suit('sou', 9, 0)],
            from: 0,
          },
          { kind: 'peng', tiles: [honor('E', 0), honor('E', 1), honor('E', 2)], from: 0 },
        ],
        2: [],
        3: [],
      },
      wall: [suit('pin', 9, 0)],
    };
    const baseWaits = tenpaiWaitBreakdown(tenpaiState, 1, { onLaterTurn: false });
    expect(baseWaits).toHaveLength(1);
    expect(baseWaits[0]!.ronFaan).toBe(2); // 全求人(1) + 圈風(1)
    expect(baseWaits[0]!.tsumoFaan).toBe(2); // 自摸(1) + 圈風(1)
    expect(baseWaits[0]!.meetsFaanMin).toBe(false);

    const robWaits = tenpaiWaitBreakdown(tenpaiState, 1, {
      onLaterTurn: false,
      robbingKong: true,
    });
    expect(robWaits).toHaveLength(1);
    expect(robWaits[0]!.ronFaan).toBe(3); // 搶槓(1) + 全求人(1) + 圈風(1)
    expect(robWaits[0]!.ronEntries.some((e) => e.name === '搶槓')).toBe(true);
    expect(robWaits[0]!.tsumoFaan).toBe(2);
    expect(robWaits[0]!.tsumoEntries.some((e) => e.name === '搶槓')).toBe(false);
    expect(robWaits[0]!.meetsFaanMin).toBe(true);
  });
});
