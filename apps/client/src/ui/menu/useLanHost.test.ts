// @vitest-environment jsdom
import { type ReactNode, act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { useTransport } from '../../net/transport-context';
import { HOST_PORT, useLanHost } from './useLanHost';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  calls: [] as string[],
  platformOS: 'android' as 'android' | 'ios' | 'web',
  lanAvailable: true,
  displayName: 'Host Player',
  matchCode: 'ABCD',
  lanStart: vi.fn(),
  lanAdvertise: vi.fn(),
  startLanHostBridge: vi.fn(),
  stopLanHosting: vi.fn(),
  joinLan: vi.fn(),
}));

vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return mocks.platformOS;
    },
  },
}));

vi.mock('@mahjong/protocol', () => ({
  generateMatchCode: () => mocks.matchCode,
}));

vi.mock('../../i18n', () => ({
  useI18n: () => ({
    t: {
      lanNoAddress: 'No LAN address available',
      lanStartFailed: (msg: string) => `Start failed: ${msg}`,
    },
  }),
}));

vi.mock('../../identity', () => ({
  getDisplayName: () => mocks.displayName,
}));

vi.mock('../../native/lan-server', () => ({
  isLanServerAvailable: () => mocks.lanAvailable,
  start: (opts: { port?: number; wsPath?: string }) => {
    mocks.calls.push('lanStart');
    return mocks.lanStart(opts);
  },
  advertise: (opts: { serviceName: string; port: number }) => {
    mocks.calls.push('lanAdvertise');
    return mocks.lanAdvertise(opts);
  },
}));

vi.mock('../../net/lan-host-bridge', () => ({
  startLanHostBridge: () => {
    mocks.calls.push('startLanHostBridge');
    return mocks.startLanHostBridge();
  },
  stopLanHosting: () => {
    mocks.calls.push('stopLanHosting');
    return mocks.stopLanHosting();
  },
}));

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

type Transport = ReturnType<typeof useTransport>;

function makeTransport(): Transport {
  return {
    joinLan: (hostUrl: string, matchCode: string) => {
      mocks.calls.push('joinLan');
      mocks.joinLan(hostUrl, matchCode);
    },
  } as unknown as Transport;
}

describe('useLanHost', () => {
  let container: HTMLDivElement;
  let root: DomRoot;
  let latest: ReturnType<typeof useLanHost>;

  async function mount(transport: Transport) {
    function Harness() {
      latest = useLanHost(transport);
      return null;
    }
    await act(async () => {
      root.render(createElement(Harness));
    });
  }

  beforeEach(async () => {
    mocks.calls.length = 0;
    mocks.platformOS = 'android';
    mocks.lanAvailable = true;
    mocks.displayName = 'Host Player';
    mocks.matchCode = 'ABCD';
    mocks.lanStart.mockReset();
    mocks.lanAdvertise.mockReset();
    mocks.startLanHostBridge.mockReset();
    mocks.stopLanHosting.mockReset();
    mocks.joinLan.mockReset();

    mocks.stopLanHosting.mockResolvedValue(undefined);
    mocks.lanStart.mockResolvedValue({
      port: HOST_PORT,
      addresses: [`http://192.168.1.42:${HOST_PORT}`],
    });
    mocks.lanAdvertise.mockResolvedValue(undefined);

    const { createRoot } = (await import('react-dom/client' as string)) as {
      createRoot: (el: Element) => DomRoot;
    };
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it('starts LanHostBridge strictly before lanStart so immediate guest connections on bind are not missed', async () => {
    let bridgeAlreadyStartedAtBind = false;
    mocks.lanStart.mockImplementation(async () => {
      bridgeAlreadyStartedAtBind = mocks.startLanHostBridge.mock.calls.length === 1;
      return {
        port: HOST_PORT,
        addresses: [`http://192.168.1.42:${HOST_PORT}`],
      };
    });

    await mount(makeTransport());
    await act(async () => {
      await latest.onHostLan();
    });

    expect(bridgeAlreadyStartedAtBind).toBe(true);
    expect(mocks.calls).toEqual([
      'stopLanHosting',
      'startLanHostBridge',
      'lanStart',
      'lanAdvertise',
      'joinLan',
    ]);
    expect(mocks.lanStart).toHaveBeenCalledWith({ port: HOST_PORT });
    expect(mocks.lanAdvertise).toHaveBeenCalledWith({
      serviceName: 'Host Player',
      port: HOST_PORT,
    });
    expect(mocks.joinLan).toHaveBeenCalledWith(`http://192.168.1.42:${HOST_PORT}`, 'ABCD');
    expect(latest.hostStatus).toBeNull();
    expect(latest.hostError).toBeNull();
  });

  it('calls stopLanHosting in catch when lanStart fails so bridge and server state never leak', async () => {
    mocks.lanStart.mockRejectedValue(new Error('EADDRINUSE'));

    await mount(makeTransport());
    await act(async () => {
      await latest.onHostLan();
    });

    expect(mocks.calls).toEqual([
      'stopLanHosting',
      'startLanHostBridge',
      'lanStart',
      'stopLanHosting',
    ]);
    expect(mocks.lanAdvertise).not.toHaveBeenCalled();
    expect(mocks.joinLan).not.toHaveBeenCalled();
    expect(latest.hostStatus).toBe('Start failed: EADDRINUSE');
    expect(latest.hostError).toBe('Start failed: EADDRINUSE');
  });

  it('calls stopLanHosting in catch when transport.joinLan throws after lanStart succeeds', async () => {
    mocks.joinLan.mockImplementation(() => {
      throw new Error('join failed');
    });

    await mount(makeTransport());
    await act(async () => {
      await latest.onHostLan();
    });

    expect(mocks.calls).toEqual([
      'stopLanHosting',
      'startLanHostBridge',
      'lanStart',
      'lanAdvertise',
      'joinLan',
      'stopLanHosting',
    ]);
    expect(latest.hostError).toBe('Start failed: join failed');
  });

  it('cleans up via stopLanHosting and sets lanNoAddress when lanStart returns no addresses', async () => {
    mocks.lanStart.mockResolvedValue({ port: HOST_PORT, addresses: [] });

    await mount(makeTransport());
    await act(async () => {
      await latest.onHostLan();
    });

    expect(mocks.calls).toEqual([
      'stopLanHosting',
      'startLanHostBridge',
      'lanStart',
      'stopLanHosting',
    ]);
    expect(mocks.lanAdvertise).not.toHaveBeenCalled();
    expect(mocks.joinLan).not.toHaveBeenCalled();
    expect(latest.hostStatus).toBe('No LAN address available');
    expect(latest.hostError).toBe('No LAN address available');
  });

  it('still reports the original startup error when catch cleanup rejects', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.lanStart.mockRejectedValue(new Error('bind refused'));
    mocks.stopLanHosting
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('cleanup error'));

    await mount(makeTransport());
    await act(async () => {
      await latest.onHostLan();
    });

    expect(mocks.stopLanHosting).toHaveBeenCalledTimes(2);
    expect(latest.hostError).toBe('Start failed: bind refused');
    expect(warnSpy).toHaveBeenCalledWith(
      'useLanHost: cleanup after start failure failed',
      expect.any(Error),
    );
  });

  it('guards against overlapping onHostLan calls while starting', async () => {
    let resolveStart: ((res: { port: number; addresses: string[] }) => void) | null = null;
    mocks.lanStart.mockImplementation(
      () =>
        new Promise<{ port: number; addresses: string[] }>((resolve) => {
          resolveStart = resolve;
        }),
    );

    await mount(makeTransport());
    let firstRun: Promise<void> | undefined;
    await act(async () => {
      firstRun = latest.onHostLan();
    });
    expect(latest.hostStatus).toBe('starting');

    await act(async () => {
      await latest.onHostLan();
    });
    expect(mocks.lanStart).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveStart?.({ port: HOST_PORT, addresses: [`http://192.168.1.42:${HOST_PORT}`] });
      await firstRun;
    });
    expect(latest.hostStatus).toBeNull();
  });

  it('computes canHostLan from Platform.OS and isLanServerAvailable', async () => {
    mocks.platformOS = 'android';
    mocks.lanAvailable = true;
    await mount(makeTransport());
    expect(latest.canHostLan).toBe(true);

    mocks.lanAvailable = false;
    await mount(makeTransport());
    expect(latest.canHostLan).toBe(false);

    mocks.platformOS = 'web';
    mocks.lanAvailable = true;
    await mount(makeTransport());
    expect(latest.canHostLan).toBe(false);
  });
});
