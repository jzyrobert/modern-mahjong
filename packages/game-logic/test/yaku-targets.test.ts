import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULES,
  type GameState,
  type Tile,
  emptyState,
  getTurnCoachingHint,
  suggestYakuTargets,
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

function stateFor(hand: Tile[], overrides?: Partial<GameState>): GameState {
  return {
    ...emptyState(DEFAULT_RULES),
    phase: 'turn',
    turn: 0,
    hasDrawn: true,
    drewThisTurn: true,
    hands: { 0: hand, 1: [], 2: [], 3: [] },
    wall: new Array(30).fill(s('sou', 1, 3)),
    deadWall: new Array(14).fill(s('pin', 9, 3)),
    ...overrides,
  };
}

describe('suggestYakuTargets & getTurnCoachingHint.yakuTargets', () => {
  it('returns [] on an empty hand with no melds', () => {
    expect(suggestYakuTargets(emptyState(DEFAULT_RULES), 0)).toEqual([]);
  });

  it('recommends 清一色 for pure single-suit hands and 混一色 for suit+honor hands', () => {
    const fullFlushHand = [
      s('man', 1),
      s('man', 2),
      s('man', 3),
      s('man', 4),
      s('man', 5),
      s('man', 6),
      s('man', 7),
      s('man', 8),
      s('man', 9),
      s('man', 2, 1),
      s('man', 3, 1),
      s('man', 5, 1),
      s('man', 5, 2),
      s('man', 7, 1),
    ];
    const fullTargets = suggestYakuTargets(
      stateFor(fullFlushHand, { rules: { ...DEFAULT_RULES, faanMin: 3 } }),
      0,
    );
    expect(fullTargets.length).toBeGreaterThanOrEqual(1);
    expect(fullTargets.length).toBeLessThanOrEqual(3);
    expect(fullTargets[0]?.id).toBe('full-flush');
    expect(fullTargets[0]?.nameZh).toBe('清一色');
    expect(fullTargets[0]?.targetFaan).toBe(7);
    expect(fullTargets[0]?.tilesNeeded).toBe(0);
    expect(fullTargets[0]?.progressPct).toBe(100);
    expect(fullTargets[0]?.fitsOpenMelds).toBe(true);
    // Should not clutter a 100% pure full flush with half-flush.
    expect(fullTargets.some((t) => t.id === 'half-flush')).toBe(false);

    const halfFlushHand = [
      s('pin', 1),
      s('pin', 2),
      s('pin', 3),
      s('pin', 4),
      s('pin', 5),
      s('pin', 6),
      s('pin', 7),
      s('pin', 8),
      s('pin', 9),
      h('Z', 0),
      h('Z', 1),
      h('Z', 2),
      h('E', 0),
      s('sou', 5),
    ];
    const halfTargets = suggestYakuTargets(
      stateFor(halfFlushHand, { rules: { ...DEFAULT_RULES, faanMin: 3 } }),
      0,
    );
    expect(halfTargets.some((t) => t.id === 'half-flush')).toBe(true);
    const hf = halfTargets.find((t) => t.id === 'half-flush')!;
    expect(hf.nameZh).toBe('混一色');
    expect(hf.targetFaan).toBe(3);
    expect(hf.tilesNeeded).toBe(1);
    expect(halfTargets.some((t) => t.id === 'yakuhai')).toBe(true);
  });

  it('recommends 對對和 for triplet-heavy hands and excludes it when an exposed chi exists', () => {
    const tripHand = [
      s('man', 2, 0),
      s('man', 2, 1),
      s('man', 2, 2),
      s('pin', 5, 0),
      s('pin', 5, 1),
      s('pin', 5, 2),
      s('sou', 8, 0),
      s('sou', 8, 1),
      h('W', 0),
      h('W', 1),
      s('man', 9),
    ];
    const openPengState = stateFor(tripHand, {
      rules: { ...DEFAULT_RULES, faanMin: 3 },
      melds: {
        0: [{ kind: 'peng', tiles: [s('sou', 1, 0), s('sou', 1, 1), s('sou', 1, 2)], from: 2 }],
        1: [],
        2: [],
        3: [],
      },
    });
    const targetsWithPeng = suggestYakuTargets(openPengState, 0);
    expect(targetsWithPeng[0]?.id).toBe('all-triplets');
    expect(targetsWithPeng[0]?.tilesNeeded).toBe(1);
    expect(targetsWithPeng[0]?.fitsOpenMelds).toBe(true);

    // Same concealed tiles with an exposed chi -> 對對和 MUST NOT be recommended!
    const openChiState = stateFor(tripHand, {
      rules: { ...DEFAULT_RULES, faanMin: 3 },
      melds: {
        0: [{ kind: 'chi', tiles: [s('sou', 1), s('sou', 2), s('sou', 3)], from: 3 }],
        1: [],
        2: [],
        3: [],
      },
    });
    const targetsWithChi = suggestYakuTargets(openChiState, 0);
    expect(targetsWithChi.some((t) => t.id === 'all-triplets')).toBe(false);
  });

  it('recommends 七對子 and 十三幺 only when closed and enabled by rules', () => {
    const sevenPairsHand = [
      s('man', 1, 0),
      s('man', 1, 1),
      s('man', 5, 0),
      s('man', 5, 1),
      s('pin', 2, 0),
      s('pin', 2, 1),
      s('pin', 8, 0),
      s('pin', 8, 1),
      s('sou', 3, 0),
      s('sou', 3, 1),
      h('W', 0),
      h('W', 1),
      s('sou', 9),
      h('N'),
    ];
    const spEnabled = suggestYakuTargets(
      stateFor(sevenPairsHand, {
        rules: { ...DEFAULT_RULES, faanMin: 3, allowSevenPairs: true },
      }),
      0,
    );
    expect(spEnabled[0]?.id).toBe('seven-pairs');
    expect(spEnabled[0]?.targetFaan).toBe(4);
    expect(spEnabled[0]?.tilesNeeded).toBe(1);

    const spDisabled = suggestYakuTargets(
      stateFor(sevenPairsHand, {
        rules: { ...DEFAULT_RULES, allowSevenPairs: false },
      }),
      0,
    );
    expect(spDisabled.some((t) => t.id === 'seven-pairs')).toBe(false);

    const orphanHand = [
      s('man', 1),
      s('man', 9),
      s('pin', 1),
      s('pin', 9),
      s('sou', 1),
      s('sou', 9),
      h('E'),
      h('S'),
      h('W'),
      h('N'),
      h('Z'),
      h('F'),
      h('B', 0),
      s('pin', 5),
    ];
    const toTargets = suggestYakuTargets(
      stateFor(orphanHand, {
        rules: { ...DEFAULT_RULES, faanMin: 3, allowThirteenOrphans: true },
      }),
      0,
    );
    expect(toTargets[0]?.id).toBe('thirteen-orphans');
    expect(toTargets[0]?.targetFaan).toBe(13);
    expect(toTargets[0]?.tilesNeeded).toBe(1);
    expect(toTargets.some((t) => t.id === 'mixed-outside')).toBe(true);
  });

  it('detects double-wind yakuhai (2 faan) and extendedYaku targets (一條龍, 三暗刻)', () => {
    // Dealer seat 0 in East round holding East triplet -> 2 faan wind yakuhai!
    const doubleWindHand = [
      h('E', 0),
      h('E', 1),
      h('E', 2),
      s('man', 1),
      s('man', 2),
      s('man', 3),
      s('man', 4),
      s('man', 5),
      s('man', 6),
      s('man', 7),
      s('man', 8),
      s('pin', 4),
      s('sou', 7),
      s('sou', 8),
    ];
    const extTargets = suggestYakuTargets(
      stateFor(doubleWindHand, {
        dealer: 0,
        prevailingWind: 'E',
        rules: { ...DEFAULT_RULES, extendedYaku: true },
      }),
      0,
    );
    const yakuhai = extTargets.find((t) => t.id === 'yakuhai');
    expect(yakuhai?.targetFaan).toBe(2);
    expect(yakuhai?.tilesNeeded).toBe(0);
    expect(yakuhai?.progressPct).toBe(100);
    const straight = extTargets.find((t) => t.id === 'pure-straight');
    expect(straight?.nameZh).toBe('一條龍');
    expect(straight?.tilesNeeded).toBe(1);

    // When extendedYaku is false, 一條龍 & 三暗刻 must not appear.
    const stdTargets = suggestYakuTargets(
      stateFor(doubleWindHand, {
        dealer: 0,
        prevailingWind: 'E',
        rules: { ...DEFAULT_RULES, extendedYaku: false },
      }),
      0,
    );
    expect(stdTargets.some((t) => t.id === 'pure-straight')).toBe(false);

    // 三暗刻 (3 concealed triplets) with extendedYaku: true.
    const threeConcealedHand = [
      s('man', 2, 0),
      s('man', 2, 1),
      s('man', 2, 2),
      s('pin', 5, 0),
      s('pin', 5, 1),
      s('pin', 5, 2),
      s('sou', 8, 0),
      s('sou', 8, 1),
      s('sou', 8, 2),
      s('man', 4),
      s('man', 5),
      s('pin', 9, 0),
      s('pin', 9, 1),
      s('sou', 1),
    ];
    const sanankou = suggestYakuTargets(
      stateFor(threeConcealedHand, {
        rules: { ...DEFAULT_RULES, extendedYaku: true },
      }),
      0,
    );
    expect(sanankou.some((t) => t.id === 'three-concealed-triplets')).toBe(true);
    const s3 = sanankou.find((t) => t.id === 'three-concealed-triplets')!;
    expect(s3.tilesNeeded).toBe(0);
    expect(s3.progressPct).toBe(100);
  });

  it('attaches yakuTargets to getTurnCoachingHint while omitting it on resolved/empty states', () => {
    const hand = [
      s('man', 1),
      s('man', 2),
      s('man', 3),
      s('man', 4),
      s('man', 5),
      s('man', 6),
      s('man', 7),
      s('man', 8),
      s('man', 9),
      s('man', 4, 1),
      s('man', 5, 1),
      h('Z', 0),
      h('Z', 1),
      s('pin', 9),
    ];
    const hint = getTurnCoachingHint(
      stateFor(hand, { rules: { ...DEFAULT_RULES, faanMin: 3 } }),
      0,
    );
    expect(hint.kind).toBe('tenpai');
    expect(hint.yakuTargets).toBeDefined();
    expect(hint.yakuTargets!.length).toBeGreaterThanOrEqual(1);
    expect(hint.yakuTargets!.some((t) => t.id === 'half-flush')).toBe(true);

    const resolvedHint = getTurnCoachingHint(stateFor(hand, { phase: 'resolved' }), 0);
    expect(resolvedHint.yakuTargets).toBeUndefined();
  });
});
