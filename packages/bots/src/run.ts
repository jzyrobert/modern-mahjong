import { type Action, type GameState, type Seat, scoredTsumoFaan } from '@mahjong/game-logic';
import type { Bot } from './index.js';

const TICK_LIMIT = 16;

/**
 * Drive bot-controlled seats forward while it's their turn (draw, try a
 * self-draw win, otherwise discard). Claim-window submissions are handled
 * by callers — server holds bots until humans submit; solo fires them
 * synchronously.
 */
export function runBotTurns(
  getState: () => GameState,
  bots: Record<Seat, Bot | null>,
  apply: (action: Action) => void,
): void {
  for (let i = 0; i < TICK_LIMIT; i++) {
    if (!tickOnce(getState, bots, apply)) return;
  }
}

function tickOnce(
  getState: () => GameState,
  bots: Record<Seat, Bot | null>,
  apply: (action: Action) => void,
): boolean {
  const state = getState();
  if (state.phase !== 'turn') return false;
  const seat = state.turn;
  const bot = bots[seat];
  if (!bot) return false;
  if (!state.hasDrawn) {
    apply({ t: 'draw', seat });
    if (getState().phase !== 'turn') return true;
  }
  const latest = getState();
  if (scoredTsumoFaan(latest, seat) !== null) {
    apply({ t: 'declareWin', seat, selfDraw: true });
    return true;
  }
  const tile = bot.pickDiscard({ state: latest, seat });
  apply({ t: 'discard', seat, tile });
  return true;
}
