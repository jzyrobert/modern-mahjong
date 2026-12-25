import type { GameState, Seat } from '@mahjong/game-logic';
import { type MatchStats, isMatchComplete } from '@mahjong/match-session';
import { safeStorage } from '../safeStorage';
import type { LobbyState } from './game';

/**
 * Persistence layer for solo-match reload survival. Solo has no
 * server snapshot to fall back on (it's an in-process bot loop), so
 * the only way `/match` can rebuild the engine after a reload is to
 * mirror the live state to localStorage on every `setState` /
 * `setLobby` and rehydrate from there on the next mount. The lobby
 * offers the match again when the app was closed in the middle of it.
 *
 * We persist the engine `state`, the lobby projection, the local seat
 * (`you`), and the hand results behind the final standings. Bot skills
 * already round-trip through `mj.settings.v1` (see `state/game.ts`), so
 * the resumed transport just reads them from settings and we don't
 * duplicate them here.
 *
 * Online + LAN matches don't use this — they have their own URL +
 * server-rebind contract (`matchUrlFor` in `net/join-info.ts`).
 *
 * Key bumped on schema changes; on a version mismatch we drop the
 * snapshot rather than mis-restore.
 */

const STORAGE_KEY = 'mj.activeMatch.solo.v1';

export interface SoloSnapshot {
  version: 1;
  state: GameState;
  lobby: LobbyState;
  you: Seat | 'spectator';
  /** Absent in snapshots saved by older app versions. */
  matchStats?: MatchStats | undefined;
}

export function saveSoloSnapshot(snap: Omit<SoloSnapshot, 'version'>): void {
  const payload: SoloSnapshot = { version: 1, ...snap };
  safeStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
}

export function readSoloSnapshot(): SoloSnapshot | null {
  try {
    const raw = safeStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SoloSnapshot>;
    if (parsed.version !== 1) return null;
    if (!parsed.state || !parsed.lobby || parsed.you === undefined) return null;
    return parsed as SoloSnapshot;
  } catch {
    return null;
  }
}

/** The saved match if there is something left to play in it, for the lobby to offer. */
export function readUnfinishedSolo(): SoloSnapshot | null {
  const snap = readSoloSnapshot();
  // App versions that did not save `matchStats` saved tutorial lessons as matches.
  if (!snap?.matchStats || snap.state.phase === 'waiting' || isMatchComplete(snap.state)) {
    return null;
  }
  return snap;
}

export function clearSoloSnapshot(): void {
  safeStorage.removeItem(STORAGE_KEY);
}
