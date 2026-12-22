import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULES,
  type GameState,
  type Tile,
  classifyWaitShape,
  emptyState,
  getTurnCoachingHint,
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

const THREE_GROUPS: Tile[] = [
  s('man', 1),
  s('man', 2),
  s('man', 3),
  s('pin', 4),
  s('pin', 5),
  s('pin', 6),
  s('sou', 7),
  s('sou', 8),
  s('sou', 9),
];

describe('classifyWaitShape', () => {
  it('returns null when hand is not tenpai', () => {
    const notTenpai = [
      s('man', 1),
      s('man', 4),
      s('man', 7),
      s('pin', 2),
      s('pin', 5),
      s('pin', 8),
      s('sou', 3),
      s('sou', 6),
      s('sou', 9),
      h('E'),
      h('S'),
      h('W'),
      h('N'),
    ];
    expect(classifyWaitShape({ hand: notTenpai })).toBeNull();
  });

  it('classifies ryanmen (兩面), kanchan (嵌張), penchan (邊張), shanpon (雙碰), tanki (單釣), and multi (多面)', () => {
    // Ryanmen: 45s + 88p -> waits 3s, 6s
    const ryanmen = classifyWaitShape({
      hand: [...THREE_GROUPS, s('sou', 4), s('sou', 5), s('pin', 8, 0), s('pin', 8, 1)],
    });
    expect(ryanmen?.kind).toBe('ryanmen');
    expect(ryanmen?.chinese).toBe('兩面');
    expect(ryanmen?.waits).toHaveLength(2);

    // Kanchan: 24s + 88p -> waits 3s
    const kanchan = classifyWaitShape({
      hand: [...THREE_GROUPS, s('sou', 2), s('sou', 4), s('pin', 8, 0), s('pin', 8, 1)],
    });
    expect(kanchan?.kind).toBe('kanchan');
    expect(kanchan?.chinese).toBe('嵌張');
    expect(kanchan?.waits).toHaveLength(1);

    // Penchan (low 1-2 -> 3) and Penchan (high 8-9 -> 7)
    const penchanLow = classifyWaitShape({
      hand: [...THREE_GROUPS, s('sou', 1), s('sou', 2), s('pin', 8, 0), s('pin', 8, 1)],
    });
    expect(penchanLow?.kind).toBe('penchan');
    expect(penchanLow?.chinese).toBe('邊張');

    const penchanHigh = classifyWaitShape({
      hand: [
        s('man', 1),
        s('man', 2),
        s('man', 3),
        s('pin', 1),
        s('pin', 2),
        s('pin', 3),
        s('sou', 1),
        s('sou', 2),
        s('sou', 3),
        s('man', 8),
        s('man', 9),
        h('E', 0),
        h('E', 1),
      ],
    });
    expect(penchanHigh?.kind).toBe('penchan');

    // Shanpon: 22s + 88p -> waits 2s, 8p
    const shanpon = classifyWaitShape({
      hand: [...THREE_GROUPS, s('sou', 2, 0), s('sou', 2, 1), s('pin', 8, 0), s('pin', 8, 1)],
    });
    expect(shanpon?.kind).toBe('shanpon');
    expect(shanpon?.chinese).toBe('雙碰');
    expect(shanpon?.waits).toHaveLength(2);

    // Tanki: 4 groups + single 5s -> waits 5s
    const tanki = classifyWaitShape({
      hand: [...THREE_GROUPS, h('E', 0), h('E', 1), h('E', 2), s('sou', 5)],
    });
    expect(tanki?.kind).toBe('tanki');
    expect(tanki?.chinese).toBe('單釣');
    expect(tanki?.waits).toHaveLength(1);

    // Multi (sanmenchan 23456m -> waits 1m, 4m, 7m)
    const sanmenchan = classifyWaitShape({
      hand: [
        s('man', 2),
        s('man', 3),
        s('man', 4),
        s('man', 5),
        s('man', 6),
        s('pin', 1),
        s('pin', 2),
        s('pin', 3),
        s('sou', 7),
        s('sou', 8),
        s('sou', 9),
        h('E', 0),
        h('E', 1),
      ],
    });
    expect(sanmenchan?.kind).toBe('multi');
    expect(sanmenchan?.chinese).toBe('多面');
    expect(sanmenchan?.waits).toHaveLength(3);

    // Multi (2-way nobetan 2345m -> waits 2m, 5m as dual tanki, NOT ryanmen!)
    const nobetan = classifyWaitShape({
      hand: [
        s('man', 2),
        s('man', 3),
        s('man', 4),
        s('man', 5),
        s('pin', 1),
        s('pin', 2),
        s('pin', 3),
        s('pin', 7),
        s('pin', 8),
        s('pin', 9),
        s('sou', 4),
        s('sou', 5),
        s('sou', 6),
      ],
    });
    expect(nobetan?.kind).toBe('multi');
    expect(nobetan?.waits).toHaveLength(2);
  });

  it('classifies seven-pairs (七對子), thirteen-orphans (十三幺), and melded tenpai hands', () => {
    const sevenPairs = classifyWaitShape({
      hand: [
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
        s('sou', 9, 0),
        s('sou', 9, 1),
        h('E'),
      ],
    });
    expect(sevenPairs?.kind).toBe('seven-pairs');
    expect(sevenPairs?.chinese).toBe('七對子');

    const thirteenOrphans = classifyWaitShape({
      hand: [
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
        h('B'),
      ],
    });
    expect(thirteenOrphans?.kind).toBe('thirteen-orphans');
    expect(thirteenOrphans?.chinese).toBe('十三幺');
    expect(thirteenOrphans?.waits).toHaveLength(13);

    // Melded tenpai (1 exposed meld, 10 concealed tiles -> ryanmen)
    const melded = classifyWaitShape({
      hand: [
        s('man', 1),
        s('man', 2),
        s('man', 3),
        s('pin', 4),
        s('pin', 5),
        s('pin', 6),
        s('sou', 4),
        s('sou', 5),
        s('pin', 8, 0),
        s('pin', 8, 1),
      ],
      exposedMelds: 1,
    });
    expect(melded?.kind).toBe('ryanmen');
  });

  it('surfaces waitShape on getTurnCoachingHint when tenpai (both discard-to-tenpai and off-turn wait)', () => {
    const hand14 = [
      ...THREE_GROUPS,
      s('sou', 4),
      s('sou', 5),
      s('pin', 8, 0),
      s('pin', 8, 1),
      s('pin', 1),
    ];
    const turnState: GameState = {
      ...emptyState(DEFAULT_RULES),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: hand14, 1: [], 2: [], 3: [] },
      wall: [s('sou', 1)],
    };
    const hint = getTurnCoachingHint(turnState, 0);
    expect(hint.kind).toBe('tenpai');
    expect(hint.waitShape?.kind).toBe('ryanmen');

    const waitState: GameState = {
      ...turnState,
      turn: 2,
      hasDrawn: false,
      drewThisTurn: false,
      hands: { 0: hand14.slice(0, 13), 1: [], 2: [], 3: [] },
    };
    const waitHint = getTurnCoachingHint(waitState, 0);
    expect(waitHint.kind).toBe('wait');
    expect(waitHint.waitShape?.kind).toBe('ryanmen');
  });
});
