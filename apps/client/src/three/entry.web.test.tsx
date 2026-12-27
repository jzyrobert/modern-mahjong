// @vitest-environment jsdom
import { act, Component, lazy, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

class RootCatcher extends Component<
  { onCatch: (error: Error) => void; children: ReactNode },
  { caught: Error | null }
> {
  override state: { caught: Error | null } = { caught: null };

  static getDerivedStateFromError(error: Error) {
    return { caught: error };
  }

  override componentDidCatch(error: Error): void {
    this.props.onCatch(error);
  }

  override render(): ReactNode {
    if (this.state.caught) return <div data-testid="root-error">{this.state.caught.message}</div>;
    return this.props.children;
  }
}

async function mountRoot(container: Element): Promise<DomRoot> {
  const { createRoot } = (await import('react-dom/client' as string)) as {
    createRoot: (el: Element) => DomRoot;
  };
  return createRoot(container);
}

async function flushAsync(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await Promise.resolve();
  });
}

describe('entry.web lazy3D recovery and error boundaries', () => {
  let host: HTMLDivElement;
  let root: DomRoot;
  let warnSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    vi.resetModules();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    host = document.createElement('div');
    document.body.appendChild(host);
    root = await mountRoot(host);
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    warnSpy.mockRestore();
    errorSpy.mockRestore();
    vi.doUnmock('./scenes.web');
    vi.doUnmock('./menu/Menu3DBackdrop');
    vi.unstubAllGlobals();
  });

  function mockScenes(loadImpl: () => Promise<Record<string, unknown>>) {
    vi.doMock('./menu/Menu3DBackdrop', () => ({
      Menu3DHero: () => null,
    }));
    vi.doMock('./scenes.web', () => loadImpl());
  }

  it('resets poisoned scenesPromise on loadScenes failure and resolves on retry', async () => {
    let attempts = 0;
    const okModule = {
      HeroSceneView: () => null,
      ReplayShelf3D: () => <div data-testid="shelf-3d" />,
      ReplayTable3D: () => <div data-testid="replay-table-3d" />,
      SettingsPreview3D: () => <div data-testid="preview-3d" />,
      Table3DShell: () => <div data-testid="table-3d" />,
      LobbyGlass: () => <div data-testid="lobby-3d" />,
      Tutorial3D: () => <div data-testid="tutorial-3d" />,
    };
    mockScenes(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('chunk 404');
      return okModule;
    });

    const { loadScenes } = await import('./entry.web');

    // Note: Vitest wraps errors thrown by `vi.doMock` factories in its own
    // mock-module Error, so assert rejection + attempt count + recovery.
    await expect(loadScenes()).rejects.toBeInstanceOf(Error);
    expect(attempts).toBe(1);

    const recovered = await loadScenes();
    expect(attempts).toBe(2);
    expect(recovered.SettingsPreview3D).toBe(okModule.SettingsPreview3D);
    // Subsequent calls reuse the resolved promise.
    expect(await loadScenes()).toBe(recovered);
    expect(attempts).toBe(2);
  });

  it('preload3DScenes emits zero unhandled rejections and leaves retry clean', async () => {
    let attempts = 0;
    const okModule = {
      HeroSceneView: () => null,
      ReplayShelf3D: () => null,
      ReplayTable3D: () => null,
      SettingsPreview3D: () => null,
      Table3DShell: () => null,
      LobbyGlass: () => null,
      Tutorial3D: () => null,
    };
    mockScenes(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('offline preload');
      return okModule;
    });

    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      const { loadScenes, preload3DScenes } = await import('./entry.web');
      preload3DScenes();
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(unhandled).toHaveLength(0);
      expect(attempts).toBe(1);

      const loaded = await loadScenes();
      expect(attempts).toBe(2);
      expect(loaded.Table3DShell).toBe(okModule.Table3DShell);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('Lazy3DErrorBoundary catches synchronous render throws without reaching the root boundary', async () => {
    mockScenes(async () => ({}));
    const { Lazy3DErrorBoundary } = await import('./entry.web');
    const rootCatch = vi.fn();
    const onError = vi.fn();

    function Boom(): ReactNode {
      throw new Error('webgl boom');
    }

    await act(async () => {
      root.render(
        <RootCatcher onCatch={rootCatch}>
          <Lazy3DErrorBoundary fallback={<div data-testid="fallback">2D</div>} onError={onError}>
            <Boom />
          </Lazy3DErrorBoundary>
        </RootCatcher>,
      );
    });

    expect(host.querySelector('[data-testid="fallback"]')?.textContent).toBe('2D');
    expect(host.querySelector('[data-testid="root-error"]')).toBeNull();
    expect(rootCatch).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]?.[0]).toBeInstanceOf(Error);
    expect((onError.mock.calls[0]?.[0] as Error | undefined)?.message).toBe('webgl boom');
  });

  it('Lazy3DErrorBoundary catches rejected React.lazy chunks without reaching the root boundary', async () => {
    mockScenes(async () => ({}));
    const { Lazy3DErrorBoundary } = await import('./entry.web');
    const rootCatch = vi.fn();
    const FailingLazy = lazy(() => Promise.reject(new Error('sw rollover 404')));

    await act(async () => {
      root.render(
        <RootCatcher onCatch={rootCatch}>
          <Lazy3DErrorBoundary fallback={<div data-testid="lazy-fallback">safe</div>}>
            <FailingLazy />
          </Lazy3DErrorBoundary>
        </RootCatcher>,
      );
    });
    await flushAsync();

    expect(host.querySelector('[data-testid="lazy-fallback"]')?.textContent).toBe('safe');
    expect(rootCatch).not.toHaveBeenCalled();
  });

  it('SettingsPreview3D falls back on chunk rejection and recovers on remount', async () => {
    let attempts = 0;
    mockScenes(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('preview chunk failed');
      return {
        HeroSceneView: () => null,
        ReplayShelf3D: () => null,
        ReplayTable3D: () => null,
        SettingsPreview3D: () => <div data-testid="settings-3d-ok">live</div>,
        Table3DShell: () => null,
        LobbyGlass: () => null,
        Tutorial3D: () => null,
      };
    });

    const { SettingsPreview3D } = await import('./entry.web');
    const rootCatch = vi.fn();
    const Preview = SettingsPreview3D!;

    await act(async () => {
      root.render(
        <RootCatcher onCatch={rootCatch}>
          <Preview
            felt="jade"
            tileBack="cream"
            fallback={<div data-testid="static-preview">static</div>}
          />
        </RootCatcher>,
      );
    });
    await flushAsync();

    expect(host.querySelector('[data-testid="static-preview"]')?.textContent).toBe('static');
    expect(rootCatch).not.toHaveBeenCalled();
    expect(attempts).toBe(1);

    // Unmount and remount after the transient failure clears: the reset
    // React.lazy wrapper must retry `loadScenes()` instead of staying poisoned.
    await act(async () => root.render(null));
    await act(async () => {
      root.render(
        <RootCatcher onCatch={rootCatch}>
          <Preview
            felt="jade"
            tileBack="cream"
            fallback={<div data-testid="static-preview">static</div>}
          />
        </RootCatcher>,
      );
    });
    await flushAsync();

    expect(host.querySelector('[data-testid="settings-3d-ok"]')?.textContent).toBe('live');
    expect(rootCatch).not.toHaveBeenCalled();
    expect(attempts).toBe(2);
  });

  it('Tutorial3D degrades to null on failure and recovers on remount', async () => {
    let attempts = 0;
    mockScenes(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('tutorial chunk failed');
      return {
        HeroSceneView: () => null,
        ReplayShelf3D: () => null,
        ReplayTable3D: () => null,
        SettingsPreview3D: () => null,
        Table3DShell: () => null,
        LobbyGlass: () => null,
        Tutorial3D: () => <div data-testid="tutorial-3d-ok" />,
      };
    });

    const { Tutorial3D } = await import('./entry.web');
    const rootCatch = vi.fn();
    const Tut = Tutorial3D!;

    await act(async () => {
      root.render(
        <RootCatcher onCatch={rootCatch}>
          <div data-testid="overlay">
            <Tut />
          </div>
        </RootCatcher>,
      );
    });
    await flushAsync();

    expect(host.querySelector('[data-testid="overlay"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="tutorial-3d-ok"]')).toBeNull();
    expect(rootCatch).not.toHaveBeenCalled();

    await act(async () => root.render(null));
    await act(async () => {
      root.render(
        <RootCatcher onCatch={rootCatch}>
          <Tut />
        </RootCatcher>,
      );
    });
    await flushAsync();

    expect(host.querySelector('[data-testid="tutorial-3d-ok"]')).not.toBeNull();
    expect(rootCatch).not.toHaveBeenCalled();
  });

  it('ReplayTable3D calls onFatal on chunk failure and render throw instead of crashing root', async () => {
    let attempts = 0;
    mockScenes(async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('replay chunk failed');
      return {
        HeroSceneView: () => null,
        ReplayShelf3D: () => null,
        ReplayTable3D: () => {
          throw new Error('replay render failed');
        },
        SettingsPreview3D: () => null,
        Table3DShell: () => null,
        LobbyGlass: () => null,
        Tutorial3D: () => null,
      };
    });

    const { ReplayTable3D } = await import('./entry.web');
    const rootCatch = vi.fn();
    const onFatal = vi.fn();
    const Table = ReplayTable3D!;

    await act(async () => {
      root.render(
        <RootCatcher onCatch={rootCatch}>
          <Table
            state={{} as never}
            me={0}
            revealAll={false}
            concealOwn={false}
            drawnTileId={null}
            latestDiscardId={null}
            topInset={0}
            onFatal={onFatal}
          />
        </RootCatcher>,
      );
    });
    await flushAsync();

    expect(onFatal).toHaveBeenCalledTimes(1);
    expect(typeof onFatal.mock.calls[0]?.[0]).toBe('string');
    expect((onFatal.mock.calls[0]?.[0] as string | undefined)?.length).toBeGreaterThan(0);
    expect(rootCatch).not.toHaveBeenCalled();

    // Remount retries `loadScenes()`, resolves the module, and now catches a
    // synchronous render throw with the exact error message.
    await act(async () => root.render(null));
    await act(async () => {
      root.render(
        <RootCatcher onCatch={rootCatch}>
          <Table
            state={{} as never}
            me={0}
            revealAll={false}
            concealOwn={false}
            drawnTileId={null}
            latestDiscardId={null}
            topInset={0}
            onFatal={onFatal}
          />
        </RootCatcher>,
      );
    });
    await flushAsync();

    expect(onFatal).toHaveBeenCalledTimes(2);
    expect(onFatal).toHaveBeenLastCalledWith('replay render failed');
    expect(attempts).toBe(2);
    expect(rootCatch).not.toHaveBeenCalled();
  });

  it('lets Lobby3DView, ReplayShelf3D, and ReplayTable3D (without onFatal) propagate to outer boundaries', async () => {
    mockScenes(async () => {
      throw new Error('chunk down');
    });

    const { Lobby3DView, ReplayShelf3D, ReplayTable3D } = await import('./entry.web');
    const Lobby = Lobby3DView!;
    const Shelf = ReplayShelf3D!;
    const Table = ReplayTable3D!;

    const cases: Array<{ name: string; node: ReactNode }> = [
      {
        name: 'Lobby3DView',
        node: (
          <Lobby
            rules={{} as never}
            lobby={null}
            seat={null}
            isHost={false}
            matchCode={null}
            joinInfo={null}
            onAction={() => {}}
            onLeave={() => {}}
            onSeatBot={() => {}}
            onUnseatBot={() => {}}
          />
        ),
      },
      { name: 'ReplayShelf3D', node: <Shelf tileWidth={40} /> },
      {
        name: 'ReplayTable3D',
        node: (
          <Table
            state={{} as never}
            me={0}
            revealAll={false}
            concealOwn={false}
            drawnTileId={null}
            latestDiscardId={null}
            topInset={0}
          />
        ),
      },
    ];

    for (const c of cases) {
      const onCatch = vi.fn();
      await act(async () => {
        root.render(<RootCatcher onCatch={onCatch}>{c.node}</RootCatcher>);
      });
      await flushAsync();
      expect(onCatch, c.name).toHaveBeenCalledTimes(1);
      expect(host.querySelector('[data-testid="root-error"]'), c.name).not.toBeNull();
      await act(async () => root.render(null));
    }
  });
});
