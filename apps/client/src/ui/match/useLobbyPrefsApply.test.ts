import { type Action, DEFAULT_RULES, type RuleConfig } from '@mahjong/game-logic';
import type { PublicPlayer } from '@mahjong/protocol';
import { type ReactElement, act, createElement } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { type LobbyState, useGame } from '../../state/game';
import { useLobbyPrefsApply } from './useLobbyPrefsApply';

const onAction = vi.fn<(action: Action) => void>();
let root: { render(element: ReactElement): void; unmount(): void };

function WaitingRoom({ lobby, rules }: { lobby: LobbyState | null; rules: RuleConfig }) {
  useLobbyPrefsApply(lobby, 1, rules, onAction);
  return null;
}

/** Seat 1 is the user; seat 0 is another person, or an open seat. */
function lobbyWith(host: 0 | 1, otherSeated: boolean): LobbyState {
  const player = (seat: 0 | 1, connected: boolean): PublicPlayer => ({
    playerId: `seat-${seat}`,
    displayName: `P${seat}`,
    seat,
    connected,
    isBot: false,
  });
  return {
    players: [player(0, otherSeated), player(1, true)],
    host: `seat-${host}`,
    rules: DEFAULT_RULES,
  };
}

async function show(lobby: LobbyState | null, rules = DEFAULT_RULES): Promise<void> {
  await act(async () => root.render(createElement(WaitingRoom, { lobby, rules })));
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  onAction.mockClear();
  useGame.getState().setSettings({ lobbyRulePrefs: { faanMin: 3, turnTimeoutMs: 30_000 } });
  const dom = (await import('react-dom/client' as string)) as {
    createRoot(container: Element): typeof root;
  };
  root = dom.createRoot(document.createElement('div'));
});

afterEach(async () => {
  await act(async () => root.unmount());
  localStorage.clear();
  vi.unstubAllGlobals();
});

test('the player who opens a table gets their saved rules, once', async () => {
  await show(null);
  expect(onAction).not.toHaveBeenCalled();
  await show(lobbyWith(1, false));
  await show(lobbyWith(1, false));
  expect(onAction.mock.calls).toEqual([
    [{ t: 'setRules', rules: { faanMin: 3, turnTimeoutMs: 30_000 } }],
  ]);
});

test('a guest who becomes host keeps the rules of the table', async () => {
  await show(lobbyWith(0, true));
  await show(lobbyWith(1, true));
  await show(lobbyWith(1, false));
  expect(onAction).not.toHaveBeenCalled();
});

test('a host who comes back to a table with others at it keeps its rules', async () => {
  await show(lobbyWith(1, true));
  expect(onAction).not.toHaveBeenCalled();
});

test('rules that already differ from the defaults are left alone', async () => {
  await show(lobbyWith(1, false), { ...DEFAULT_RULES, turnTimeoutMs: 800 });
  expect(onAction).not.toHaveBeenCalled();
});
