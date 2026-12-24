import { parseHandNotation, tileId } from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { groupWinningConcealedTiles } from './resultGrouping';

describe('resultGrouping', () => {
  it('groups standard concealed winning hands into sets + pair with 100% tile conservation', () => {
    const parsed = parseHandNotation('123m 456p 789s 222m 55p');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const clusters = groupWinningConcealedTiles(parsed.concealed, parsed.melds);
    expect(clusters).toHaveLength(5);
    expect(clusters[4]?.kind).toBe('pair');
    expect(clusters[4]?.tiles).toHaveLength(2);

    const outIds = clusters.flatMap((c) => c.tiles.map(tileId)).sort();
    const inIds = parsed.concealed.map(tileId).sort();
    expect(outIds).toEqual(inIds);
  });

  it('excludes open melds (rendered separately in MeldStrip) and conserves concealed tiles', () => {
    const parsed = parseHandNotation('456p 789s 222m 55p [123m]');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const clusters = groupWinningConcealedTiles(parsed.concealed, parsed.melds);
    expect(clusters).toHaveLength(4);
    const outIds = clusters.flatMap((c) => c.tiles.map(tileId)).sort();
    const inIds = parsed.concealed.map(tileId).sort();
    expect(outIds).toEqual(inIds);
  });

  it('groups seven-pairs and thirteen-orphans winning hands cleanly', () => {
    const pairs = parseHandNotation('11m 33m 55p 77p 22s 88s EE');
    expect(pairs.ok).toBe(true);
    if (pairs.ok) {
      const clusters = groupWinningConcealedTiles(pairs.concealed, []);
      expect(clusters).toHaveLength(7);
      expect(clusters.every((c) => c.kind === 'pair' && c.tiles.length === 2)).toBe(true);
    }

    const orphans = parseHandNotation('19m 19p 19s ESWNCFB 1m');
    expect(orphans.ok).toBe(true);
    if (orphans.ok) {
      const clusters = groupWinningConcealedTiles(orphans.concealed, []);
      expect(clusters).toHaveLength(2);
      expect(clusters[0]?.kind).toBe('singles');
      expect(clusters[1]?.kind).toBe('pair');
    }
  });

  it('groups a hand that splits several ways the way it was scored', () => {
    const parsed = parseHandNotation('11122333m 456p 88s + 2m');
    if (!parsed.ok || !parsed.winningTile) throw new Error('bad test hand');
    const { concealed, winningTile } = parsed;
    const kinds = (selfDraw: boolean) =>
      groupWinningConcealedTiles(
        [...concealed, winningTile],
        [],
        { extendedYaku: true },
        { winningTile, selfDraw, seatWind: 'E', prevailingWind: 'E' },
      ).map((c) => c.kind);
    // 三暗刻 (2) when self-drawn; a claimed 2m leaves two concealed triplets, so 平和 (1) wins.
    expect(kinds(true)).toEqual(['triplet', 'triplet', 'triplet', 'run', 'pair']);
    expect(kinds(false)).toEqual(['run', 'run', 'run', 'run', 'pair']);
  });

  it('falls back safely to a single sorted raw cluster for non-winning hands', () => {
    const parsed = parseHandNotation('123m 457p 89s EWSNF 1m');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const clusters = groupWinningConcealedTiles(parsed.concealed, []);
    expect(clusters).toHaveLength(1);
    expect(clusters[0]?.kind).toBe('raw');
    expect(clusters[0]?.tiles).toHaveLength(parsed.concealed.length);
  });
});
