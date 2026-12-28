import {
  type DangerLevel,
  type DangerReason,
  emptyState,
  type GameState,
  type Suit,
  type ThreatPressureLevel,
  type ThreatSignal,
  tileLabel,
} from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import {
  buildReplayDangerSnapshot,
  DANGER_LEVEL_META,
  formatDangerLevel,
  formatDangerReason,
  formatThreatPressure,
  formatThreatSignal,
  formatThreatSuit,
  THREAT_PRESSURE_META,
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

  it('never calls a discard safe, because players can win on a tile they discarded', () => {
    const claimsSafety = /\bsafe\b|(?<![較较])安全/i;
    for (const locale of ['en', 'zh-HK', 'zh-Hans'] as const) {
      expect(formatDangerLevel('safe', locale)).not.toMatch(claimsSafety);
      for (const reason of ['genbutsu', 'recent-pass', 'suji-safe'] as const) {
        expect(formatDangerReason(reason, locale)).not.toMatch(claimsSafety);
      }
    }
  });

  it('ignores the concealed gang of a viewer whose tiles the replay hides', () => {
    const state = buildExposedFlushThreatState();
    const placeholders = ([0, 1, 2, 3] as const).map(
      (copy) => ({ kind: 'honor', honor: 'E', copy }) as const,
    );
    state.melds[0] = [{ kind: 'gang-concealed', tiles: placeholders }];
    const safest = (handShown: boolean) =>
      buildReplayDangerSnapshot(state, 0, handShown).safestTiles.map((e) => tileLabel(e.tile));
    expect(safest(true)).toContain('E');
    expect(safest(false)).not.toContain('E');
  });

  it('ranks exposed-flush live middle tiles as high risk and opponent genbutsu as safest', () => {
    const state = buildExposedFlushThreatState();
    const snap = buildReplayDangerSnapshot(state, 0, true);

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
    const snap = buildReplayDangerSnapshot(emptyState(), 0, true);
    expect(snap.currentDiscard).toBeNull();
    expect(snap.highestDangerTiles).toEqual([]);
    expect(snap.activeThreatSeats).toEqual([]);
    expect(snap.opponentThreats).toEqual([]);
    expect(snap.elevatedOpponentThreats).toEqual([]);
  });

  it('localizes all threat pressure levels, signals, and suits across all 3 locales and exposes elevated threats', () => {
    const levels: ThreatPressureLevel[] = ['low', 'elevated', 'critical'];
    const signals: ThreatSignal[] = [
      'multiple-melds',
      'three-plus-melds',
      'exposed-flush-tell',
      'all-triplets-tell',
      'late-wall-pressure',
      'early-middle-discards',
      'heavy-offsuit-discards',
    ];
    const suits: Suit[] = ['man', 'pin', 'sou'];
    for (const locale of ['en', 'zh-HK', 'zh-Hans'] as const) {
      for (const lvl of levels) {
        expect(formatThreatPressure(lvl, locale).trim().length).toBeGreaterThan(0);
      }
      for (const sig of signals) {
        expect(formatThreatSignal(sig, locale).trim().length).toBeGreaterThan(0);
      }
      for (const suit of suits) {
        expect(formatThreatSuit(suit, locale).trim().length).toBeGreaterThan(0);
      }
    }

    const snap = buildReplayDangerSnapshot(buildExposedFlushThreatState(), 0, true);
    expect(snap.opponentThreats.length).toBe(3);
    expect(snap.elevatedOpponentThreats.length).toBeGreaterThan(0);
    const seat1 = snap.elevatedOpponentThreats.find((th) => th.seat === 1);
    expect(seat1).toBeDefined();
    expect(seat1?.pressureLevel).toBe('critical');
    expect(seat1?.suspectedFlushSuit).toBe('man');
    expect(seat1?.estimatedTenpaiPct).toBeGreaterThan(50);
  });

  it('keeps danger and pressure labels readable over the brightest tinted glass', () => {
    const luminance = (hex: string) => {
      const channels = [1, 3, 5].map((i) => {
        const s = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
    };
    const contrast = (fg: string, bg: string) => {
      const [hi, lo] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
      return (hi! + 0.05) / (lo! + 0.05);
    };
    for (const meta of [
      ...Object.values(DANGER_LEVEL_META),
      ...Object.values(THREAT_PRESSURE_META),
    ]) {
      // Composite the level tint over MENU.glassSolid at 95% opacity
      // with a white object immediately behind the card.
      const [r, g, b, alpha] = meta.bg.slice(5, -1).split(',').map(Number);
      const back = [11, 21, 18];
      const bg = [r, g, b].map((channel, i) =>
        Math.round(channel! * alpha! + (back[i]! * 0.95 + 255 * 0.05) * (1 - alpha!)),
      );
      const hex = `#${bg.map((value) => value.toString(16).padStart(2, '0')).join('')}`;
      expect(contrast(meta.color, hex)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
