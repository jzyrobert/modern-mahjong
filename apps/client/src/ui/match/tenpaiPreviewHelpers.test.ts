import type { TenpaiWaitEntry } from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { formatWaitStatus, summarizeTenpaiWaits } from './tenpaiPreviewHelpers';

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

  it('formats per-wait status strings clearly', () => {
    expect(formatWaitStatus(qualifying, 3)).toBe('3 left · Ron 3番 / Tsumo 4番');
    expect(formatWaitStatus(blockedAndDead, 3)).toBe(
      '0 left (dead) · Ron 1番 / Tsumo 2番 · < 3番 min',
    );
  });
});
