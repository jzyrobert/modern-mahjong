import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULES,
  emptyState,
  type GameState,
  getRulePreset,
  getTurnCoachingHint,
  gradeTenpaiHand,
  parseHandNotation,
  RULE_PRESETS,
  reduce,
  sameFace,
  type Tile,
} from '../src/index.js';

const s = (
  suit: 'man' | 'pin' | 'sou',
  rank: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9,
  copy: 0 | 1 | 2 | 3 = 0,
): Tile => ({ kind: 'suit', suit, rank, copy });

describe('RULE_PRESETS', () => {
  it('defines all four canonical HK presets and every preset passes setRules validation', () => {
    const ids = RULE_PRESETS.map((p) => p.id);
    expect(ids).toEqual(['casual', 'classic-3faan', 'competitive-east', 'full-4wind-hk']);
    expect(new Set(ids).size).toBe(RULE_PRESETS.length);

    for (const preset of RULE_PRESETS) {
      expect(preset.name.length).toBeGreaterThan(0);
      expect(preset.description.length).toBeGreaterThan(0);
      expect(getRulePreset(preset.id)).toBe(preset);

      const { state } = reduce(emptyState(DEFAULT_RULES), {
        t: 'setRules',
        rules: preset.rules,
      });
      for (const [k, v] of Object.entries(preset.rules)) {
        expect(state.rules[k as keyof typeof state.rules]).toBe(v);
      }
    }

    const comp = getRulePreset('competitive-east');
    expect(comp.rules.matchLength).toBe('east');
    expect(comp.rules.payoutMode).toBe('hk-exponential');
    expect(comp.rules.extendedYaku).toBe(true);

    const full = getRulePreset('full-4wind-hk');
    expect(full.rules.matchLength).toBe('full');
    expect(full.rules.faanMax).toBe(13);
  });
});

describe('getTurnCoachingHint', () => {
  function baseTurn(hand: Tile[], overrides?: Partial<GameState>): GameState {
    return {
      ...emptyState(DEFAULT_RULES),
      phase: 'turn',
      turn: 0,
      hasDrawn: true,
      drewThisTurn: true,
      hands: { 0: hand, 1: [], 2: [], 3: [] },
      wall: new Array(30).fill(s('sou', 1)),
      discards: { 0: [s('man', 9, 3)], 1: [], 2: [], 3: [] },
      ...overrides,
    };
  }

  it('recommends tsumo when holding a winning self-draw meeting faanMin', () => {
    // 123m 456p 789s 345s 88p -> 自摸 (1) + 門前清 (1) + 平和 (1) = 3 faan!
    const winningHand = [
      s('man', 1),
      s('man', 2),
      s('man', 3),
      s('pin', 4),
      s('pin', 5),
      s('pin', 6),
      s('sou', 7),
      s('sou', 8),
      s('sou', 9),
      s('sou', 4),
      s('sou', 5),
      s('pin', 8, 0),
      s('pin', 8, 1),
      s('sou', 3), // drawn winning tile
    ];
    const hint = getTurnCoachingHint(baseTurn(winningHand), 0);
    expect(hint.kind).toBe('tsumo');
    expect(hint.selfDrawFaan).toBeGreaterThan(0);
    expect(hint.summary).toContain(`${hint.selfDrawFaan} faan`);
    expect(hint.shanten).toBe(-1);
    expect(hint.recommendedTiles).toHaveLength(1);
    expect(sameFace(hint.recommendedTiles[0]!, s('sou', 3))).toBe(true);
    expect(hint.summary).toContain('Tsumo');

    // If faanMin is raised to 5, tsumo is illegal so hint must fall back to discard/tenpai.
    const highMinHint = getTurnCoachingHint(
      baseTurn(winningHand, { rules: { ...DEFAULT_RULES, faanMin: 5 } }),
      0,
    );
    expect(highMinHint.kind).not.toBe('tsumo');
  });

  it('discounts the recommended discard tile in getTurnCoachingHint tenpai preview waits', () => {
    // Forced discard from a below-faanMin winning shape: 123m 456p 789s 345s 88p under faanMin: 5.
    // All 3 other copies of 3s are already discarded, so discarding 3s leaves 0 live copies of 3s
    // (only 6s x4 remain live -> total ukeire = 4, NOT 5 with a phantom +1 copy of 3s).
    const hand = [
      s('man', 1, 0),
      s('man', 2, 0),
      s('man', 3, 0),
      s('pin', 4, 0),
      s('pin', 5, 0),
      s('pin', 6, 0),
      s('sou', 7, 0),
      s('sou', 8, 0),
      s('sou', 9, 0),
      s('sou', 3, 0),
      s('sou', 4, 0),
      s('sou', 5, 0),
      s('pin', 8, 0),
      s('pin', 8, 1),
    ];
    const state = baseTurn(hand, {
      rules: { ...DEFAULT_RULES, faanMin: 5 },
      drewThisTurn: false,
      discards: {
        0: [s('sou', 3, 1)],
        1: [s('sou', 3, 2)],
        2: [s('sou', 3, 3)],
        3: [],
      },
    });
    const hint = getTurnCoachingHint(state, 0);
    expect(hint.kind).toBe('tenpai');
    // Sum of preview wait remainingCopies must exactly match hint.ukeire (no phantom +1 copy).
    const sumWaits = hint.waits.reduce((acc, w) => acc + w.remainingCopies, 0);
    expect(sumWaits).toBe(hint.ukeire);
    // If 3s is chosen, 3s must have 0 remaining copies because all 4 copies are accounted for.
    if (hint.recommendedTiles.some((t) => sameFace(t, s('sou', 3)))) {
      const wait3s = hint.waits.find((w) => sameFace(w.face, s('sou', 3)));
      expect(wait3s?.remainingCopies ?? 0).toBe(0);
    }
  });

  it('recommends tenpai discard with sorted wait breakdown when 1 tile away from tenpai', () => {
    const hand = [
      s('man', 1),
      s('man', 2),
      s('man', 3),
      s('pin', 4),
      s('pin', 5),
      s('pin', 6),
      s('sou', 7),
      s('sou', 8),
      s('sou', 9),
      s('sou', 4),
      s('sou', 5),
      s('pin', 8, 0),
      s('pin', 8, 1),
      s('pin', 1),
    ];
    const hint = getTurnCoachingHint(baseTurn(hand), 0);
    expect(hint.kind).toBe('tenpai');
    expect(hint.shanten).toBe(0);
    expect(hint.ukeire).toBe(8);
    expect(hint.recommendedTiles.some((t) => sameFace(t, s('pin', 1)))).toBe(true);
    expect(hint.waits).toHaveLength(2);
    expect(hint.waits.every((w) => w.tsumoFaan >= 3)).toBe(true);
  });

  it('returns discard hint for 1+-shanten hands and wait hint off-turn', () => {
    // 1-shanten hand
    const oneShanten14 = [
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
      s('man', 7),
      s('man', 8),
      s('sou', 1),
      s('pin', 9),
    ];
    const discardHint = getTurnCoachingHint(baseTurn(oneShanten14), 0);
    expect(discardHint.kind).toBe('discard');
    expect(discardHint.shanten).toBe(1);
    expect(discardHint.recommendedTiles.length).toBeGreaterThanOrEqual(1);
    expect(discardHint.ukeire).toBeGreaterThan(0);

    // Off-turn tenpai wait hint
    const tenpai13 = [
      s('man', 1),
      s('man', 2),
      s('man', 3),
      s('pin', 4),
      s('pin', 5),
      s('pin', 6),
      s('sou', 7),
      s('sou', 8),
      s('sou', 9),
      s('sou', 4),
      s('sou', 5),
      s('pin', 8, 0),
      s('pin', 8, 1),
    ];
    const waitHint = getTurnCoachingHint(
      baseTurn(tenpai13, { turn: 2, hasDrawn: false, drewThisTurn: false }),
      0,
    );
    expect(waitHint.kind).toBe('wait');
    expect(waitHint.shanten).toBe(0);
    expect(waitHint.waits).toHaveLength(2);
    expect(waitHint.ukeire).toBe(8);
    expect(waitHint.tenpaiGrade?.grade).toBe('strong');
    expect(waitHint.tenpaiGrade?.scorableLiveCopies).toBe(8);
  });
});

describe('gradeTenpaiHand', () => {
  function mustParse(notation: string) {
    const res = parseHandNotation(notation);
    if (!res.ok) throw new Error(res.error.message);
    return res;
  }

  it('classifies elite, strong, playable, weak, and dead tenpai hands accurately and returns null off-tenpai', () => {
    // Non-tenpai -> null.
    const nonTenpai = mustParse('123m 456p 789s 45s 8p 1p');
    expect(gradeTenpaiHand({ concealed: nonTenpai.concealed })).toBeNull();

    // Elite: 3-way sanmenchan 23456s + 123m 456p 88p -> 11 live copies (1s:4, 4s:3, 7s:4).
    const sanmenchan = mustParse('123m 456p 23456s 88p');
    const elite = gradeTenpaiHand({ concealed: sanmenchan.concealed });
    expect(elite?.grade).toBe('elite');
    expect(elite?.scorableLiveCopies).toBe(11);
    expect(elite?.waitShape?.kind).toBe('multi');
    expect(elite?.reasons).toContain('multi-way-wait');

    // Strong: 8-copy ryanmen 45s.
    const ryanmen = mustParse('123m 456p 789s 45s 88p');
    const strong = gradeTenpaiHand({ concealed: ryanmen.concealed });
    expect(strong?.grade).toBe('strong');
    expect(strong?.scorableLiveCopies).toBe(8);
    expect(strong?.reasons).toContain('wide-wait');

    // Strong via high faan (>= 5) even with 3 live copies: pure full flush tanki (清一色 7+ faan).
    const flushTanki = mustParse('123456789m 222m 5m');
    const strongHighFaan = gradeTenpaiHand({
      concealed: flushTanki.concealed,
      rules: { faanMin: 3 },
    });
    expect(strongHighFaan?.grade).toBe('strong');
    expect(strongHighFaan?.maxFaan).toBeGreaterThanOrEqual(7);
    expect(strongHighFaan?.reasons).toContain('high-faan');

    // Playable: 4-copy kanchan wait (35m -> 4m).
    const kanchan = mustParse('123p 789p 456s 88s 35m');
    const playable = gradeTenpaiHand({ concealed: kanchan.concealed, rules: { faanMin: 0 } });
    expect(playable?.grade).toBe('playable');
    expect(playable?.scorableLiveCopies).toBe(4);
    expect(playable?.reasons).toContain('narrow-wait');

    // Weak: 2 live copies remaining on kanchan wait (2x 4m already visible).
    const weak = gradeTenpaiHand({
      concealed: kanchan.concealed,
      rules: { faanMin: 0 },
      visible: [s('man', 4, 0), s('man', 4, 1)],
    });
    expect(weak?.grade).toBe('weak');
    expect(weak?.scorableLiveCopies).toBe(2);
    expect(weak?.reasons).toContain('narrow-wait');

    // Dead (0 live copies): all 4 copies of 4m visible.
    const deadNoCopies = gradeTenpaiHand({
      concealed: kanchan.concealed,
      rules: { faanMin: 0 },
      visible: [s('man', 4, 0), s('man', 4, 1), s('man', 4, 2), s('man', 4, 3)],
    });
    expect(deadNoCopies?.grade).toBe('dead');
    expect(deadNoCopies?.totalLiveCopies).toBe(0);
    expect(deadNoCopies?.minScorableFaan).toBeNull();
    expect(deadNoCopies?.reasons).toContain('no-live-waits');

    // Dead (below faanMin): open low-faan hand under faanMin: 3.
    const openLow = mustParse('456p 789s 45s 88p [123m]');
    const deadBelowMin = gradeTenpaiHand({
      concealed: openLow.concealed,
      melds: openLow.melds,
      rules: { faanMin: 3 },
    });
    expect(deadBelowMin?.grade).toBe('dead');
    expect(deadBelowMin?.totalLiveCopies).toBe(8);
    expect(deadBelowMin?.scorableLiveCopies).toBe(0);
    expect(deadBelowMin?.minScorableFaan).toBeNull();
    expect(deadBelowMin?.reasons).toContain('below-faan-min');

    // Regression: standalone synthetic filler discard must exclude wait faces (e.g. 2m / 1m waits).
    const lowKanchan = mustParse('13m 456p 789s 55p EEE');
    const lowKanchanGrade = gradeTenpaiHand({
      concealed: lowKanchan.concealed,
      rules: { faanMin: 0 },
    });
    expect(lowKanchanGrade?.totalLiveCopies).toBe(4);
    expect(lowKanchanGrade?.scorableLiveCopies).toBe(4);
    expect(lowKanchanGrade?.grade).toBe('playable');

    const lowRyanmen = mustParse('23m 456p 789s 55p EEE');
    const lowRyanmenGrade = gradeTenpaiHand({
      concealed: lowRyanmen.concealed,
      rules: { faanMin: 0 },
    });
    expect(lowRyanmenGrade?.totalLiveCopies).toBe(8);
    expect(lowRyanmenGrade?.scorableLiveCopies).toBe(8);
    expect(lowRyanmenGrade?.grade).toBe('strong');
  });

  it('honors situational bonuses (lastTile, gangReplacementCount, robbingKong, blessing) without spurious 天糊', () => {
    // Open 0-faan ryanmen hand (ron=0, tsumo=1) under faanMin: 3 -> dead without bonuses.
    const openLow = mustParse('456p 789s 45s 88p [123m]');
    expect(
      gradeTenpaiHand({
        concealed: openLow.concealed,
        melds: openLow.melds,
        rules: { faanMin: 3 },
      })?.grade,
    ).toBe('dead');

    // Kong replacement (+2 槓上開花) lifts open 平和 (1/2 faan) to 4 faan tsumo -> strong (8 scorable live copies).
    const kongGrade = gradeTenpaiHand({
      concealed: openLow.concealed,
      melds: openLow.melds,
      rules: { faanMin: 3 },
      gangReplacementCount: 1,
    });
    expect(kongGrade?.grade).toBe('strong');
    expect(kongGrade?.scorableLiveCopies).toBe(8);
    expect(kongGrade?.minScorableFaan).toBe(4);
    expect(kongGrade?.maxFaan).toBe(4);

    // Double kong (+9 槓上槓) brings tsumo to 11 faan -> high-faan strong.
    const doubleKongGrade = gradeTenpaiHand({
      concealed: openLow.concealed,
      melds: openLow.melds,
      rules: { faanMin: 3 },
      gangReplacementCount: 2,
    });
    expect(doubleKongGrade?.grade).toBe('strong');
    expect(doubleKongGrade?.maxFaan).toBe(11);
    expect(doubleKongGrade?.reasons).toContain('high-faan');

    // Last tile (+1 海底撈月) lifts an open 1/2-faan hand to 3 faan under faanMin: 3.
    const openDragon = mustParse('456p 789s 45s 88p [CCC]');
    expect(
      gradeTenpaiHand({
        concealed: openDragon.concealed,
        melds: openDragon.melds,
        rules: { faanMin: 3 },
      })?.grade,
    ).toBe('dead');
    const lastTileOpenGrade = gradeTenpaiHand({
      concealed: openDragon.concealed,
      melds: openDragon.melds,
      rules: { faanMin: 3 },
      lastTile: true,
    });
    expect(lastTileOpenGrade?.grade).toBe('strong');
    expect(lastTileOpenGrade?.maxFaan).toBe(3);
    expect(lastTileOpenGrade?.minScorableFaan).toBe(3);

    // Last tile on a concealed hand adds +1 海底撈月 without spuriously triggering 天糊 (maxFaan = 4, not 13+).
    const closedPinfu = mustParse('123m 456p 789s 45s 88p');
    const lastTileClosedGrade = gradeTenpaiHand({
      concealed: closedPinfu.concealed,
      rules: { faanMin: 3 },
      lastTile: true,
    });
    expect(lastTileClosedGrade?.grade).toBe('strong');
    expect(lastTileClosedGrade?.maxFaan).toBe(4);
    expect(lastTileClosedGrade?.minScorableFaan).toBe(3);

    // Robbing kong (+1 搶槓) lifts a 4-meld tanki hand from 2 faan to 3 faan on ron.
    const fourMelds = mustParse('[123m][456p][789s][EEE] 5m');
    expect(
      gradeTenpaiHand({
        concealed: fourMelds.concealed,
        melds: fourMelds.melds,
        seatWind: 'S',
        prevailingWind: 'E',
        rules: { faanMin: 3, extendedYaku: true },
      })?.grade,
    ).toBe('dead');
    const robGrade = gradeTenpaiHand({
      concealed: fourMelds.concealed,
      melds: fourMelds.melds,
      seatWind: 'S',
      prevailingWind: 'E',
      rules: { faanMin: 3, extendedYaku: true },
      robbingKong: true,
    });
    expect(robGrade?.grade).toBe('playable');
    expect(robGrade?.scorableLiveCopies).toBe(3);
    expect(robGrade?.minScorableFaan).toBe(3);

    // Opening blessings (heaven/earth/man) lift a low-faan concealed hand above faanMin: 5.
    expect(
      gradeTenpaiHand({ concealed: closedPinfu.concealed, rules: { faanMin: 5 } })?.grade,
    ).toBe('dead');
    const heavenGrade = gradeTenpaiHand({
      concealed: closedPinfu.concealed,
      seatWind: 'E',
      rules: { faanMin: 5 },
      blessing: 'heaven',
    });
    expect(heavenGrade?.grade).toBe('strong');
    expect(heavenGrade?.maxFaan).toBeGreaterThanOrEqual(13);

    const earthGrade = gradeTenpaiHand({
      concealed: closedPinfu.concealed,
      seatWind: 'S',
      rules: { faanMin: 5 },
      blessing: 'earth',
    });
    expect(earthGrade?.grade).toBe('strong');
    expect(earthGrade?.maxFaan).toBeGreaterThanOrEqual(13);
  });
});
