import {
  buildPlayerReportCard,
  type PlayerReportCard,
  type RecommendedDrillCause,
  type ReportCardPillarId,
} from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { reportCardText } from './reportCard';

const PILLARS: ReportCardPillarId[] = ['efficiency', 'claims', 'defense', 'tenpai'];
const CAUSES: RecommendedDrillCause[] = [
  { kind: 'nothing-played' },
  { kind: 'low-scoring-tenpai' },
  ...PILLARS.map((pillar) => ({ kind: 'lowest-pillar' as const, pillar })),
  { kind: 'broke-seven-pairs', discards: 2 },
  { kind: 'broke-flush', discards: 3 },
  { kind: 'broke-value-pairs', discards: 1 },
];

const nothingPlayed = buildPlayerReportCard([], 0);
function card(cause: RecommendedDrillCause, wins: number): PlayerReportCard {
  const { efficiency, claims, defense, tenpai } = nothingPlayed.pillars;
  return {
    ...nothingPlayed,
    pillars: {
      efficiency: { ...efficiency, accuracyPct: 71, blunderCount: 4 },
      claims: { ...claims, accuracyPct: 62, missedWinCount: 1, missedTenpaiCount: 3 },
      defense: { ...defense, safeDiscardRatePct: 25, highDangerDiscardsMade: wins },
      tenpai: {
        ...tenpai,
        wins,
        handsPlayed: 2,
        gradedTenpaiEntries: wins,
        avgTenpaiGrade: wins ? 'strong' : null,
      },
    },
    strengthPillars: PILLARS,
    focusPillars: PILLARS,
    recommendedDrillCause: cause,
  };
}

describe('reportCardText', () => {
  it('keeps the engine’s own words in English', () => {
    expect(reportCardText(nothingPlayed, 'en')).toEqual({
      strengths: nothingPlayed.strengths,
      focusAreas: nothingPlayed.focusAreas,
      drillReason: nothingPlayed.recommendedDrillReason,
    });
  });

  it.each(['zh-HK', 'zh-Hans'] as const)('leaves nothing in English in %s', (locale) => {
    for (const cause of CAUSES)
      for (const wins of [0, 2]) {
        const { strengths, focusAreas, drillReason } = reportCardText(card(cause, wins), locale);
        expect(strengths).toHaveLength(4);
        expect(focusAreas).toHaveLength(cause.kind === 'nothing-played' ? 1 : 4);
        for (const text of [...strengths, ...focusAreas, drillReason]) {
          expect(text).toMatch(/。$/);
          expect(text).not.toMatch(/[A-Za-z]|（）|，）/);
        }
      }
  });

  it('gives the numbers behind a verdict', () => {
    const { focusAreas, drillReason } = reportCardText(
      card({ kind: 'lowest-pillar', pillar: 'defense' }, 2),
      'zh-HK',
    );
    expect(focusAreas[1]).toBe(
      '改善上碰槓取捨：番數低時忍手，能叫到好糊才上或碰（錯過食糊 1 次、錯過叫糊機會 2 次）。',
    );
    expect(drillReason).toBe(
      '防守是你最弱的一環（受威脅時低危捨牌 25%，打出高危牌 2 次）。練習棄糊防守，應付明顯的威脅。',
    );
  });
});
