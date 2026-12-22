import {
  type GameState,
  type Seat,
  type TurnCoachingHint,
  getTurnCoachingHint,
} from '@mahjong/game-logic';

export interface PracticeHintGate {
  enabled: boolean;
  isSolo: boolean;
  tutorialActive: boolean;
  state: GameState | null;
  seat: Seat | null;
}

/**
 * Practice coaching hints are strictly opt-in AND strictly solo-only:
 * never shown in online/LAN multiplayer, never shown during scripted
 * tutorials, and only shown during the human player's active post-draw turn.
 */
export function shouldShowPracticeHint({
  enabled,
  isSolo,
  tutorialActive,
  state,
  seat,
}: PracticeHintGate): boolean {
  if (!enabled || !isSolo || tutorialActive) return false;
  if (!state || seat === null) return false;
  if (state.phase !== 'turn' || state.turn !== seat || !state.hasDrawn) return false;
  return state.hands[seat].length > 0;
}

/** Compute the live coaching hint for the solo player's current turn. */
export function buildPracticeHint(state: GameState, seat: Seat): TurnCoachingHint {
  return getTurnCoachingHint(state, seat);
}
