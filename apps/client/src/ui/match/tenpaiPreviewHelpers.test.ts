import type { TenpaiGrade, TenpaiQualityGrade, TenpaiWaitEntry } from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { getMessages } from '../../i18n';
import { MATCH_MESSAGES } from '../../i18n/match';
import {
  countWaitOptions,
  formatTenpaiGradeBadge,
  formatTenpaiGradeLabel,
  formatWaitStatus,
  getTenpaiGradePalette,
  resolveTenpaiCallout,
  summarizeTenpaiWaits,
  waitLimitLabel,
} from './tenpaiPreviewHelpers';

describe('tenpaiPreviewHelpers', () => {
  const qualifying: TenpaiWaitEntry = {
    face: { kind: 'suit', suit: 'man', rank: 4, copy: 0 },
    remainingCopies: 3,
    ronFaan: 3,
    ronEntries: [{ name: '混一色', english: 'Half Flush', faan: 3, tiles: [] }],
    tsumoFaan: 4,
    tsumoEntries: [
      { name: '混一色', english: 'Half Flush', faan: 3, tiles: [] },
      { name: '自摸', english: 'Self-Draw', faan: 1, tiles: [] },
    ],
    meetsFaanMin: true,
  };

  const blockedAndDead: TenpaiWaitEntry = {
    face: { kind: 'suit', suit: 'man', rank: 7, copy: 0 },
    remainingCopies: 0,
    ronFaan: 1,
    ronEntries: [{ name: '平和', english: 'All Sequences', faan: 1, tiles: [] }],
    tsumoFaan: 2,
    tsumoEntries: [
      { name: '平和', english: 'All Sequences', faan: 1, tiles: [] },
      { name: '自摸', english: 'Self-Draw', faan: 1, tiles: [] },
    ],
    meetsFaanMin: false,
  };

  it('summarizes total live copies, max faan, and qualifying/blocked/dead flags', () => {
    expect(summarizeTenpaiWaits([qualifying, blockedAndDead])).toEqual({
      totalLiveCopies: 3,
      maxRonFaan: 3,
      maxTsumoFaan: 4,
      hasQualifyingWait: true,
      hasBlockedWait: true,
      hasDeadWait: true,
    });
  });

  it('counts each qualifying copy once and distinguishes the two win methods', () => {
    const drawOnly = { ...qualifying, ronFaan: 2, tsumoFaan: 3 };
    const blocked = { ...blockedAndDead, remainingCopies: 4 };
    expect(countWaitOptions([qualifying, drawOnly, blocked, blockedAndDead], 3)).toEqual({
      unseen: 10,
      qualifying: 6,
      selfDraw: 6,
      onDiscard: 3,
    });
    for (const locale of ['en', 'zh-HK', 'zh-Hans'] as const) {
      const t = getMessages(locale);
      expect(waitLimitLabel([blockedAndDead], 3, t)).toBe(t.tenpaiDead);
      expect(waitLimitLabel([qualifying], 3, t)).toBeNull();
      expect(waitLimitLabel([drawOnly], 3, t)).toBe(t.tenpaiSelfDrawOnly);
      expect(waitLimitLabel([drawOnly], 0, t)).toBeNull();
      expect(waitLimitLabel([blocked], 3, t)).toBe(t.calcBelowMinFaan);
      expect(waitLimitLabel([drawOnly, blocked], 3, t)).toBe(t.tenpaiRestricted);
      expect(waitLimitLabel([drawOnly, qualifying], 3, t)).toBe(t.tenpaiMixedMethods);
    }
  });

  it('formats per-wait status strings clearly', () => {
    const m = MATCH_MESSAGES.en;
    expect(formatWaitStatus(qualifying, 3, m)).toBe(
      '3 unseen · Discard win 3 faan · Self-draw 4 faan',
    );
    expect(formatWaitStatus(blockedAndDead, 3, m)).toBe(
      '0 unseen (dead) · Discard win 1 faan · Self-draw 2 faan · Below 3 faan minimum',
    );
  });

  it('formats Tenpai Quality grade palettes and badges across all 5 grades and 3 locales', () => {
    const grades: readonly TenpaiGrade[] = ['elite', 'strong', 'playable', 'weak', 'dead'];
    for (const locale of ['en', 'zh-HK', 'zh-Hans'] as const) {
      const t = getMessages(locale);
      for (const grade of grades) {
        const palette = getTenpaiGradePalette(grade);
        expect(palette.color).toMatch(/^#/);
        expect(palette.bg).toContain('rgba(');
        expect(palette.border).toContain('rgba(');
        expect(formatTenpaiGradeLabel(grade, t).trim().length).toBeGreaterThan(0);
      }
    }

    const en = getMessages('en');
    const strong: TenpaiQualityGrade = {
      grade: 'strong',
      totalLiveCopies: 8,
      scorableLiveCopies: 8,
      maxFaan: 4,
      minScorableFaan: 3,
      waitShape: null,
      reasons: ['wide-wait'],
    };
    expect(formatTenpaiGradeBadge(strong, en)).toBe('Strong · 8 unseen');
    expect(formatTenpaiGradeBadge(strong, en, en.tenpaiSelfDrawOnly)).toBe(
      'Strong · 8 unseen · Self-draw only',
    );

    const partial: TenpaiQualityGrade = {
      grade: 'playable',
      totalLiveCopies: 7,
      scorableLiveCopies: 3,
      maxFaan: 3,
      minScorableFaan: 3,
      waitShape: null,
      reasons: ['partial-scorable'],
    };
    expect(formatTenpaiGradeBadge(partial, en)).toBe('Playable · 3/7 unseen');
    expect(formatTenpaiGradeBadge(partial, en, en.tenpaiRestricted)).toBe('Playable · 3/7 unseen');
  });

  it('resolves advisory callouts for dead waits and minimum-faan failures', () => {
    const en = getMessages('en');
    const cleanSummary = summarizeTenpaiWaits([qualifying]);
    const mixedSummary = summarizeTenpaiWaits([qualifying, blockedAndDead]);
    const deadSummary = summarizeTenpaiWaits([blockedAndDead]);

    const healthyGrade: TenpaiQualityGrade = {
      grade: 'strong',
      totalLiveCopies: 8,
      scorableLiveCopies: 8,
      maxFaan: 4,
      minScorableFaan: 3,
      waitShape: null,
      reasons: ['wide-wait'],
    };
    expect(resolveTenpaiCallout(healthyGrade, cleanSummary, en)).toBeNull();

    const noLiveGrade: TenpaiQualityGrade = {
      grade: 'dead',
      totalLiveCopies: 0,
      scorableLiveCopies: 0,
      maxFaan: 2,
      minScorableFaan: null,
      waitShape: null,
      reasons: ['no-live-waits'],
    };
    expect(resolveTenpaiCallout(noLiveGrade, deadSummary, en)).toBe(en.tenpaiCalloutNoLive);

    const belowMinGrade: TenpaiQualityGrade = {
      grade: 'dead',
      totalLiveCopies: 4,
      scorableLiveCopies: 0,
      maxFaan: 2,
      minScorableFaan: null,
      waitShape: null,
      reasons: ['below-faan-min'],
    };
    expect(resolveTenpaiCallout(belowMinGrade, deadSummary, en)).toBe(en.tenpaiCalloutBelowMin);

    const partialDeadGrade: TenpaiQualityGrade = {
      grade: 'playable',
      totalLiveCopies: 3,
      scorableLiveCopies: 3,
      maxFaan: 4,
      minScorableFaan: 3,
      waitShape: null,
      reasons: [],
    };
    expect(resolveTenpaiCallout(partialDeadGrade, mixedSummary, en)).toBe(en.tenpaiCalloutHasDead);

    const partialScorableGrade: TenpaiQualityGrade = {
      grade: 'playable',
      totalLiveCopies: 6,
      scorableLiveCopies: 3,
      maxFaan: 4,
      minScorableFaan: 3,
      waitShape: null,
      reasons: ['partial-scorable'],
    };
    expect(resolveTenpaiCallout(partialScorableGrade, cleanSummary, en)).toBe(
      en.tenpaiCalloutPartialScorable,
    );
  });
});
