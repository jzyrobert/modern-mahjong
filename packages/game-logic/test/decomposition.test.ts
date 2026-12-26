import { describe, expect, it } from 'vitest';
import {
  SCORING_RULES,
  buildWall,
  decomposeWinningHand,
  describeHandStructure,
  evaluateCustomHand,
  faceKey,
  isWinning,
  parseHandNotation,
  shanten,
  shuffle,
  tileId,
} from '../src/index.js';

function mustParse(notation: string) {
  const res = parseHandNotation(notation);
  if (!res.ok) throw new Error(`parse failed: ${res.error.message}`);
  return res;
}

describe('decomposeWinningHand', () => {
  it('returns null for non-winning or wrong-length hands', () => {
    const nonWin = mustParse('123m 456p 789s 45s 88p 1p');
    expect(decomposeWinningHand(nonWin.concealed)).toBeNull();

    const thirteen = mustParse('123m 456p 789s 45s 88p');
    expect(decomposeWinningHand(thirteen.concealed)).toBeNull();
  });

  it('chooses triplet decomposition for ambiguous 111222333m when 對對和 applies, and run decomposition when 平和 applies', () => {
    // 111222333m + 999p + 55s -> 對對和/四暗刻: must decompose 111222333m as 3 triplets!
    const toitoi = mustParse('111222333m 999p 55s');
    const d1 = decomposeWinningHand(toitoi.concealed);
    expect(d1?.kind).toBe('standard');
    if (d1?.kind !== 'standard') return;
    expect(d1.groups).toHaveLength(4);
    expect(d1.groups.every((g) => g.type === 'triplet' && !g.open)).toBe(true);
    // Exact tile conservation (every input tile appears once).
    const ids1 = [...d1.groups.flatMap((g) => g.tiles), ...d1.pair].map(tileId);
    expect(new Set(ids1).size).toBe(14);
    expect(ids1.sort((a, b) => a - b)).toEqual(toitoi.concealed.map(tileId).sort((a, b) => a - b));

    // 111222333m + 456p + 88s -> 平和: must decompose 111222333m as 3 runs!
    const pinghu = mustParse('111222333m 456p 88s');
    const d2 = decomposeWinningHand(pinghu.concealed);
    expect(d2?.kind).toBe('standard');
    if (d2?.kind !== 'standard') return;
    expect(d2.groups).toHaveLength(4);
    expect(d2.groups.every((g) => g.type === 'run' && !g.open)).toBe(true);
    const ids2 = [...d2.groups.flatMap((g) => g.tiles), ...d2.pair].map(tileId);
    expect(new Set(ids2).size).toBe(14);
    expect(ids2.sort((a, b) => a - b)).toEqual(pinghu.concealed.map(tileId).sort((a, b) => a - b));
  });

  it('decomposes open melds and concealed gangs cleanly while conserving every Tile instance', () => {
    const parsed = mustParse('456s 88p [123m] [EEE] (9999s)');
    const d = decomposeWinningHand(parsed.concealed, parsed.melds);
    expect(d?.kind).toBe('standard');
    if (d?.kind !== 'standard') return;

    expect(d.groups).toHaveLength(4);
    expect(d.groups.filter((g) => g.open)).toHaveLength(2);
    const concealedGang = d.groups.find((g) => g.concealedGang === true);
    expect(concealedGang?.type).toBe('gang');
    expect(concealedGang?.open).toBe(false);
    expect(concealedGang?.tiles).toHaveLength(4);

    // Every single input tile across concealed + melds (15 tiles due to gang) is conserved!
    const outIds = [...d.groups.flatMap((g) => g.tiles), ...d.pair].map(tileId);
    expect(outIds.sort((a, b) => a - b)).toEqual(parsed.allTiles.map(tileId).sort((a, b) => a - b));
  });

  it('decomposes seven-pairs and thirteen-orphans hands accurately and respects rule flags', () => {
    const sp = mustParse('11m 33m 55p 77p 22s 99s ZZ');
    const dSp = decomposeWinningHand(sp.concealed, [], { allowSevenPairs: true });
    expect(dSp?.kind).toBe('seven-pairs');
    if (dSp?.kind === 'seven-pairs') {
      expect(dSp.pairs).toHaveLength(7);
      const ids = dSp.pairs.flat().map(tileId);
      expect(ids.sort((a, b) => a - b)).toEqual(sp.concealed.map(tileId).sort((a, b) => a - b));
    }
    expect(decomposeWinningHand(sp.concealed, [], { allowSevenPairs: false })).toBeNull();

    const to = mustParse('19m 19p 19s ESWNZFB E');
    const dTo = decomposeWinningHand(to.concealed, [], { allowThirteenOrphans: true });
    expect(dTo?.kind).toBe('thirteen-orphans');
    if (dTo?.kind === 'thirteen-orphans') {
      expect(dTo.singles).toHaveLength(12);
      expect(dTo.pair).toHaveLength(2);
      const ids = [...dTo.singles, ...dTo.pair].map(tileId);
      expect(ids.sort((a, b) => a - b)).toEqual(to.concealed.map(tileId).sort((a, b) => a - b));
    }
    expect(decomposeWinningHand(to.concealed, [], { allowThirteenOrphans: false })).toBeNull();
  });

  it('attaches decomposition onto evaluateCustomHand win results', () => {
    const parsed = mustParse('123456789m 456p 88s');
    const res = evaluateCustomHand({ concealed: parsed.concealed, rules: { extendedYaku: true } });
    expect(res.mode).toBe('win');
    if (res.mode !== 'win') return;
    expect(res.decomposition?.kind).toBe('standard');
    if (res.decomposition?.kind === 'standard') {
      expect(res.decomposition.groups).toHaveLength(4);
    }
  });

  it('cross-validates decomposeWinningHand across all 33 SCORING_RULES catalog examples with 100% tile conservation', () => {
    expect(SCORING_RULES.length).toBe(33);

    for (const rule of SCORING_RULES) {
      const fullConcealed = [...rule.example.concealed, rule.example.winningTile];
      const melds = rule.example.melds;
      const rulesPatch = {
        allowSevenPairs: true,
        allowThirteenOrphans: true,
        extendedYaku: true,
      };

      expect(
        isWinning({
          hand: fullConcealed,
          exposedMelds: melds.length,
          allowSevenPairs: true,
          allowThirteenOrphans: true,
        }),
        `${rule.name} must be winning`,
      ).toBe(true);

      const decomp = decomposeWinningHand(fullConcealed, melds, rulesPatch);
      expect(decomp, `${rule.name} must produce a non-null decomposition`).not.toBeNull();
      if (!decomp) continue;

      const expectedFaces = [...fullConcealed, ...melds.flatMap((m) => m.tiles)]
        .map(faceKey)
        .sort((a, b) => a - b);

      if (rule.name === '七對子') {
        expect(decomp.kind).toBe('seven-pairs');
        if (decomp.kind === 'seven-pairs') {
          expect(decomp.pairs).toHaveLength(7);
          const gotFaces = decomp.pairs
            .flat()
            .map(faceKey)
            .sort((a, b) => a - b);
          expect(gotFaces).toEqual(expectedFaces);
        }
      } else if (rule.name === '十三幺') {
        expect(decomp.kind).toBe('thirteen-orphans');
        if (decomp.kind === 'thirteen-orphans') {
          expect(decomp.singles).toHaveLength(12);
          expect(decomp.pair).toHaveLength(2);
          const gotFaces = [...decomp.singles, ...decomp.pair].map(faceKey).sort((a, b) => a - b);
          expect(gotFaces).toEqual(expectedFaces);
        }
      } else {
        expect(decomp.kind, `${rule.name} must decompose as standard`).toBe('standard');
        if (decomp.kind !== 'standard') continue;
        expect(decomp.groups).toHaveLength(4);
        expect(decomp.pair).toHaveLength(2);
        expect(faceKey(decomp.pair[0])).toBe(faceKey(decomp.pair[1]));

        const gotFaces = [...decomp.groups.flatMap((g) => g.tiles), ...decomp.pair]
          .map(faceKey)
          .sort((a, b) => a - b);
        expect(gotFaces, `${rule.name} must conserve 100% of tile faces`).toEqual(expectedFaces);

        // Pattern-specific structural assertions.
        if (rule.name === '平和') {
          expect(decomp.groups.every((g) => g.type === 'run')).toBe(true);
        } else if (
          rule.name === '對對和' ||
          rule.name === '四暗刻' ||
          rule.name === '清么九' ||
          rule.name === '混么九' ||
          rule.name === '字一色' ||
          rule.name === '大四喜'
        ) {
          expect(decomp.groups.every((g) => g.type === 'triplet' || g.type === 'gang')).toBe(true);
        } else if (rule.name === '四槓子') {
          expect(decomp.groups.every((g) => g.type === 'gang')).toBe(true);
        } else if (rule.name === '三暗刻') {
          const concealedTrips = decomp.groups.filter(
            (g) => (!g.open && g.type === 'triplet') || g.concealedGang === true,
          ).length;
          expect(concealedTrips).toBeGreaterThanOrEqual(3);
        } else if (rule.name === '一條龍') {
          const runStarts = new Set(
            decomp.groups.filter((g) => g.type === 'run').map((g) => faceKey(g.tiles[0]!)),
          );
          const hasStraight = [0, 9, 18].some(
            (base) => runStarts.has(base) && runStarts.has(base + 3) && runStarts.has(base + 6),
          );
          expect(hasStraight).toBe(true);
        }
      }
    }
  });
});

describe('describeHandStructure', () => {
  it('identifies groups, pairs, ryanmen/kanchan/penchan taatsu, and isolated tiles cleanly', () => {
    // 123m (run) + 777p (triplet) + 45s (ryanmen) + 12p (penchan) + 68m (kanchan) + E (isolated) = 13 tiles
    const parsed = mustParse('123m 68m 12p 777p 45s E');
    const breakdown = describeHandStructure(parsed.concealed);

    expect(breakdown.shanten).toBe(shanten({ hand: parsed.concealed, allowSpecial: false }));
    expect(breakdown.groups).toHaveLength(2);
    expect(breakdown.taatsu.some((t) => t.kind === 'ryanmen')).toBe(true);
    expect(breakdown.taatsu.some((t) => t.kind === 'kanchan')).toBe(true);
    expect(breakdown.taatsu.some((t) => t.kind === 'penchan')).toBe(true);
    expect(breakdown.isolated).toHaveLength(1);

    const outIds = [
      ...breakdown.groups.flatMap((g) => g.tiles),
      ...breakdown.pairs.flat(),
      ...breakdown.taatsu.flatMap((t) => t.tiles),
      ...breakdown.isolated,
    ].map(tileId);
    expect(outIds.sort((a, b) => a - b)).toEqual(
      parsed.concealed.map(tileId).sort((a, b) => a - b),
    );
  });

  it('conserves 100% of tiles and matches exact standard shanten across 50 random dealt hands', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const wall = shuffle(buildWall(), seed * 1009);
      const hand13 = wall.slice(0, 13);
      const res = describeHandStructure(hand13, 0);

      const expectedSh = shanten({ hand: hand13, exposedMelds: 0, allowSpecial: false });
      expect(res.shanten).toBe(expectedSh);

      // Verify formula consistency of the chosen partition!
      const g = res.groups.length;
      const p = res.pairs.length;
      const t = res.taatsu.length;
      const hasEye = p > 0 ? 1 : 0;
      const usableBlocks = Math.min(4 - g, t + Math.max(0, p - 1));
      expect(8 - 2 * g - usableBlocks - hasEye).toBe(expectedSh);

      // 100% exact tile conservation across groups + pairs + taatsu + isolated.
      const outIds = [
        ...res.groups.flatMap((gr) => gr.tiles),
        ...res.pairs.flat(),
        ...res.taatsu.flatMap((tb) => tb.tiles),
        ...res.isolated,
      ].map(tileId);
      expect(outIds).toHaveLength(13);
      expect(outIds.sort((a, b) => a - b)).toEqual(hand13.map(tileId).sort((a, b) => a - b));
    }
  });

  it('decomposes dense 14-tile single-suit flush hands in < 50ms with exact shanten and tile conservation', () => {
    const flushNotations = [
      '22334455667788m',
      '11122233344455m',
      '1112345678999m 5m',
      '1112345678999m',
      '2233445566778m',
    ];

    // Warm up JIT across all shapes (runs and triplets) before measuring.
    for (const notation of flushNotations) {
      describeHandStructure(mustParse(notation).concealed, 0);
    }

    for (const notation of flushNotations) {
      const parsed = mustParse(notation);
      const t0 = performance.now();
      const res = describeHandStructure(parsed.concealed, 0);
      const elapsedMs = performance.now() - t0;

      expect(elapsedMs, `${notation} took ${elapsedMs.toFixed(2)}ms`).toBeLessThan(50);

      const expectedSh = shanten({ hand: parsed.concealed, exposedMelds: 0, allowSpecial: false });
      expect(res.shanten).toBe(expectedSh);

      const g = res.groups.length;
      const p = res.pairs.length;
      const t = res.taatsu.length;
      const hasEye = p > 0 ? 1 : 0;
      const usableBlocks = Math.min(4 - g, t + Math.max(0, p - 1));
      expect(8 - 2 * g - usableBlocks - hasEye).toBe(expectedSh);

      const outIds = [
        ...res.groups.flatMap((gr) => gr.tiles),
        ...res.pairs.flat(),
        ...res.taatsu.flatMap((tb) => tb.tiles),
        ...res.isolated,
      ].map(tileId);
      expect(outIds).toHaveLength(parsed.concealed.length);
      expect(outIds.sort((a, b) => a - b)).toEqual(
        parsed.concealed.map(tileId).sort((a, b) => a - b),
      );
    }
  });
});
