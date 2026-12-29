import { type Action, DEFAULT_RULES, type RuleConfig, type Seat } from '@mahjong/game-logic';
import { useEffect, useRef } from 'react';
import { isSeatHost, type LobbyState, useGame } from '../../state/game';

/**
 * Apply the user's saved lobby rules (`faanMin` + `turnTimeoutMs`) to a table
 * they have just opened, once per visit to the waiting room. A new table boots
 * with `DEFAULT_RULES`; after that every edit in the rule editors changes the
 * engine and the saved rules together.
 *
 * Only the first lobby this player sees counts, and only when they host it with
 * no other person seated. A guest who becomes host later, or who reloads after
 * that, takes over a table whose rules everyone has already seen.
 *
 * The rules are also left alone once they differ from `DEFAULT_RULES`: a
 * restored table keeps its own, and the `__MAHJONG_TEST_TURN_TIMEOUT_MS__`
 * hatch keeps its timer.
 */
export function useLobbyPrefsApply(
  lobby: LobbyState | null,
  seat: Seat | null,
  rules: RuleConfig,
  onAction: (a: Action) => void,
): void {
  const seenLobby = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: everything else is read once, from the first lobby where our seat is known. Listing `rules` would run this again after each edit in the rule editor.
  useEffect(() => {
    if (!lobby || seat === null || seenLobby.current) return;
    seenLobby.current = true;
    const othersSeated = lobby.players.some((p) => p.connected && !p.isBot && p.seat !== seat);
    if (!isSeatHost(lobby, seat) || othersSeated) return;
    // Read live: a render can pass between the store changing and this effect.
    const { state, settings } = useGame.getState();
    const { faanMin, turnTimeoutMs } = settings.lobbyRulePrefs;
    const live = state?.rules ?? rules;
    const looksFresh =
      live.faanMin === DEFAULT_RULES.faanMin && live.turnTimeoutMs === DEFAULT_RULES.turnTimeoutMs;
    if (looksFresh && (live.faanMin !== faanMin || live.turnTimeoutMs !== turnTimeoutMs)) {
      onAction({ t: 'setRules', rules: { faanMin, turnTimeoutMs } });
    }
  }, [lobby, seat]);
}
