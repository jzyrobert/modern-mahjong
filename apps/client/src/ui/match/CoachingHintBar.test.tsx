import { emptyState } from '@mahjong/game-logic';
import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDismissLayer } from '../useDismissLayer';
import { useCoach } from './CoachingHintBar';

vi.mock('../Tile', () => ({ Tile: () => null }));
vi.mock('../Modal', () => ({ Modal: () => null }));
vi.mock('react-native', () => ({
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  Platform: { OS: 'web' },
  Pressable: () => null,
  Text: () => null,
  View: () => null,
}));

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

const sampleState = {
  ...emptyState(),
  hands: [
    [{ kind: 'suit' as const, suit: 'man' as const, rank: 1 as const, copy: 0 as const }],
    [],
    [],
    [],
  ] as ReturnType<typeof emptyState>['hands'],
};

function Harness({ dialogOpen }: { dialogOpen: boolean }) {
  useDismissLayer(dialogOpen, () => {});
  const dismiss = useCoach(true, sampleState, 0);
  return <div data-testid="coach-state" data-visible={String(dismiss !== null)} />;
}

describe('useCoach hotkey isolation', () => {
  let host: HTMLDivElement;
  let root: DomRoot;

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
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
    vi.unstubAllGlobals();
  });

  const renderHarness = async (dialogOpen: boolean) => {
    await act(async () => {
      root.render(<Harness dialogOpen={dialogOpen} />);
    });
  };

  const pressH = async (repeat = false) => {
    const event = new KeyboardEvent('keydown', {
      key: 'h',
      repeat,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      window.dispatchEvent(event);
    });
    return event;
  };

  const isVisible = () =>
    host.querySelector('[data-testid="coach-state"]')?.getAttribute('data-visible') === 'true';

  it('toggles coaching hint on H, ignoring repeat events and open dialogs', async () => {
    await renderHarness(false);
    expect(isVisible()).toBe(true);

    const repeatEvent = await pressH(true);
    expect(repeatEvent.defaultPrevented).toBe(false);
    expect(isVisible()).toBe(true);

    await renderHarness(true);
    const blockedEvent = await pressH(false);
    expect(blockedEvent.defaultPrevented).toBe(false);
    expect(isVisible()).toBe(true);

    await renderHarness(false);
    const hideEvent = await pressH(false);
    expect(hideEvent.defaultPrevented).toBe(true);
    expect(isVisible()).toBe(false);

    const showEvent = await pressH(false);
    expect(showEvent.defaultPrevented).toBe(true);
    expect(isVisible()).toBe(true);
  });
});
