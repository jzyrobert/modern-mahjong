import type { ListLobbiesResponse, LobbySummary } from '@mahjong/protocol';
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LobbyListFilters } from '../net/lobby-filters';
import { BrowseLobbyModal } from './BrowseLobbyModal';

const transportMock = vi.hoisted(() => {
  const fetchOpenLobbies =
    vi.fn<(filters?: LobbyListFilters) => Promise<ListLobbiesResponse | null>>();
  return { fetchOpenLobbies };
});
const fetchOpenLobbiesMock = transportMock.fetchOpenLobbies;

const uiMock = vi.hoisted(() => ({
  width: 1280,
  height: 800,
  lastModalProps: null as {
    placement?: string | undefined;
    variant?: string | undefined;
    maxWidth?: number | undefined;
  } | null,
}));

vi.mock('../net/transport-context', () => ({
  useTransport: () => transportMock,
}));

vi.mock('./Modal', () => ({
  Modal: ({
    open,
    children,
    placement,
    variant,
    maxWidth,
  }: {
    open: boolean;
    children?: ReactNode;
    placement?: string;
    variant?: string;
    maxWidth?: number;
  }) => {
    uiMock.lastModalProps = { placement, variant, maxWidth };
    return open ? <div data-testid="browse-modal-root">{children}</div> : null;
  },
}));

vi.mock('./menu/MenuButtons', () => ({
  GlassButton: ({ children, onPress }: { children?: ReactNode; onPress?: () => void }) => (
    <button type="button" onClick={onPress}>
      {children}
    </button>
  ),
  GoldButton: ({ children, onPress }: { children?: ReactNode; onPress?: () => void }) => (
    <button type="button" onClick={onPress}>
      {children}
    </button>
  ),
  Pill: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));

vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  Pressable: ({
    children,
    onPress,
    testID,
    accessibilityRole,
    'aria-checked': ariaChecked,
  }: {
    children?: ReactNode | ((state: { pressed: boolean }) => ReactNode);
    onPress?: () => void;
    testID?: string;
    accessibilityRole?: string;
    'aria-checked'?: boolean;
  }) => (
    <button
      type="button"
      data-testid={testID}
      role={accessibilityRole}
      aria-checked={ariaChecked}
      onClick={onPress}
    >
      {typeof children === 'function' ? children({ pressed: false }) : children}
    </button>
  ),
  ScrollView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  useWindowDimensions: () => ({ width: uiMock.width, height: uiMock.height }),
  View: ({ children, testID }: { children?: ReactNode; testID?: string }) => (
    <div data-testid={testID}>{children}</div>
  ),
}));

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeLobby(code: string, hostName: string): LobbySummary {
  return {
    code,
    hostName,
    humanCount: 1,
    botCount: 1,
    totalSeats: 4,
    isInProgress: false,
    rules: {
      faanMin: 3,
      allowSevenPairs: true,
      allowThirteenOrphans: true,
      turnTimeoutMs: 20_000,
      claimWindowMs: 5_000,
    },
  };
}

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

describe('BrowseLobbyModal fetch-race guards', () => {
  let host: HTMLDivElement;
  let root: DomRoot;
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    fetchOpenLobbiesMock.mockReset();
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { createRoot } = (await import('react-dom/client' as string)) as {
      createRoot: (container: Element) => DomRoot;
    };
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    consoleErrorSpy.mockRestore();
    vi.unstubAllGlobals();
  });

  it('ignores a slower earlier filter response when a newer filter finishes first', async () => {
    const first = createDeferred<ListLobbiesResponse | null>();
    const second = createDeferred<ListLobbiesResponse | null>();
    fetchOpenLobbiesMock.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    await act(async () => {
      root.render(<BrowseLobbyModal open onClose={() => {}} onJoin={() => {}} />);
    });
    expect(fetchOpenLobbiesMock).toHaveBeenCalledTimes(1);

    const openSeatsBtn = host.querySelector(
      '[data-testid="lobby-filter-open-seats"]',
    ) as HTMLButtonElement;
    await act(async () => {
      openSeatsBtn.click();
    });
    expect(fetchOpenLobbiesMock).toHaveBeenCalledTimes(2);
    expect(fetchOpenLobbiesMock).toHaveBeenLastCalledWith({ hasOpenSeat: true });

    await act(async () => {
      second.resolve({ lobbies: [makeLobby('NEW01', 'NewHost')] });
    });
    expect(host.textContent).toContain('NewHost');
    expect(host.textContent).toContain('#NEW01');

    // Late response for the old unfiltered request must NOT overwrite newer results.
    await act(async () => {
      first.resolve({ lobbies: [makeLobby('OLD01', 'OldHost')] });
    });
    expect(host.textContent).toContain('NewHost');
    expect(host.textContent).toContain('#NEW01');
    expect(host.textContent).not.toContain('OldHost');
    expect(host.textContent).not.toContain('#OLD01');
  });

  it('ignores stale responses superseded by a manual Refresh click', async () => {
    const initial = createDeferred<ListLobbiesResponse | null>();
    const refreshed = createDeferred<ListLobbiesResponse | null>();
    fetchOpenLobbiesMock
      .mockReturnValueOnce(initial.promise)
      .mockReturnValueOnce(refreshed.promise);

    await act(async () => {
      root.render(<BrowseLobbyModal open onClose={() => {}} onJoin={() => {}} />);
    });

    const refreshBtn = Array.from(host.querySelectorAll('button')).find(
      (b) => b.textContent === 'Refresh',
    ) as HTMLButtonElement;
    await act(async () => {
      refreshBtn.click();
    });
    expect(fetchOpenLobbiesMock).toHaveBeenCalledTimes(2);

    await act(async () => {
      refreshed.resolve({ lobbies: [makeLobby('FRSH1', 'FreshHost')] });
    });
    expect(host.textContent).toContain('FreshHost');

    await act(async () => {
      initial.resolve({ lobbies: [makeLobby('STAL1', 'StaleHost')] });
    });
    expect(host.textContent).toContain('FreshHost');
    expect(host.textContent).not.toContain('StaleHost');
  });

  it('ignores stale rejections after a newer filter succeeds', async () => {
    const first = createDeferred<ListLobbiesResponse | null>();
    const second = createDeferred<ListLobbiesResponse | null>();
    fetchOpenLobbiesMock.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    await act(async () => {
      root.render(<BrowseLobbyModal open onClose={() => {}} onJoin={() => {}} />);
    });

    const faan3Btn = host.querySelector('[data-testid="lobby-filter-faan-3"]') as HTMLButtonElement;
    await act(async () => {
      faan3Btn.click();
    });

    await act(async () => {
      second.resolve({ lobbies: [makeLobby('GOOD1', 'GoodHost')] });
    });
    expect(host.textContent).toContain('GoodHost');

    await act(async () => {
      first.reject(new Error('network blip'));
    });
    expect(host.textContent).toContain('GoodHost');
    expect(host.textContent).not.toContain("Couldn't reach the lobby browser");
  });

  it('ignores in-flight responses that settle after modal close and unmount', async () => {
    const pendingClose = createDeferred<ListLobbiesResponse | null>();
    const pendingUnmount = createDeferred<ListLobbiesResponse | null>();
    fetchOpenLobbiesMock
      .mockReturnValueOnce(pendingClose.promise)
      .mockReturnValueOnce(pendingUnmount.promise);

    await act(async () => {
      root.render(<BrowseLobbyModal open onClose={() => {}} onJoin={() => {}} />);
    });
    await act(async () => {
      root.render(<BrowseLobbyModal open={false} onClose={() => {}} onJoin={() => {}} />);
    });
    await act(async () => {
      pendingClose.resolve({ lobbies: [makeLobby('LATE1', 'LateHost')] });
    });
    expect(host.textContent).toBe('');

    // Reopen, unmount mid-flight, then resolve the orphaned request.
    await act(async () => {
      root.render(<BrowseLobbyModal open onClose={() => {}} onJoin={() => {}} />);
    });
    await act(async () => {
      root.unmount();
    });
    await act(async () => {
      pendingUnmount.resolve({ lobbies: [makeLobby('DEAD1', 'DeadHost')] });
    });

    expect(consoleErrorSpy).not.toHaveBeenCalled();

    // Recreate root for afterEach cleanup.
    const { createRoot } = (await import('react-dom/client' as string)) as {
      createRoot: (container: Element) => DomRoot;
    };
    root = createRoot(host);
  });

  it('surfaces error banner when the active fetch fails', async () => {
    fetchOpenLobbiesMock.mockRejectedValueOnce(new Error('server down'));

    await act(async () => {
      root.render(<BrowseLobbyModal open onClose={() => {}} onJoin={() => {}} />);
    });
    expect(host.textContent).toContain("Couldn't reach the lobby browser");
  });

  it('uses glass modal chrome with adaptive placement across desktop, portrait, and landscape', async () => {
    fetchOpenLobbiesMock.mockResolvedValue({ lobbies: [] });

    uiMock.width = 1280;
    uiMock.height = 800;
    await act(async () => {
      root.render(<BrowseLobbyModal open onClose={() => {}} onJoin={() => {}} />);
    });
    expect(uiMock.lastModalProps).toMatchObject({ variant: 'glass', placement: 'center' });

    uiMock.width = 390;
    uiMock.height = 844;
    await act(async () => {
      root.render(<BrowseLobbyModal open onClose={() => {}} onJoin={() => {}} />);
    });
    expect(uiMock.lastModalProps).toMatchObject({ variant: 'glass', placement: 'bottom' });

    uiMock.width = 844;
    uiMock.height = 390;
    await act(async () => {
      root.render(<BrowseLobbyModal open onClose={() => {}} onJoin={() => {}} />);
    });
    expect(uiMock.lastModalProps).toMatchObject({ variant: 'glass', placement: 'bottom' });
  });

  it('shows Join only when seats are open and keeps Watch operable for filled rooms', async () => {
    const fullLobby: LobbySummary = {
      ...makeLobby('FULL1', 'FullHost'),
      humanCount: 4,
      botCount: 0,
      totalSeats: 4,
      isInProgress: true,
    };
    const openLobby = makeLobby('OPEN1', 'OpenHost');
    const onJoin = vi.fn();
    const onClose = vi.fn();
    fetchOpenLobbiesMock.mockResolvedValueOnce({ lobbies: [fullLobby, openLobby] });

    await act(async () => {
      root.render(<BrowseLobbyModal open onClose={onClose} onJoin={onJoin} />);
    });

    const buttons = Array.from(host.querySelectorAll('button'));
    expect(buttons.filter((b) => b.textContent === 'Join')).toHaveLength(1);
    const watchButtons = buttons.filter((b) => b.textContent === 'Watch');
    expect(watchButtons).toHaveLength(2);

    await act(async () => {
      watchButtons[0]!.click();
    });
    expect(onJoin).toHaveBeenCalledWith('FULL1', { asSpectator: true });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
