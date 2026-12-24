import {
  DEFAULT_RULES,
  type ReplayFrameLike,
  type ReportCardGrade,
  emptyState,
  reduce,
} from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { buildReplayFixture } from '../../replay/fixture';
import {
  buildPillarSummaryRows,
  buildReplayReportCard,
  formatPracticeDrillButtonLabel,
  getReportCardCopy,
  getReportCardGradePalette,
} from './reportCardHelpers';

describe('ui/replay/reportCardHelpers', () => {
  it('returns null for too-short clips and builds a 4-pillar report card for valid replays', () => {
    expect(buildReplayReportCard([], 0)).toBeNull();
    const initial = emptyState(DEFAULT_RULES);
    expect(buildReplayReportCard([{ seq: 0, state: initial, events: [] }], 0)).toBeNull();

    const started = reduce(initial, { t: 'startHand', seed: 42, dealer: 0 });
    const firstTile = started.state.hands[0][0]!;
    const afterDiscard = reduce(started.state, { t: 'discard', seat: 0, tile: firstTile });

    const frames: ReplayFrameLike[] = [
      { seq: 0, state: started.state, events: started.events },
      { seq: 1, state: afterDiscard.state, events: afterDiscard.events },
    ];

    const card = buildReplayReportCard(frames, 0);
    expect(card).not.toBeNull();
    expect(['S', 'A', 'B', 'C', 'D']).toContain(card!.overallGrade);
    expect(card!.pillars.efficiency.totalDiscards).toBe(1);

    for (const locale of ['en', 'zh-HK', 'zh-Hans'] as const) {
      const rows = buildPillarSummaryRows(card!, locale);
      expect(rows).toHaveLength(4);
      expect(rows.map((r) => r.id)).toEqual(['efficiency', 'claims', 'defense', 'tenpai']);
      for (const row of rows) {
        expect(row.label.trim().length).toBeGreaterThan(0);
        expect(row.metricLine.trim().length).toBeGreaterThan(0);
      }
      const cta = formatPracticeDrillButtonLabel(card!.recommendedDrill, locale);
      expect(cta.trim().length).toBeGreaterThan(0);
    }
  });

  it('grades only the seat whose hand an online replay shows', () => {
    const table = buildReplayFixture({ hands: 1 }).frames;
    const online = buildReplayFixture({ hands: 1, online: true }).frames;
    expect(buildReplayReportCard(online, 0)).toEqual(buildReplayReportCard(table, 0));
    for (const hidden of [1, 2, 3] as const) {
      expect(buildReplayReportCard(table, hidden)).not.toBeNull();
      expect(buildReplayReportCard(online, hidden)).toBeNull();
    }
  });

  it('exposes high-contrast palettes and 3-locale copy for every grade and drill category', () => {
    const grades: readonly ReportCardGrade[] = ['S', 'A', 'B', 'C', 'D'];
    for (const g of grades) {
      const p = getReportCardGradePalette(g);
      expect(p.color).toMatch(/^#/);
      expect(p.bg).toContain('rgba(');
      expect(p.border).toContain('rgba(');
    }

    for (const locale of ['en', 'zh-HK', 'zh-Hans'] as const) {
      const copy = getReportCardCopy(locale);
      expect(copy.title.length).toBeGreaterThan(0);
      expect(Object.keys(copy.drills)).toHaveLength(5);
    }
  });
});
