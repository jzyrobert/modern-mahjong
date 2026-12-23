import type { CloudReplayListItem } from '@mahjong/protocol';
import type { MessageCatalog } from '../../i18n';

/** Default page size requested per `GET /replays` community page. */
export const COMMUNITY_REPLAYS_PAGE_SIZE = 25;

/**
 * Append a newly fetched community replays page onto `existing`, deduplicating
 * by `id` while preserving existing item order so scrolling never jumps.
 */
export function mergeCommunityReplayPages(
  existing: readonly CloudReplayListItem[],
  incoming: readonly CloudReplayListItem[],
): CloudReplayListItem[] {
  if (incoming.length === 0) return [...existing];
  const seen = new Set<string>();
  const merged: CloudReplayListItem[] = [];
  for (const item of existing) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }
  for (const item of incoming) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }
  return merged;
}

/**
 * Format the localized community replay count indicator (e.g. `"Showing 12 of 48"`).
 */
export function formatCommunityCountLabel(
  shown: number,
  total: number,
  t: Pick<MessageCatalog, 'replaysCommunityCountPrefix' | 'replaysCommunityCountOf'>,
): string {
  const safeShown = Math.max(0, Math.floor(shown));
  const safeTotal = Math.max(safeShown, Math.floor(total));
  return `${t.replaysCommunityCountPrefix} ${safeShown} ${t.replaysCommunityCountOf} ${safeTotal}`;
}
