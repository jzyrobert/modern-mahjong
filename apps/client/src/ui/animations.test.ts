import { type ReactElement, act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGame } from '../state/game';
import { usePulse } from './animations';

const rn = vi.hoisted(() => ({ osReducesMotion: false, loops: 0 }));

vi.mock('react-native', () => ({
  Animated: {
    Value: class {
      constructor(public current: number) {}
      setValue(next: number) {
        this.current = next;
      }
      stopAnimation() {}
    },
    timing: vi.fn(),
    sequence: vi.fn(),
    loop: () => ({ start: () => rn.loops++, stop: () => rn.loops-- }),
  },
  Easing: { inOut: vi.fn() },
  Platform: { OS: 'android' },
  AccessibilityInfo: {
    isReduceMotionEnabled: async () => rn.osReducesMotion,
    addEventListener: () => ({ remove: () => {} }),
  },
}));

let pulse: { current: number };
function Cue({ enabled }: { enabled: boolean }) {
  pulse = usePulse({ enabled }) as unknown as { current: number };
  return null;
}

describe('usePulse on native', () => {
  let root: { render(element: ReactElement): void; unmount(): void };

  beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    rn.osReducesMotion = false;
    useGame.getState().setSettings({ animations: true });
    const dom = (await import('react-dom/client' as string)) as {
      createRoot(container: Element): typeof root;
    };
    root = dom.createRoot(document.createElement('div'));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    expect(rn.loops).toBe(0);
  });

  const show = (enabled = true) => act(async () => root.render(createElement(Cue, { enabled })));

  it('loops', async () => {
    await show();
    expect(rn.loops).toBe(1);
  });

  it('holds still halfway when the system asks for reduced motion', async () => {
    rn.osReducesMotion = true;
    await show();
    expect(rn.loops).toBe(0);
    expect(pulse.current).toBe(0.5);
  });

  it('holds still halfway when animations are turned off mid-pulse', async () => {
    await show();
    await act(async () => useGame.getState().setSettings({ animations: false }));
    expect(rn.loops).toBe(0);
    expect(pulse.current).toBe(0.5);
  });

  it('stays at zero while disabled', async () => {
    useGame.getState().setSettings({ animations: false });
    await show(false);
    expect(pulse.current).toBe(0);
  });
});
