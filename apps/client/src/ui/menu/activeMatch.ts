import { isActiveMatchState, useGame } from '../../state/game';
import { readUnfinishedSolo } from '../../state/solo-persist';
import { useTutorial } from '../../state/tutorial';

export type PendingLeaveAction =
  | { kind: 'solo' }
  | { kind: 'join'; code: string; asSpectator?: boolean };

/**
 * True when starting a new solo match or following an invite link would drop
 * an in-progress match (either currently live in memory outside a tutorial, or
 * saved locally as an unfinished solo match when `includeSavedSolo` is true).
 */
export function hasActiveMatchToConfirm(opts?: { includeSavedSolo?: boolean }): boolean {
  const { active, justCompleted } = useTutorial.getState();
  const inTutorial = active !== null || justCompleted !== null;
  if (!inTutorial && isActiveMatchState(useGame.getState().state)) return true;
  if (opts?.includeSavedSolo && readUnfinishedSolo() !== null) return true;
  return false;
}
