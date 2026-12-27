import { describe, expect, it } from 'vitest';
import {
  analyzeOpeningHand,
  buildScoringRulePlaygroundPreset,
  type CustomHandInput,
  evaluateCustomHand,
  findScoringRule,
  parseHandNotation,
  rankDiscards,
  SCORING_RULES,
  sameFace,
  suggestHandUpgrades,
  tileLabel,
} from '../src/index.js';
import { countHandEvaluations } from './count-hand-evaluations.js';

function mustParse(notation: string) {
  const res = parseHandNotation(notation);
  if (!res.ok) throw new Error(`parse failed: ${res.error.message}`);
  return res;
}

describe('evaluateCustomHand — Hand Calculator / Scoring Sandbox', () => {
  it('evaluates a 13-tile tenpai hand in waiting mode with waits, waitShape, breakdown, and yakuTargets', () => {
    // 123m 456m 789m 45m ZZ -> tenpai waiting on 3m/6m (ryanmen, 混一色 3+ faan).
    const parsed = mustParse('12345678945m ZZ');
    const evalRes = evaluateCustomHand({
      concealed: parsed.concealed,
      rules: { faanMin: 3 },
    });

    expect(evalRes.mode).toBe('waiting');
    if (evalRes.mode !== 'waiting') return;
    expect(evalRes.isWinning).toBe(false);
    expect(evalRes.shanten).toBe(0);
    expect(evalRes.waits.map(tileLabel)).toEqual(['3m', '6m']);
    expect(evalRes.waitShape?.kind).toBe('ryanmen');
    expect(evalRes.waitBreakdown).toHaveLength(2);
    // Neither 3m nor 6m should spuriously trigger 天糊/人糊; both should score 混一色+門前清 (>= 4 faan)!
    for (const w of evalRes.waitBreakdown) {
      expect(w.meetsFaanMin).toBe(true);
      expect(w.tsumoEntries.some((e) => e.name === '天糊' || e.name === '人糊')).toBe(false);
      expect(w.ronEntries.some((e) => e.name === '混一色')).toBe(true);
    }
    expect(evalRes.yakuTargets.some((t) => t.id === 'half-flush')).toBe(true);
  });

  it('evaluates a non-tenpai 13-tile hand in waiting mode with empty waits and positive shanten', () => {
    const parsed = mustParse('123m 456p 45s 78m 88p 1s');
    const evalRes = evaluateCustomHand({ concealed: parsed.concealed });
    expect(evalRes.mode).toBe('waiting');
    if (evalRes.mode !== 'waiting') return;
    expect(evalRes.shanten).toBe(1);
    expect(evalRes.waits).toEqual([]);
    expect(evalRes.waitShape).toBeNull();
    expect(evalRes.waitBreakdown).toEqual([]);
  });

  it('scores a 14-tile winning hand with extendedYaku, winds, and hk-exponential payout (no spurious 天糊)', () => {
    // Pure full flush + pure straight + no honors (extendedYaku):
    //   123456789m 456m 88m (self-draw) -> 自摸(1) + 門前清(1) + 清一色(7) + 一條龍(2) + 平和(1) + 無字(1) = 13 -> capped at 10!
    const parsed = mustParse('12345678945688m');
    const evalRes = evaluateCustomHand({
      concealed: parsed.concealed,
      selfDraw: true,
      rules: {
        faanMin: 3,
        faanMax: 10,
        payoutMode: 'hk-exponential',
        extendedYaku: true,
      },
    });

    expect(evalRes.mode).toBe('win');
    if (evalRes.mode !== 'win') return;
    expect(evalRes.isWinning).toBe(true);
    expect(evalRes.meetsFaanMin).toBe(true);
    expect(evalRes.faan).toBe(10);
    expect(evalRes.entries.some((e) => e.name === '天糊')).toBe(false);
    expect(evalRes.entries.some((e) => e.name === '清一色')).toBe(true);
    expect(evalRes.entries.some((e) => e.name === '一條龍')).toBe(true);
    expect(evalRes.entries.some((e) => e.name === '無字')).toBe(true);
    // Zero-sum hk-exponential payout where winner gains positive points.
    const sum = evalRes.payout[0] + evalRes.payout[1] + evalRes.payout[2] + evalRes.payout[3];
    expect(sum).toBe(0);
    expect(evalRes.winnerPoints).toBeGreaterThan(0);
    expect(evalRes.winnerPoints).toBe(evalRes.payout[0]);
  });

  it('scores 13 + explicit winningTile with seat/prevailing double-wind, open melds, and faanMin gate', () => {
    // East seat in East round with open [EEE] (2 faan) + 123m 456p 789s 8p + winningTile 8p (ron) = 2 faan!
    const parsed = mustParse('123m 456p 789s 8p [EEE]');
    const win8p = {
      kind: 'suit' as const,
      suit: 'pin' as const,
      rank: 8 as const,
      copy: 1 as const,
    };

    const underMin = evaluateCustomHand({
      concealed: parsed.concealed,
      melds: parsed.melds,
      winningTile: win8p,
      selfDraw: false,
      seatWind: 'E',
      prevailingWind: 'E',
      rules: { faanMin: 3, payoutMode: 'hk-exponential' },
    });
    expect(underMin.mode).toBe('win');
    if (underMin.mode !== 'win') return;
    expect(underMin.faan).toBe(2);
    expect(underMin.meetsFaanMin).toBe(false);
    expect(underMin.winnerPoints).toBe(0);

    // Enabling lastTile (+1 海底撈月) pushes it to 3 faan -> meetsFaanMin: true!
    const haitei = evaluateCustomHand({
      concealed: parsed.concealed,
      melds: parsed.melds,
      winningTile: win8p,
      selfDraw: false,
      seatWind: 'E',
      prevailingWind: 'E',
      lastTile: true,
      rules: { faanMin: 3, payoutMode: 'hk-exponential' },
    });
    expect(haitei.mode).toBe('win');
    if (haitei.mode !== 'win') return;
    expect(haitei.faan).toBe(3);
    expect(haitei.meetsFaanMin).toBe(true);
    expect(haitei.entries.some((e) => e.name === '海底撈月')).toBe(true);
    expect(haitei.winnerPoints).toBeGreaterThan(0);
  });

  it('evaluates a non-winning 14-tile hand in discard mode with bestDiscards and yakuTargets', () => {
    // 123m 456p 789s 45s 88p + stray 1p -> best discard is 1p for tenpai!
    const parsed = mustParse('123m 456p 789s 45s 88p 1p');
    const evalRes = evaluateCustomHand({
      concealed: parsed.concealed,
      rules: { faanMin: 0 },
    });

    expect(evalRes.mode).toBe('discard');
    if (evalRes.mode !== 'discard') return;
    expect(evalRes.isWinning).toBe(false);
    expect(evalRes.shanten).toBe(0);
    expect(
      evalRes.bestDiscards.some((t) =>
        sameFace(t, { kind: 'suit', suit: 'pin', rank: 1, copy: 0 }),
      ),
    ).toBe(true);
    expect(evalRes.ranked.length).toBeGreaterThan(0);
    expect(evalRes.yakuTargets.length).toBeGreaterThanOrEqual(1);
    expect(evalRes.bestDiscardOutcome).toBeDefined();
    expect(evalRes.bestDiscardOutcome?.shanten).toBe(0);
    expect(evalRes.bestDiscardOutcome?.totalImprovingCopies).toBe(8);
    expect(evalRes.bestDiscardOutcome?.totalUnseenTiles).toBe(122);
    expect(evalRes.nextDrawImprovePct).toBe(6.6);
  });

  it.each([
    { hand: '23m456p789s55s79pEW', best: ['E', 'W'], live: 12 },
    { hand: '1688m13457p13457s', best: ['1p', '1s'], live: 85 },
  ])('ranks the discards of $hand by the tiles nobody has shown', ({ hand, best, live }) => {
    const res = evaluateCustomHand({ concealed: mustParse(hand).concealed });
    if (res.mode !== 'discard') throw new Error(`expected discard advice, got ${res.mode}`);
    expect(res.bestDiscards.map(tileLabel)).toEqual(best);
    expect(res.ranked[0]!.ukeire).toBe(live);
    expect(res.bestDiscardOutcome!.totalImprovingCopies).toBe(live);
  });

  it('counts the lower-ranked discards shown in the calculator without slowing down normal bot rankings', () => {
    const { concealed } = mustParse('12789m377p55667sE');
    const res = evaluateCustomHand({ concealed });
    if (res.mode !== 'discard') throw new Error(`expected discard advice, got ${res.mode}`);
    expect(res.ranked.slice(0, 4).map((r) => [tileLabel(r.tile), r.ukeire])).toEqual([
      ['3p', 11],
      ['E', 11],
      ['6s', 47],
      ['1m', 45],
    ]);
    const fast = rankDiscards({
      hand: concealed,
      yakuhai: { dealer: 0, seat: 0, prevailingWind: 'E' },
    });
    expect(fast[0]?.tile).toEqual(res.ranked[0]?.tile);
    expect(fast.find((r) => tileLabel(r.tile) === '6s')?.ukeire).toBe(0);
  });

  it('counts the exposed set and visible tiles even when the faan minimum changes the top discard', () => {
    const { concealed, melds } = mustParse('[345s]123m456p45s88p1p');
    const visible = mustParse('3s6s').concealed;
    const rows = (faanMin: 0 | 3) => {
      const res = evaluateCustomHand({ concealed, melds, visible, rules: { faanMin } });
      if (res.mode !== 'discard') throw new Error(`expected discard advice, got ${res.mode}`);
      expect(res.bestDiscardOutcome?.totalImprovingCopies).toBe(res.ranked[0]?.ukeire);
      return res.ranked.map((r) => [tileLabel(r.tile), r.ukeire]);
    };
    // 3s and 6s have only five copies left across both waits. This open
    // hand cannot reach 3 faan on either of them.
    expect(rows(0).slice(0, 3)).toEqual([
      ['1p', 5],
      ['4s', 26],
      ['5s', 26],
    ]);
    const strict = rows(3);
    expect(strict[0]).toEqual(['4s', 26]);
    expect(strict.at(-1)).toEqual(['1p', 5]);
  });

  it('retains both scores even for ready discards demoted by the minimum', () => {
    const after9p = (hand: string, faanMin: 0 | 3) => {
      const { concealed, melds } = mustParse(hand);
      const res = evaluateCustomHand({ concealed, melds, rules: { faanMin } });
      if (res.mode !== 'discard') throw new Error(`expected discard advice, got ${res.mode}`);
      return res.ranked.find((c) => tileLabel(c.tile) === '9p')?.waitBreakdown;
    };
    expect(after9p('123m456p789s45s88p9p', 0)).toBeUndefined();
    expect(after9p('123m456p789s45s88p9p', 3)).toMatchObject([
      { remainingCopies: 4, ronFaan: 2, tsumoFaan: 3, meetsFaanMin: true },
      { remainingCopies: 4, ronFaan: 2, tsumoFaan: 3, meetsFaanMin: true },
    ]);
    expect(after9p('[789s][456p][123m]45mEE9p', 3)).toMatchObject([
      { remainingCopies: 3, meetsFaanMin: false },
      { remainingCopies: 4, meetsFaanMin: false },
    ]);
  });

  it('reports both a middle wait and a pair wait on the same winning tile', () => {
    const res = evaluateCustomHand({ concealed: mustParse('1234567892225m').concealed });
    if (res.mode !== 'waiting') throw new Error(`expected waits, got ${res.mode}`);
    expect(res.waitShape).toMatchObject({ kind: 'kanchan', alternates: ['tanki'] });
  });

  it('does not advise a tenpai that is worth less than the faan minimum', () => {
    // Discarding 1p waits on 3s/6s for at most 3 faan.
    const { concealed } = mustParse('123m456p789s45s88p1p');
    const best = (faanMin: 3 | 5) => {
      const res = evaluateCustomHand({ concealed, rules: { faanMin } });
      if (res.mode !== 'discard') throw new Error(`expected discard advice, got ${res.mode}`);
      return res.bestDiscards.map(tileLabel);
    };
    expect(best(3)).toEqual(['1p']);
    expect(best(5)).not.toContain('1p');
  });

  it('applies the last-tile and kong switches to every wait of a tenpai hand', () => {
    const { concealed } = mustParse('123m456p78s234s55p');
    const selfDraws = (win: Partial<CustomHandInput>) => {
      const res = evaluateCustomHand({ concealed, ...win });
      if (res.mode !== 'waiting') throw new Error(`expected waits, got ${res.mode}`);
      return res.waitBreakdown.map((w) => w.tsumoEntries.map((e) => e.name));
    };
    const wait = (bonus: string) => ['自摸', '門前清', bonus, '平和'];
    expect(selfDraws({ lastTile: true })).toEqual([wait('海底撈月'), wait('海底撈月')]);
    expect(selfDraws({ gangReplacementCount: 1 })).toEqual([wait('槓上開花'), wait('槓上開花')]);
  });

  it('normalizes robbingKong: true to a ron win (no 自摸 double-count or 3-opponent payout) and scores robbingKong on tenpai waits', () => {
    const parsed = mustParse('123m 456p 789s 222s 55m');

    // Omitting selfDraw (which normally defaults to true) OR explicitly passing selfDraw: true
    // must both evaluate as a ron win with 搶槓 (+1), no 自摸, and single-discarder payout.
    const ronRef = evaluateCustomHand({
      concealed: parsed.concealed,
      selfDraw: false,
      robbingKong: true,
      rules: { faanMin: 0, payoutMode: 'hk-exponential' },
    });
    const omittedSelfDraw = evaluateCustomHand({
      concealed: parsed.concealed,
      robbingKong: true,
      rules: { faanMin: 0, payoutMode: 'hk-exponential' },
    });
    const explicitSelfDraw = evaluateCustomHand({
      concealed: parsed.concealed,
      selfDraw: true,
      robbingKong: true,
      rules: { faanMin: 0, payoutMode: 'hk-exponential' },
    });

    for (const res of [ronRef, omittedSelfDraw, explicitSelfDraw]) {
      expect(res.mode).toBe('win');
      if (res.mode !== 'win') continue;
      expect(res.entries.some((e) => e.name === '搶槓')).toBe(true);
      expect(res.entries.some((e) => e.name === '自摸')).toBe(false);
    }
    if (
      ronRef.mode === 'win' &&
      omittedSelfDraw.mode === 'win' &&
      explicitSelfDraw.mode === 'win'
    ) {
      expect(omittedSelfDraw.faan).toBe(ronRef.faan);
      expect(omittedSelfDraw.payout).toEqual(ronRef.payout);
      expect(omittedSelfDraw.winnerPoints).toBe(ronRef.winnerPoints);
      expect(explicitSelfDraw.faan).toBe(ronRef.faan);
      expect(explicitSelfDraw.payout).toEqual(ronRef.payout);
      // Single discarder pays (exactly one seat negative, two seats 0).
      const payers = Object.values(omittedSelfDraw.payout).filter((v) => v < 0);
      expect(payers).toHaveLength(1);
    }

    // In waiting mode, robbingKong: true lifts ron waits (not tsumo waits) by +1 搶槓.
    const waitHand = mustParse('[123m][456p][789s][EEE] 5m');
    const waiting = evaluateCustomHand({
      concealed: waitHand.concealed,
      melds: waitHand.melds,
      seatWind: 'S',
      prevailingWind: 'E',
      robbingKong: true,
      rules: { faanMin: 3, extendedYaku: true },
    });
    expect(waiting.mode).toBe('waiting');
    if (waiting.mode === 'waiting') {
      expect(waiting.waitBreakdown).toHaveLength(1);
      expect(waiting.waitBreakdown[0]!.ronFaan).toBe(3);
      expect(waiting.waitBreakdown[0]!.ronEntries.some((e) => e.name === '搶槓')).toBe(true);
      expect(waiting.waitBreakdown[0]!.tsumoFaan).toBe(2);
      expect(waiting.waitBreakdown[0]!.meetsFaanMin).toBe(true);
    }
  });

  it('shows the groups the score is based on', () => {
    const { concealed, winningTile } = mustParse('11122333m 456p 88s + 2m');
    const won = (selfDraw: boolean) => {
      const res = evaluateCustomHand({
        concealed,
        winningTile: winningTile!,
        selfDraw,
        rules: { extendedYaku: true },
      });
      if (res.mode !== 'win' || res.decomposition?.kind !== 'standard') throw new Error('no win');
      return {
        names: res.entries.map((e) => e.name),
        groups: res.decomposition.groups.map((g) => g.type),
      };
    };
    expect(won(true)).toEqual({
      names: ['自摸', '門前清', '三暗刻', '無字'],
      groups: ['triplet', 'triplet', 'triplet', 'run'],
    });
    expect(won(false)).toEqual({
      names: ['門前清', '無字', '平和'],
      groups: ['run', 'run', 'run', 'run'],
    });
  });

  it('refuses a hand of more than 14 tiles', () => {
    // The 9p is a fifteenth tile: the other fourteen already win without it.
    const { concealed, winningTile } = mustParse('123456789m22233m + 9p');
    expect(() => evaluateCustomHand({ concealed, winningTile: winningTile! })).toThrow('14 tiles');
    const { concealed: sixteen } = mustParse('123m123m123p123p1234s');
    expect(() => evaluateCustomHand({ concealed: sixteen })).toThrow('14 tiles');
    // A winning tile that is one of the fourteen is not a fifteenth.
    const complete = mustParse('123456789m22233m').concealed;
    expect(evaluateCustomHand({ concealed: complete, winningTile: complete[0]! }).mode).toBe('win');
  });
});

describe('suggestHandUpgrades — one-tile hand upgrade suggester', () => {
  it('suggests tenpai-reaching swap for a 1-shanten hand and attaches upgrades onto evaluateCustomHand waiting mode', () => {
    // 123m 456p 789s 45s 8p 1p -> swapping 1p -> 8p reaches tenpai waiting 3s/6s (8 live tiles)!
    const parsed = mustParse('123m 456p 789s 45s 8p 1p');
    const upgrades = suggestHandUpgrades({ concealed: parsed.concealed });

    expect(upgrades.length).toBeGreaterThanOrEqual(1);
    expect(upgrades.length).toBeLessThanOrEqual(3);
    const top = upgrades[0]!;
    expect(tileLabel(top.dropTile)).toBe('1p');
    expect(tileLabel(top.addFace)).toBe('8p');
    expect(top.beforeShanten).toBe(1);
    expect(top.afterShanten).toBe(0);
    expect(top.reachesTenpai).toBe(true);
    expect(top.afterUkeire).toBe(8);

    // evaluateCustomHand in waiting mode with shanten >= 1 attaches upgrades automatically.
    const evalRes = evaluateCustomHand({ concealed: parsed.concealed });
    expect(evalRes.mode).toBe('waiting');
    if (evalRes.mode === 'waiting') {
      expect(evalRes.upgrades).toEqual(upgrades);
    }
  });

  it('strictly enforces the 4-copy limit against own hand, melds, and visible tiles', () => {
    // Same 1-shanten hand, but 3 copies of 8p are already visible on table (4th is in hand) -> 8p swap must NOT be suggested!
    const parsed = mustParse('123m 456p 789s 45s 8p 1p');
    const visible8p = [
      { kind: 'suit' as const, suit: 'pin' as const, rank: 8 as const, copy: 1 as const },
      { kind: 'suit' as const, suit: 'pin' as const, rank: 8 as const, copy: 2 as const },
      { kind: 'suit' as const, suit: 'pin' as const, rank: 8 as const, copy: 3 as const },
    ];
    const upgrades = suggestHandUpgrades({
      concealed: parsed.concealed,
      visible: visible8p,
    });
    expect(upgrades.length).toBeGreaterThanOrEqual(1);
    expect(upgrades.some((u) => tileLabel(u.addFace) === '8p')).toBe(false);
    for (const u of upgrades) {
      expect(u.afterShanten).toBe(0);
      expect(u.reachesTenpai).toBe(true);
    }
  });

  it('improves ukeire on narrow tenpai hands, returns [] on invalid/14-tile hands, and counts ukeire only for the best swaps', () => {
    // Penchan tenpai: 123m 456p 789s 12s 88p (shanten=0, ukeire=4 on 3s) -> swapping 1s -> 3s yields 23s ryanmen (ukeire=8)!
    const narrow = mustParse('123m 456p 789s 12s 88p');
    const { result: tenpaiUpgrades, evaluations } = countHandEvaluations(() =>
      suggestHandUpgrades({ concealed: narrow.concealed }),
    );

    // 12 distinct tiles × 33 other faces = 396 swaps, one shanten each. Counting ukeire
    // for all of them as well would take over 10,000 evaluations.
    expect(evaluations).toBeLessThan(396 * 5);
    expect(tenpaiUpgrades.length).toBeGreaterThanOrEqual(1);
    const best = tenpaiUpgrades[0]!;
    expect(best.beforeShanten).toBe(0);
    expect(best.afterShanten).toBe(0);
    expect(best.beforeUkeire).toBe(4);
    expect(best.afterUkeire).toBeGreaterThan(best.beforeUkeire);
    expect(best.reachesTenpai).toBe(true);

    // Invalid / non-13-effective-tile hands return [].
    expect(suggestHandUpgrades({ concealed: [] })).toEqual([]);
    const fourteen = mustParse('123m 456p 789s 45s 88p 1p');
    expect(suggestHandUpgrades({ concealed: fourteen.concealed })).toEqual([]);
    expect(suggestHandUpgrades({ concealed: narrow.concealed, maxSuggestions: 0 })).toEqual([]);
  });
});

describe('analyzeOpeningHand — Opening-Hand Game-Plan Advisor', () => {
  it('recommends all 6 strategic opening plans cleanly and deterministically', () => {
    // 1a. flush-push (full flush)
    const fullFlush = mustParse('123456789m 2468m');
    const fullPlan = analyzeOpeningHand(fullFlush.concealed);
    expect(fullPlan.recommendedPlan).toBe('flush-push');
    expect(fullPlan.dominantSuit).toBe('man');
    expect(fullPlan.dominantSuitCount).toBe(13);
    expect(fullPlan.honorCount).toBe(0);
    expect(fullPlan.estimatedFaanCeiling).toBeGreaterThanOrEqual(8);
    expect(fullPlan.tips.length).toBeGreaterThanOrEqual(2);
    expect(analyzeOpeningHand(fullFlush.concealed)).toEqual(fullPlan);

    // 1b. flush-push (half flush with yakuhai pair)
    const halfFlush = mustParse('12345788m ZZF 1p 9s');
    const halfPlan = analyzeOpeningHand(halfFlush.concealed);
    expect(halfPlan.recommendedPlan).toBe('flush-push');
    expect(halfPlan.dominantSuit).toBe('man');
    expect(halfPlan.dominantSuitCount).toBe(8);
    expect(halfPlan.honorCount).toBe(3);
    expect(halfPlan.yakuhaiPairs).toEqual(['Z']);
    expect(halfPlan.headline).toContain('混一色');

    // 2. seven-pairs
    const sevenPairs = mustParse('11m 55m 22p 77p 33s 9s W N');
    const spPlan = analyzeOpeningHand(sevenPairs.concealed, {
      rules: { allowSevenPairs: true },
    });
    expect(spPlan.recommendedPlan).toBe('seven-pairs');
    expect(spPlan.pairCount).toBe(5);
    expect(spPlan.shanten).toBe(1);
    expect(spPlan.headline).toContain('七對子');
    // Respects `allowSevenPairs: false`.
    const spDisabled = analyzeOpeningHand(sevenPairs.concealed, {
      rules: { allowSevenPairs: false },
    });
    expect(spDisabled.recommendedPlan).not.toBe('seven-pairs');

    // 3. all-triplets
    const trips = mustParse('111m 999p 44s 77s 2p 6s W');
    const tripPlan = analyzeOpeningHand(trips.concealed);
    expect(tripPlan.recommendedPlan).toBe('all-triplets');
    expect(tripPlan.pairCount).toBe(4);
    expect(tripPlan.headline).toContain('對對和');

    // 4. yakuhai-speed (respecting dynamic seatWind / roundWind)
    const yakuhaiHand = mustParse('23m 45p 67s 89m SS 1p 5s 9s');
    const southSeatPlan = analyzeOpeningHand(yakuhaiHand.concealed, {
      seatWind: 'S',
      roundWind: 'E',
    });
    expect(southSeatPlan.recommendedPlan).toBe('yakuhai-speed');
    expect(southSeatPlan.yakuhaiPairs).toEqual(['S']);
    // When neither seatWind nor roundWind is South, SS is NOT a yakuhai pair.
    const eastSeatPlan = analyzeOpeningHand(yakuhaiHand.concealed, {
      seatWind: 'E',
      roundWind: 'E',
    });
    expect(eastSeatPlan.yakuhaiPairs).toEqual([]);
    expect(eastSeatPlan.recommendedPlan).not.toBe('yakuhai-speed');

    // 5. pinfu-flow (14-tile dealer opening hand with smooth sequences)
    const pinfuHand = mustParse('234m 45p 67p 34s 78s 55m 9s');
    const pinfuPlan = analyzeOpeningHand(pinfuHand.concealed);
    expect(pinfuPlan.recommendedPlan).toBe('pinfu-flow');
    expect(pinfuPlan.honorCount).toBe(0);
    expect(pinfuPlan.pairCount).toBe(1);

    // 6. flexible-standard (disconnected mixed hand)
    const flexHand = mustParse('147m 258p 369s E S W N');
    const flexPlan = analyzeOpeningHand(flexHand.concealed);
    expect(flexPlan.recommendedPlan).toBe('flexible-standard');
    expect(flexPlan.pairCount).toBe(0);
    expect(flexPlan.honorCount).toBe(4);
  });

  it('handles empty and all-honor edge hands cleanly', () => {
    const emptyPlan = analyzeOpeningHand([]);
    expect(emptyPlan.recommendedPlan).toBe('flexible-standard');
    expect(emptyPlan.dominantSuit).toBeNull();
    expect(emptyPlan.dominantSuitCount).toBe(0);
    expect(emptyPlan.pairCount).toBe(0);

    const allHonors = mustParse('EEE SSS WWW NNN Z');
    const honorPlan = analyzeOpeningHand(allHonors.concealed, {
      seatWind: 'E',
      roundWind: 'S',
    });
    expect(honorPlan.dominantSuit).toBeNull();
    expect(honorPlan.dominantSuitCount).toBe(0);
    expect(honorPlan.honorCount).toBe(13);
    expect(honorPlan.yakuhaiPairs).toEqual(['E', 'S']);
    expect(honorPlan.recommendedPlan).toBe('all-triplets');
  });
});

describe('buildScoringRulePlaygroundPreset — 33-Pattern Calculator Presets', () => {
  it('converts all 33 SCORING_RULES into parseable presets that score their exact target pattern via evaluateCustomHand', () => {
    expect(SCORING_RULES).toHaveLength(33);

    for (const rule of SCORING_RULES) {
      const preset = buildScoringRulePlaygroundPreset(rule.name);
      expect(preset, `preset for ${rule.name} must exist`).not.toBeNull();
      if (!preset) continue;

      expect(preset.expectedRuleName).toBe(rule.name);
      expect(preset.ruleFaan).toBe(rule.faan);
      expect(preset.notation.length).toBeGreaterThan(0);

      const parsed = parseHandNotation(preset.notation);
      expect(parsed.ok, `notation "${preset.notation}" for ${rule.name} must parse`).toBe(true);
      if (!parsed.ok) continue;

      expect(parsed.melds).toHaveLength(preset.melds.length);
      expect(parsed.winningTile, `winningTile for ${rule.name} must be parsed`).toBeDefined();

      const evalRes = evaluateCustomHand({
        concealed: parsed.concealed,
        melds: parsed.melds,
        ...(parsed.winningTile !== undefined ? { winningTile: parsed.winningTile } : {}),
        ...preset.context,
      });

      expect(evalRes.mode, `${rule.name} must evaluate as a winning hand`).toBe('win');
      if (evalRes.mode !== 'win') continue;

      const matched = evalRes.entries.some(
        (entry) =>
          entry.name === preset.expectedRuleName ||
          findScoringRule(entry.name)?.name === preset.expectedRuleName,
      );
      expect(
        matched,
        `expected "${preset.expectedRuleName}" in entries [${evalRes.entries.map((e) => e.name).join(', ')}]`,
      ).toBe(true);
      expect(evalRes.faan).toBeGreaterThanOrEqual(rule.faan);
    }
  });

  it('resolves dynamic honor/wind entry names and returns null for unknown rule names', () => {
    expect(buildScoringRulePlaygroundPreset('三元牌 Z')?.expectedRuleName).toBe('三元牌');
    expect(buildScoringRulePlaygroundPreset('圈風 E')?.expectedRuleName).toBe('圈風');
    expect(buildScoringRulePlaygroundPreset('門風 S')?.expectedRuleName).toBe('門風');
    expect(buildScoringRulePlaygroundPreset('not-a-real-yaku')).toBeNull();
    expect(buildScoringRulePlaygroundPreset('')).toBeNull();
  });
});
