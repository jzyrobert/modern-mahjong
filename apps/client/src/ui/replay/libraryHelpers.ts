import type { CloudReplayListItem } from '@mahjong/protocol';
import type { MessageCatalog } from '../../i18n';
import type { ReplayMessages } from '../../i18n/replay';

const AUTO_SHARED_TITLE_RE = /^(ONLINE|SOLO|LAN) · (\d+) hands?$/;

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

/**
 * Format community row metadata while omitting hands/mode fields already shown
 * in an auto-generated title (`"SOLO · 2 hands"`). Custom titles keep full metadata.
 */
export function formatCommunityMeta(item: CloudReplayListItem, r: ReplayMessages): string | null {
  const match = item.title ? AUTO_SHARED_TITLE_RE.exec(item.title) : null;
  const titleMode = match?.[1]?.toLowerCase();
  const titleHands = match?.[2] ? Number(match[2]) : null;
  const parts: string[] = [];
  if (
    typeof item.handsCount === 'number' &&
    item.handsCount > 0 &&
    item.handsCount !== titleHands
  ) {
    parts.push(r.hands(item.handsCount));
  }
  if (typeof item.maxFaan === 'number' && item.maxFaan > 0) {
    parts.push(r.topFaan(item.maxFaan));
  }
  if (
    (item.mode === 'online' || item.mode === 'solo' || item.mode === 'lan') &&
    item.mode !== titleMode
  ) {
    parts.push(r.mode[item.mode]);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
