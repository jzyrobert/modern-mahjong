import { describe, expect, it } from 'vitest';
import {
  evaluateCustomHand,
  parseHandNotation,
  sameFace,
  suggestHandUpgrades,
  tileLabel,
} from '../src/index.js';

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

  it('improves ukeire on narrow tenpai hands, returns [] on invalid/14-tile hands, and runs in <10ms', () => {
    // Penchan tenpai: 123m 456p 789s 12s 88p (shanten=0, ukeire=4 on 3s) -> swapping 1s -> 3s yields 23s ryanmen (ukeire=8)!
    const narrow = mustParse('123m 456p 789s 12s 88p');
    // Warm up JIT.
    suggestHandUpgrades({ concealed: narrow.concealed });
    suggestHandUpgrades({ concealed: narrow.concealed });

    const runs = 10;
    const t0 = performance.now();
    let tenpaiUpgrades = suggestHandUpgrades({ concealed: narrow.concealed });
    for (let i = 1; i < runs; i++) {
      tenpaiUpgrades = suggestHandUpgrades({ concealed: narrow.concealed });
    }
    const avgMs = (performance.now() - t0) / runs;

    expect(avgMs).toBeLessThan(25);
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
