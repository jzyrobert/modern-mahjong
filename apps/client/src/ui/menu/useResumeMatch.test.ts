// @vitest-environment jsdom
import { emptyState } from '@mahjong/game-logic';
import { emptyMatchStats } from '@mahjong/match-session';
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSoloSnapshot, readSoloSnapshot, saveSoloSnapshot } from '../../state/solo-persist';
import { useResumeMatch } from './useResumeMatch';

const joinSoloResumeMock = vi.fn();

type FocusEffect = () => undefined | (() => void);
let activeEffect: FocusEffect | null = null;
let focusCleanup: (() => void) | undefined;

vi.mock('expo-router', async () => {
  const React = await import('react');
  return {
    useFocusEffect: (effect: FocusEffect) => {
      activeEffect = effect;
      React.useEffect(() => {
        focusCleanup = effect();
        return () => {
          focusCleanup?.();
          focusCleanup = undefined;
        };
      }, [effect]);
    },
  };
});

vi.mock('../../net/transport-context', () => ({
  useTransport: () => ({
    joinSoloResume: joinSoloResumeMock,
  }),
}));

const rules = { ...emptyState().rules, matchLength: 'east' as const };

function saveUnfinished(seed: number): void {
  saveSoloSnapshot({
    state: { ...emptyState(rules), phase: 'turn', seed },
    lobby: { players: [], host: null, rules },
    you: 0,
    matchStats: emptyMatchStats(),
  });
}

interface DomRoot {
  render(children: ReturnType<typeof createElement>): void;
  unmount(): void;
}

describe('useResumeMatch', () => {
  let host: HTMLDivElement;
  let root: DomRoot;
  let latest: (() => void) | null;

  function Harness() {
    latest = useResumeMatch();
    return null;
  }

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const { createRoot } = (await import('react-dom/client' as string)) as {
      createRoot: (container: Element) => DomRoot;
    };
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    latest = null;
    activeEffect = null;
    focusCleanup = undefined;
    joinSoloResumeMock.mockReset();
    clearSoloSnapshot();
    localStorage.clear();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    clearSoloSnapshot();
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it('returns null when no unfinished solo snapshot exists', async () => {
    await act(async () => {
      root.render(createElement(Harness));
    });
    expect(latest).toBeNull();
  });

  it('offers the saved match on focus and invokes joinSoloResume when called', async () => {
    saveUnfinished(17);
    await act(async () => {
      root.render(createElement(Harness));
    });
    expect(latest).not.toBeNull();
    latest?.();
    expect(joinSoloResumeMock).toHaveBeenCalledTimes(1);
    expect(joinSoloResumeMock).toHaveBeenCalledWith(
      expect.objectContaining({ version: 1, state: expect.objectContaining({ seed: 17 }) }),
    );
  });

  it('drops the resume action immediately when clearSoloSnapshot runs while focused', async () => {
    saveUnfinished(21);
    await act(async () => {
      root.render(createElement(Harness));
    });
    expect(latest).not.toBeNull();

    // Simulate confirming leave and attempting a replacement online/LAN join
    // that clears the snapshot while remaining focused on `/`.
    await act(async () => {
      clearSoloSnapshot();
    });
    expect(latest).toBeNull();
  });

  it('tracks live save, update, and corrupt-eviction notifications while focused', async () => {
    await act(async () => {
      root.render(createElement(Harness));
    });
    expect(latest).toBeNull();

    await act(async () => {
      saveUnfinished(33);
    });
    expect(latest).not.toBeNull();
    latest?.();
    expect(joinSoloResumeMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ state: expect.objectContaining({ seed: 33 }) }),
    );

    await act(async () => {
      saveUnfinished(44);
    });
    latest?.();
    expect(joinSoloResumeMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ state: expect.objectContaining({ seed: 44 }) }),
    );

    localStorage.setItem('mj.activeMatch.solo.v1', '{"version":1,"broken":true}');
    await act(async () => {
      expect(readSoloSnapshot()).toBeNull();
    });
    expect(latest).toBeNull();
  });

  it('unsubscribes when blurred and re-syncs when refocused', async () => {
    saveUnfinished(55);
    await act(async () => {
      root.render(createElement(Harness));
    });
    expect(latest).not.toBeNull();

    await act(async () => {
      focusCleanup?.();
      focusCleanup = undefined;
    });

    await act(async () => {
      clearSoloSnapshot();
    });
    // Still stale while blurred because subscription was cleaned up.
    expect(latest).not.toBeNull();

    // Refocus re-reads storage and restores live subscription.
    await act(async () => {
      focusCleanup = activeEffect?.();
    });
    expect(latest).toBeNull();
  });
});
