import {
  type DangerLevel,
  type DangerReason,
  type GameState,
  emptyState,
} from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import {
  buildReplayDangerSnapshot,
  formatDangerLevel,
  formatDangerReason,
} from './dangerHeatmapHelpers';

function buildExposedFlushThreatState(): GameState {
  const base = emptyState();
  const man = (rank: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9, copy: 0 | 1 | 2 | 3 = 0) => ({
    kind: 'suit' as const,
    suit: 'man' as const,
    rank,
    copy,
  });
  const pin = (rank: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9, copy: 0 | 1 | 2 | 3 = 0) => ({
    kind: 'suit' as const,
    suit: 'pin' as const,
    rank,
    copy,
  });

  const safeDiscard = pin(1, 0);
  const riskyDiscard = man(5, 0);

  return {
    ...base,
    phase: 'awaitingClaims',
    turn: 0,
    wall: Array.from({ length: 12 }, (_, i) =>
      pin(((i % 9) + 1) as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9, 3),
    ),
    melds: {
      0: [],
      1: [
        { kind: 'chi', tiles: [man(1, 0), man(2, 0), man(3, 0)], from: 0 },
        { kind: 'chi', tiles: [man(7, 0), man(8, 0), man(9, 0)], from: 0 },
        { kind: 'peng', tiles: [man(9, 1), man(9, 2), man(9, 3)], from: 2 },
      ],
      2: [],
      3: [],
    },
    discards: {
      0: [riskyDiscard],
      1: [safeDiscard],
      2: [],
      3: [],
    },
    discardOrder: [
      { tile: safeDiscard, from: 1 },
      { tile: riskyDiscard, from: 0 },
    ],
    lastDiscard: { tile: riskyDiscard, from: 0 },
  };
}

describe('dangerHeatmapHelpers', () => {
  it('localizes all danger levels and all 8 danger reasons across en, zh-HK, and zh-Hans', () => {
    const levels: DangerLevel[] = ['safe', 'low', 'medium', 'high'];
    const reasons: DangerReason[] = [
      'genbutsu',
      'all-copies-visible',
      'recent-pass',
      'suji-safe',
      'exposed-flush-threat',
      'multi-meld-threat',
      'late-middle-tile',
      'live-honor',
    ];
    for (const locale of ['en', 'zh-HK', 'zh-Hans'] as const) {
      for (const lvl of levels) {
        expect(formatDangerLevel(lvl, locale).trim().length).toBeGreaterThan(0);
      }
      for (const r of reasons) {
        expect(formatDangerReason(r, locale).trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('ranks exposed-flush live middle tiles as high risk and opponent genbutsu as safest', () => {
    const state = buildExposedFlushThreatState();
    const snap = buildReplayDangerSnapshot(state, 0);

    expect(snap.activeThreatSeats.length).toBeGreaterThan(0);
    expect(snap.activeThreatSeats[0]?.seat).toBe(1);
    expect(snap.activeThreatSeats[0]?.flushSuit).toBe('man');

    // Latest discard (5m into seat 1's exposed man flush) rates high risk with flush threat reason.
    expect(snap.currentDiscard).not.toBeNull();
    expect(snap.currentDiscard?.assessment.level).toBe('high');
    expect(snap.currentDiscard?.assessment.reasons).toContain('exposed-flush-threat');

    // Highest danger list surfaces live man tiles; safest list surfaces seat 1's 1p genbutsu.
    expect(snap.highestDangerTiles.length).toBeGreaterThan(0);
    expect(snap.highestDangerTiles.every((t) => t.danger >= 2)).toBe(true);
    expect(snap.safestTiles.length).toBeGreaterThan(0);
    expect(
      snap.safestTiles.some(
        (t) =>
          t.tile.kind === 'suit' &&
          t.tile.suit === 'pin' &&
          t.tile.rank === 1 &&
          t.reasons.includes('genbutsu'),
      ),
    ).toBe(true);
  });

  it('handles empty waiting state cleanly with no current discard and no high-risk threats', () => {
    const snap = buildReplayDangerSnapshot(emptyState(), 0);
    expect(snap.currentDiscard).toBeNull();
    expect(snap.highestDangerTiles).toEqual([]);
    expect(snap.activeThreatSeats).toEqual([]);
  });
});
