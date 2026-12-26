import {
  DEFAULT_RULES,
  type GameState,
  type Meld,
  type RuleConfig,
  type Tile,
  assessOpponentThreats,
  emptyState,
  faceKey,
} from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { dangerCtxFromView, dangers, detectFlushTell, flushSuit } from '../src/opponents.js';
import { publicViewOf, unseenCopies } from '../src/view.js';
import { tiles } from './table.js';

const sTile = (
  suit: 'man' | 'pin' | 'sou',
  rank: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9,
  copy: 0 | 1 | 2 | 3 = 0,
): Tile => ({ kind: 'suit', suit, rank, copy });

function stateForOpp(
  faanMin: RuleConfig['faanMin'],
  oppMelds: readonly Meld[],
  oppDiscards: readonly Tile[],
  wallRemaining = 24,
): GameState {
  return {
    ...emptyState({ ...DEFAULT_RULES, faanMin }),
    phase: 'turn',
    turn: 0,
    hasDrawn: true,
    drewThisTurn: true,
    hands: { 0: tiles('147m258p369sESWNF'), 1: [], 2: [], 3: [] },
    melds: { 0: [], 1: [...oppMelds], 2: [], 3: [] },
    discards: { 0: [], 1: [...oppDiscards], 2: [], 3: [] },
    wall: new Array(wallRemaining).fill(sTile('sou', 1, 3)),
  };
}

describe('opponents — unified flush-tell detection', () => {
  it('detects flush tells even at faanMin < 3 when an opponent exposes 2+ single-suit or suit+honor melds and discards other suits', () => {
    const manMelds: Meld[] = [
      { kind: 'chi', tiles: tiles('123m'), from: 0 },
      { kind: 'chi', tiles: tiles('789m'), from: 0 },
    ];
    const suitPlusHonorMelds: Meld[] = [
      { kind: 'chi', tiles: tiles('123p'), from: 0 },
      { kind: 'peng', tiles: tiles('ZZZ'), from: 2 },
    ];

    for (const faanMin of [0, 1, 3, 5] as const) {
      const manState = stateForOpp(faanMin, manMelds, tiles('2p5s8p9s'));
      const manPub = publicViewOf(manState, 0);
      expect(detectFlushTell(manPub, 1)).toEqual({
        suitIndex: 0,
        suit: 'man',
        visibleMelds: 2,
        discardedInSuit: 0,
        discardedOtherSuits: 4,
      });
      expect(flushSuit(manPub, 1)).toBe(0);

      // Danger on live 5m (flush suit) must be markedly higher than live 5p/5s (off-suit).
      const manDanger = dangers(manPub, unseenCopies(manPub));
      const d5m = manDanger[faceKey(sTile('man', 5))]!;
      const d5p = manDanger[faceKey(sTile('pin', 5))]!;
      const d5s = manDanger[faceKey(sTile('sou', 5))]!;
      expect(d5m).toBeGreaterThan(d5p * 2);
      expect(d5m).toBeGreaterThan(d5s * 2);

      // Suit + honor melds with 1 in-suit discard and heavy off-suit discards also signal a flush.
      const pinState = stateForOpp(faanMin, suitPlusHonorMelds, tiles('1p4m8s9m'));
      const pinPub = publicViewOf(pinState, 0);
      expect(detectFlushTell(pinPub, 1)).toEqual({
        suitIndex: 1,
        suit: 'pin',
        visibleMelds: 2,
        discardedInSuit: 1,
        discardedOtherSuits: 3,
      });
      expect(flushSuit(pinPub, 1)).toBe(1);
    }

    // 3 exposed melds in one suit at faanMin = 0 signal a flush even with minimal off-suit discards.
    const threeSouMelds: Meld[] = [
      { kind: 'chi', tiles: tiles('123s'), from: 0 },
      { kind: 'chi', tiles: tiles('456s'), from: 0 },
      { kind: 'peng', tiles: tiles('999s'), from: 2 },
    ];
    const souPub = publicViewOf(stateForOpp(0, threeSouMelds, tiles('2m')), 0);
    expect(detectFlushTell(souPub, 1)?.suit).toBe('sou');
    expect(flushSuit(souPub, 1)).toBe(2);
  });

  it('excludes redacted concealed gangs (tiles: []) from meld count and suit purity', () => {
    // 1 exposed man meld + 1 concealed gang (redacted to tiles: [] by publicViewOf):
    // must NOT miscount as 2 visible melds or falsely flag a man flush at any faanMin.
    const oneExposedPlusConcealed: Meld[] = [
      { kind: 'chi', tiles: tiles('123m'), from: 0 },
      { kind: 'gang-concealed', tiles: tiles('5555p') },
    ];
    for (const faanMin of [0, 1, 3, 5] as const) {
      const pub = publicViewOf(stateForOpp(faanMin, oneExposedPlusConcealed, tiles('1p3p7p9s')), 0);
      expect(pub.melds[1][1]?.tiles).toEqual([]);
      expect(detectFlushTell(pub, 1)).toBeNull();
      expect(flushSuit(pub, 1)).toBeNull();

      // Without a flush tell, 5m and 5s (both live middle tiles with identical live copies and no suji/genbutsu) carry equal danger.
      const live = new Uint8Array(34).fill(4);
      const d = dangers(pub, live);
      expect(d[faceKey(sTile('man', 5))]).toBeCloseTo(d[faceKey(sTile('sou', 5))]!, 8);
    }

    // Two concealed gangs alone must never trigger a flush tell.
    const twoConcealed: Meld[] = [
      { kind: 'gang-concealed', tiles: tiles('1111m') },
      { kind: 'gang-concealed', tiles: tiles('9999m') },
    ];
    const twoConcealedPub = publicViewOf(stateForOpp(3, twoConcealed, tiles('2p5s8p')), 0);
    expect(detectFlushTell(twoConcealedPub, 1)).toBeNull();

    // 2 visible man melds + 1 redacted concealed gang still preserves the valid man flush tell,
    // regardless of what hidden suit sits inside the opponent's concealed gang (fog-of-war safe).
    const hiddenPinPub = publicViewOf(
      stateForOpp(
        3,
        [
          { kind: 'chi', tiles: tiles('123m'), from: 0 },
          { kind: 'chi', tiles: tiles('789m'), from: 0 },
          { kind: 'gang-concealed', tiles: tiles('5555p') },
        ],
        tiles('2p5s8p'),
      ),
      0,
    );
    const hiddenManPub = publicViewOf(
      stateForOpp(
        3,
        [
          { kind: 'chi', tiles: tiles('123m'), from: 0 },
          { kind: 'chi', tiles: tiles('789m'), from: 0 },
          { kind: 'gang-concealed', tiles: tiles('5555m') },
        ],
        tiles('2p5s8p'),
      ),
      0,
    );
    expect(detectFlushTell(hiddenPinPub, 1)).toEqual({
      suitIndex: 0,
      suit: 'man',
      visibleMelds: 2,
      discardedInSuit: 0,
      discardedOtherSuits: 3,
    });
    expect(detectFlushTell(hiddenPinPub, 1)).toEqual(detectFlushTell(hiddenManPub, 1));
    expect(dangers(hiddenPinPub, unseenCopies(hiddenPinPub))).toEqual(
      dangers(hiddenManPub, unseenCopies(hiddenManPub)),
    );
  });

  it('checks opponent discards in the target suit (matching danger.ts:144-160)', () => {
    const twoManMelds: Meld[] = [
      { kind: 'chi', tiles: tiles('123m'), from: 0 },
      { kind: 'chi', tiles: tiles('789m'), from: 0 },
    ];

    // 3+ discards in the candidate suit cancel the flush tell at EVERY faanMin (matching danger.ts <= 2).
    for (const faanMin of [0, 1, 3, 5] as const) {
      const pub = publicViewOf(stateForOpp(faanMin, twoManMelds, tiles('2m4m6m2p5s8p')), 0);
      expect(detectFlushTell(pub, 1)).toBeNull();
      expect(flushSuit(pub, 1)).toBeNull();
      const threats = assessOpponentThreats(dangerCtxFromView(pub));
      expect(threats.find((t) => t.seat === 1)?.flushSuit).toBeNull();
    }

    // At faanMin >= 3, <= 2 discards in the target suit still triggers the flush tell (exact parity with danger.ts).
    const twoInSuitFaan3 = publicViewOf(stateForOpp(3, twoManMelds, tiles('1m9m2p')), 0);
    expect(detectFlushTell(twoInSuitFaan3, 1)?.suit).toBe('man');
    expect(
      assessOpponentThreats(dangerCtxFromView(twoInSuitFaan3)).find((t) => t.seat === 1)?.flushSuit,
    ).toBe('man');

    // At faanMin < 3 with only 2 visible melds, 2 in-suit discards and barely any off-suit discards
    // do NOT falsely fire a flush tell, whereas heavy off-suit discards (4+) DO confirm it.
    const weakLowFaan = publicViewOf(stateForOpp(0, twoManMelds, tiles('2m5m3p')), 0);
    expect(detectFlushTell(weakLowFaan, 1)).toBeNull();

    const heavyOffSuitLowFaan = publicViewOf(stateForOpp(0, twoManMelds, tiles('1m9m2p4s7p8s')), 0);
    expect(detectFlushTell(heavyOffSuitLowFaan, 1)?.suit).toBe('man');
  });

  it('ignores honor-only and multi-suit meld combinations', () => {
    const honorOnly: Meld[] = [
      { kind: 'peng', tiles: tiles('ZZZ'), from: 0 },
      { kind: 'peng', tiles: tiles('EEE'), from: 2 },
    ];
    const mixedSuits: Meld[] = [
      { kind: 'chi', tiles: tiles('123m'), from: 0 },
      { kind: 'chi', tiles: tiles('456p'), from: 0 },
    ];
    expect(
      detectFlushTell(publicViewOf(stateForOpp(3, honorOnly, tiles('2p5s8p')), 0), 1),
    ).toBeNull();
    expect(
      detectFlushTell(publicViewOf(stateForOpp(3, mixedSuits, tiles('2s5s8s')), 0), 1),
    ).toBeNull();
  });
});
