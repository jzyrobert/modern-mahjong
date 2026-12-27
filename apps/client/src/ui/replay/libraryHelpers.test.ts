import type { CloudReplayListItem } from '@mahjong/protocol';
import { describe, expect, it } from 'vitest';
import { getMessages } from '../../i18n';
import { REPLAY_MESSAGES } from '../../i18n/replay';
import {
  COMMUNITY_REPLAYS_PAGE_SIZE,
  formatCommunityCountLabel,
  formatCommunityMeta,
  mergeCommunityReplayPages,
} from './libraryHelpers';

function makeItem(id: string, views = 1): CloudReplayListItem {
  return {
    id,
    createdAt: 1_700_000_000_000,
    title: `Match ${id}`,
    views,
    sizeBytes: 2048,
  };
}

describe('ui/replay/libraryHelpers', () => {
  it('merges community replay pages while deduplicating by id and preserving order', () => {
    const page1 = [makeItem('AbCdEf0001'), makeItem('AbCdEf0002')];
    const page2 = [makeItem('AbCdEf0002', 99), makeItem('AbCdEf0003'), makeItem('AbCdEf0004')];

    const merged = mergeCommunityReplayPages(page1, page2);
    expect(merged.map((m) => m.id)).toEqual([
      'AbCdEf0001',
      'AbCdEf0002',
      'AbCdEf0003',
      'AbCdEf0004',
    ]);
    // Keeps original page-1 entry on duplicate id so rows do not shift or flicker.
    expect(merged[1]?.views).toBe(1);
    expect(COMMUNITY_REPLAYS_PAGE_SIZE).toBeGreaterThan(0);
  });

  it('formats localized community replay count labels across en, zh-HK, and zh-Hans', () => {
    expect(formatCommunityCountLabel(12, 48, getMessages('en'))).toBe('Showing 12 of 48');
    expect(formatCommunityCountLabel(12, 48, getMessages('zh-HK'))).toBe('已顯示 12 / 48');
    expect(formatCommunityCountLabel(12, 48, getMessages('zh-Hans'))).toBe('已显示 12 / 48');

    // Clamps total >= shown and handles zero/negative inputs defensively.
    expect(formatCommunityCountLabel(10, 5, getMessages('en'))).toBe('Showing 10 of 10');
    expect(formatCommunityCountLabel(-2, -1, getMessages('en'))).toBe('Showing 0 of 0');
  });

  it('deduplicates auto-generated community title metadata while keeping custom titles intact', () => {
    const rEn = REPLAY_MESSAGES.en;
    const auto: CloudReplayListItem = {
      ...makeItem('AbCdEf0010'),
      title: 'SOLO · 2 hands',
      handsCount: 2,
      maxFaan: 1,
      mode: 'solo',
    };
    expect(formatCommunityMeta(auto, rEn)).toBe('1 faan');

    const autoNoFaan: CloudReplayListItem = {
      ...auto,
      title: 'ONLINE · 1 hand',
      handsCount: 1,
      maxFaan: 0,
      mode: 'online',
    };
    expect(formatCommunityMeta(autoNoFaan, rEn)).toBeNull();

    const mismatched: CloudReplayListItem = {
      ...auto,
      title: 'SOLO · 2 hands',
      handsCount: 3,
      mode: 'online',
    };
    expect(formatCommunityMeta(mismatched, rEn)).toBe('3 hands · 1 faan · ONLINE');

    const custom: CloudReplayListItem = {
      ...auto,
      title: 'East 1 Flush Comeback',
      handsCount: 2,
      maxFaan: 8,
      mode: 'online',
    };
    expect(formatCommunityMeta(custom, rEn)).toBe('2 hands · 8 faan · ONLINE');

    const untitled: CloudReplayListItem = {
      ...auto,
      title: null,
      handsCount: 1,
      maxFaan: 3,
      mode: 'lan',
    };
    expect(formatCommunityMeta(untitled, rEn)).toBe('1 hand · 3 faan · LAN');
    expect(formatCommunityMeta(auto, REPLAY_MESSAGES['zh-HK'])).toBe(
      REPLAY_MESSAGES['zh-HK'].topFaan(1),
    );
    expect(formatCommunityMeta(custom, REPLAY_MESSAGES['zh-Hans'])).toBe(
      `${REPLAY_MESSAGES['zh-Hans'].hands(2)} · ${REPLAY_MESSAGES['zh-Hans'].topFaan(8)} · ${REPLAY_MESSAGES['zh-Hans'].mode.online}`,
    );
  });
});
