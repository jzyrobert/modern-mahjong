import { DEFAULT_RULES, emptyState } from '@mahjong/game-logic';
import { act, createElement, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGame } from '../state/game';
import type { JoinInfo } from './join-info';
import type { Transport } from './transport';
import { useReconnectOnForeground } from './use-reconnect';

const { appState } = vi.hoisted(() => ({
  appState: { currentState: 'active', onChange: (_next: string) => {} },
}));

vi.mock('react-native', () => ({
  AppState: {
    get currentState() {
      return appState.currentState;
    },
    addEventListener: (_type: string, cb: (next: string) => void) => {
      appState.onChange = cb;
      return { remove: () => {} };
    },
  },
}));

interface ReactDomRoot {
  render(element: ReactElement): void;
  unmount(): void;
}

interface HarnessProps {
  reconnectInfoRef: { current: JoinInfo | null };
  refusalRef: { current: string | null };
  transportRef?: { current: Transport | null };
  joinOnline: (code: string, opts?: { asSpectator?: boolean }) => void;
  joinLan: (hostUrl: string, code: string) => void;
}

function Harness(props: HarnessProps) {
  useReconnectOnForeground({ transportRef: { current: null }, ...props });
  return null;
}

async function createDomRoot(container: Element): Promise<ReactDomRoot> {
  const mod = (await import('react-dom/client' as string)) as {
    createRoot: (el: Element) => ReactDomRoot;
  };
  return mod.createRoot(container);
}

describe('useReconnectOnForeground', () => {
  let container: HTMLDivElement;
  let root: ReactDomRoot;

  beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    appState.currentState = 'active';
    appState.onChange = () => {};
    useGame.getState().reset();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = await createDomRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  async function mount(props: HarnessProps) {
    await act(async () => {
      root.render(createElement(Harness, props));
    });
  }

  function flipToForeground(from: 'background' | 'inactive' = 'background') {
    act(() => {
      appState.onChange(from);
      appState.onChange('active');
    });
  }

  it('does not phantom re-dial online or LAN joins when no match state is established', async () => {
    const joinOnline = vi.fn();
    const joinLan = vi.fn();
    const reconnectInfoRef: { current: JoinInfo | null } = {
      current: { kind: 'online', host: 'https://server.test', code: 'ABCDE' },
    };
    const refusalRef = { current: null };

    await mount({ reconnectInfoRef, refusalRef, joinOnline, joinLan });
    expect(useGame.getState().state).toBeNull();

    // Abandoned/failed join on `/` followed by switching tabs on `/puzzle` or `/calculator`.
    flipToForeground('background');
    flipToForeground('inactive');
    expect(joinOnline).not.toHaveBeenCalled();
    expect(joinLan).not.toHaveBeenCalled();

    reconnectInfoRef.current = {
      kind: 'lan',
      hostUrl: 'http://192.168.1.42:7777',
      code: 'LAN01',
    };
    flipToForeground('background');
    expect(joinOnline).not.toHaveBeenCalled();
    expect(joinLan).not.toHaveBeenCalled();
  });

  it('re-dials established online (player and spectator) and LAN matches on foreground', async () => {
    const joinOnline = vi.fn();
    const joinLan = vi.fn();
    const reconnectInfoRef: { current: JoinInfo | null } = {
      current: { kind: 'online', host: 'https://server.test', code: 'ABCDE' },
    };
    const refusalRef = { current: null };
    useGame.getState().setState({ ...emptyState(DEFAULT_RULES), phase: 'turn' }, 0);

    await mount({ reconnectInfoRef, refusalRef, joinOnline, joinLan });

    flipToForeground('background');
    expect(joinOnline).toHaveBeenCalledWith('ABCDE', undefined);

    reconnectInfoRef.current = {
      kind: 'online',
      host: 'https://server.test',
      code: 'WATCH',
      spectate: true,
    };
    flipToForeground('inactive');
    expect(joinOnline).toHaveBeenCalledWith('WATCH', { asSpectator: true });

    reconnectInfoRef.current = {
      kind: 'lan',
      hostUrl: 'http://192.168.1.42:7777',
      code: 'LAN01',
    };
    flipToForeground('background');
    expect(joinLan).toHaveBeenCalledWith('http://192.168.1.42:7777', 'LAN01');
  });

  it('skips solo matches, refused joins, and null reconnectInfo even when state is active', async () => {
    const joinOnline = vi.fn();
    const joinLan = vi.fn();
    const reconnectInfoRef: { current: JoinInfo | null } = { current: { kind: 'solo' } };
    const refusalRef: { current: string | null } = { current: null };
    useGame.getState().setState({ ...emptyState(DEFAULT_RULES), phase: 'turn' }, 0);

    await mount({ reconnectInfoRef, refusalRef, joinOnline, joinLan });

    flipToForeground('background');
    expect(joinOnline).not.toHaveBeenCalled();
    expect(joinLan).not.toHaveBeenCalled();

    reconnectInfoRef.current = { kind: 'online', host: 'https://server.test', code: 'ABCDE' };
    refusalRef.current = 'ROOM_FULL';
    flipToForeground('background');
    expect(joinOnline).not.toHaveBeenCalled();

    refusalRef.current = null;
    reconnectInfoRef.current = null;
    flipToForeground('background');
    expect(joinOnline).not.toHaveBeenCalled();
  });

  it('re-dials a lost online match when the network returns, and nothing else', async () => {
    const joinOnline = vi.fn();
    const joinLan = vi.fn();
    const reconnectInfoRef: { current: JoinInfo | null } = {
      current: { kind: 'online', host: 'https://server.test', code: 'ABCDE' },
    };
    const refusalRef: { current: string | null } = { current: null };
    const transportRef: { current: Transport | null } = { current: null };
    await mount({ reconnectInfoRef, refusalRef, transportRef, joinOnline, joinLan });
    const goOnline = () => act(() => void window.dispatchEvent(new Event('online')));

    goOnline(); // No match yet.
    useGame.getState().setState({ ...emptyState(DEFAULT_RULES), phase: 'turn' }, 0);
    transportRef.current = {} as Transport;
    goOnline(); // Still connected.
    transportRef.current = null;
    appState.currentState = 'background';
    goOnline();
    appState.currentState = 'active';
    refusalRef.current = 'SUPERSEDED';
    goOnline();
    expect(joinOnline).not.toHaveBeenCalled();

    refusalRef.current = null;
    goOnline();
    expect(joinOnline.mock.calls).toEqual([['ABCDE', undefined]]);
    expect(joinLan).not.toHaveBeenCalled();
  });
});
