import type { Tile as TileType } from '@mahjong/game-logic';
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGame } from '../../state/game';
import { DrawTileOverlay } from './DrawTileOverlay';

interface FakeTimingRecord {
  start: (cb?: (result?: { finished: boolean }) => void) => void;
  finish: (result?: { finished: boolean }) => void;
}

const animMock = vi.hoisted(() => ({
  timings: [] as FakeTimingRecord[],
  stopAnimationCalls: 0,
}));

vi.mock('../Tile', () => ({
  TILE_CORNER_RADIUS_RATIO: 0.1,
  Tile: ({ faceDown }: { faceDown?: boolean }) => (
    <div data-testid={faceDown ? 'tile-back' : 'tile-face'} />
  ),
}));

vi.mock('react-native', () => {
  class FakeValue {
    value: number;
    private listeners = new Map<string, (e: { value: number }) => void>();
    private nextId = 1;
    constructor(initial: number) {
      this.value = initial;
    }
    setValue(v: number) {
      this.value = v;
    }
    stopAnimation() {
      animMock.stopAnimationCalls++;
    }
    addListener(cb: (e: { value: number }) => void) {
      const id = String(this.nextId++);
      this.listeners.set(id, cb);
      return id;
    }
    removeListener(id: string) {
      this.listeners.delete(id);
    }
    interpolate() {
      return 0;
    }
  }
  const View = ({
    children,
    dataSet,
  }: {
    children?: ReactNode;
    dataSet?: { tutorialIgnore: string };
  }) => <div data-tutorial-ignore={dataSet?.tutorialIgnore}>{children}</div>;
  return {
    AccessibilityInfo: {
      isReduceMotionEnabled: () => Promise.resolve(false),
      addEventListener: () => ({ remove: () => {} }),
    },
    Animated: {
      Value: FakeValue,
      View,
      timing: () => {
        let cb: ((result?: { finished: boolean }) => void) | undefined;
        const rec: FakeTimingRecord = {
          start: (callback) => {
            cb = callback;
          },
          finish: (result = { finished: true }) => {
            cb?.(result);
          },
        };
        animMock.timings.push(rec);
        return rec;
      },
    },
    Dimensions: {
      get: () => ({ width: 412, height: 915 }),
    },
    Easing: { linear: (t: number) => t },
    Platform: { OS: 'web' },
    View,
  };
});

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

const SAMPLE_TILE: TileType = { kind: 'suit', suit: 'man', rank: 1, copy: 0 };

describe('DrawTileOverlay reduced motion lifecycle', () => {
  let host: HTMLDivElement;
  let root: DomRoot;

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    animMock.timings = [];
    animMock.stopAnimationCalls = 0;
    useGame.getState().reset();
    useGame.getState().setSettings({ animations: true });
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
    useGame.getState().reset();
    vi.unstubAllGlobals();
  });

  it('clears drawAnimation when reducedMotion turns on mid-flight', async () => {
    await act(async () => {
      root.render(<DrawTileOverlay />);
    });
    await act(async () => {
      useGame.getState().flashDrawAnimation(SAMPLE_TILE);
    });
    expect(useGame.getState().drawAnimation).not.toBeNull();
    expect(animMock.timings).toHaveLength(1);
    expect(host.querySelector('[data-testid="tile-face"]')).not.toBeNull();

    // Flip reducedMotion on mid-flight (same seq, so isNewDraw is false).
    await act(async () => {
      useGame.getState().setSettings({ animations: false });
    });

    expect(animMock.stopAnimationCalls).toBeGreaterThan(0);
    expect(useGame.getState().drawAnimation).toBeNull();
    expect(host.querySelector('[data-testid="tile-face"]')).toBeNull();
  });

  it('clears drawAnimation immediately for a new draw under reducedMotion', async () => {
    useGame.getState().setSettings({ animations: false });
    await act(async () => {
      root.render(<DrawTileOverlay />);
    });
    await act(async () => {
      useGame.getState().flashDrawAnimation(SAMPLE_TILE);
    });

    expect(animMock.timings).toHaveLength(0);
    expect(useGame.getState().drawAnimation).toBeNull();
    expect(host.querySelector('[data-testid="tile-face"]')).toBeNull();
  });

  it('keeps both moving tile faces out of the tutorial layout scan', async () => {
    await act(async () => root.render(<DrawTileOverlay />));
    await act(async () => useGame.getState().flashDrawAnimation(SAMPLE_TILE));
    const popup = host.querySelector('[data-tutorial-ignore="1"]');
    expect(popup?.querySelector('[data-testid="tile-face"]')).toBeTruthy();
    expect(popup?.querySelector('[data-testid="tile-back"]')).toBeTruthy();
  });

  it('only clears drawAnimation when timing finishes cleanly', async () => {
    await act(async () => {
      root.render(<DrawTileOverlay />);
    });
    await act(async () => {
      useGame.getState().flashDrawAnimation(SAMPLE_TILE);
    });
    expect(animMock.timings).toHaveLength(1);

    await act(async () => {
      animMock.timings[0]?.finish({ finished: false });
    });
    expect(useGame.getState().drawAnimation).not.toBeNull();

    await act(async () => {
      animMock.timings[0]?.finish({ finished: true });
    });
    expect(useGame.getState().drawAnimation).toBeNull();
  });
});
