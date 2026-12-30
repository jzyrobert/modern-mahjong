// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGame } from '../../state/game';
import { useTutorial } from '../../state/tutorial';
import { isDialogOpen } from '../useDismissLayer';
import { TARGET_ATTR } from './chromeRects';
import { TutorialOverlay } from './TutorialOverlay';

const mocks = vi.hoisted(() => ({
  os: 'web' as 'web' | 'android',
  pathname: '/match',
  backListeners: [] as Array<() => boolean>,
  dismissTo: vi.fn(),
  playOnAfterLesson: vi.fn(),
  joinSoloTutorial: vi.fn(),
  leave: vi.fn(),
}));

vi.mock('react-native', async () => {
  const rnw = (await vi.importActual('react-native-web' as string)) as Record<string, unknown>;
  const Platform = {
    ...(rnw.Platform as Record<string, unknown>),
    get OS() {
      return mocks.os;
    },
    select: <T,>(spec: Record<string, T>) => spec[mocks.os] ?? spec.default,
  };
  const BackHandler = {
    addEventListener: vi.fn((_event: string, cb: () => boolean) => {
      mocks.backListeners.push(cb);
      return {
        remove: () => {
          const idx = mocks.backListeners.indexOf(cb);
          if (idx >= 0) mocks.backListeners.splice(idx, 1);
        },
      };
    }),
  };
  return {
    ...rnw,
    Platform,
    BackHandler,
  };
});

vi.mock('react-native-svg', () => ({
  default: () => null,
  Path: () => null,
  Defs: () => null,
  Mask: () => null,
  Rect: () => null,
  Filter: () => null,
  FeGaussianBlur: () => null,
}));
vi.mock('expo-router', () => ({
  useRouter: () => ({ dismissTo: mocks.dismissTo }),
  usePathname: () => mocks.pathname,
}));
vi.mock('../../net/transport-context', () => ({
  useTransport: () => ({
    playOnAfterLesson: mocks.playOnAfterLesson,
    joinSoloTutorial: mocks.joinSoloTutorial,
    leave: mocks.leave,
  }),
}));
vi.mock('../../three/entry', () => ({
  Tutorial3D: null,
  tutorialSceneRects: null,
}));
vi.mock('../../three/renderer', () => ({
  useRenderer: () => 'classic',
}));
vi.mock('./useTutorialController', () => ({
  useTutorialController: () => {},
}));
vi.mock('./useReducedMotion', () => ({
  useReducedMotion: () => true,
}));

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

describe('TutorialOverlay route guard, dismissal, and Tab containment', () => {
  let host: HTMLDivElement;
  let root: DomRoot;
  let bgButton: HTMLButtonElement;
  let targetContainer: HTMLDivElement;
  let targetTileA: HTMLButtonElement;
  let targetTileB: HTMLButtonElement;

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    mocks.os = 'web';
    mocks.pathname = '/match';
    mocks.backListeners.length = 0;
    vi.clearAllMocks();

    useGame.getState().reset();
    useGame.getState().setSettings({
      locale: 'en',
      terminology: 'mandarin',
      terminologyOverridden: false,
      tutorialsCompleted: [],
    });
    useTutorial.setState({ active: null, justCompleted: null, wrongDiscard: false });

    bgButton = document.createElement('button');
    bgButton.type = 'button';
    bgButton.textContent = 'Background menu';
    document.body.append(bgButton);

    targetContainer = document.createElement('div');
    targetContainer.setAttribute(TARGET_ATTR, 'own-hand');
    targetTileA = document.createElement('button');
    targetTileA.type = 'button';
    targetTileA.textContent = 'Tile A';
    targetTileB = document.createElement('button');
    targetTileB.type = 'button';
    targetTileB.textContent = 'Tile B';
    targetContainer.append(targetTileA, targetTileB);
    document.body.append(targetContainer);

    host = document.createElement('div');
    document.body.append(host);
    const { createRoot } = (await import('react-dom/client' as string)) as {
      createRoot: (container: Element) => DomRoot;
    };
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    bgButton.remove();
    targetContainer.remove();
    useGame.getState().reset();
    useTutorial.setState({ active: null, justCompleted: null, wrongDiscard: false });
    vi.unstubAllGlobals();
  });

  const renderOverlay = async () => {
    await act(async () => {
      root.render(<TutorialOverlay />);
    });
  };

  it.each(['/calculator', '/puzzle', '/'])(
    'returns null on %s so an active tutorial never traps another route',
    async (route) => {
      mocks.pathname = route;
      useTutorial.setState({
        active: { lessonId: 'scoring-intro', stepIndex: 0 },
        justCompleted: null,
      });
      await renderOverlay();

      expect(host.querySelector('[data-testid="tutorial-card"]')).toBeNull();
      expect(host.querySelector('[data-tutorial-overlay]')).toBeNull();
      expect(isDialogOpen()).toBe(false);

      // CompletionPrompt also stays hidden off `/match`.
      await act(async () => {
        useTutorial.setState({ active: null, justCompleted: 'basics' });
      });
      expect(document.querySelector('[aria-modal="true"]')).toBeNull();
      expect(isDialogOpen()).toBe(false);
    },
  );

  it('dismisses ActiveStep cleanly on Escape (web) and Android hardware Back', async () => {
    useTutorial.setState({ active: { lessonId: 'basics', stepIndex: 1 }, justCompleted: null });
    await renderOverlay();

    expect(host.querySelector('[data-testid="tutorial-card"]')).not.toBeNull();
    expect(isDialogOpen()).toBe(true);

    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
    });
    expect(mocks.playOnAfterLesson).toHaveBeenCalledTimes(1);

    // Unmounting clears the dismiss layer.
    await act(async () => {
      useTutorial.setState({ active: null, justCompleted: null });
    });
    expect(isDialogOpen()).toBe(false);

    // Android hardware Back invokes playOnAfterLesson and consumes the press.
    mocks.playOnAfterLesson.mockClear();
    mocks.os = 'android';
    await act(async () => {
      useTutorial.setState({ active: { lessonId: 'basics', stepIndex: 1 }, justCompleted: null });
    });
    await renderOverlay();

    expect(mocks.backListeners).toHaveLength(1);
    let handled = false;
    await act(async () => {
      handled = mocks.backListeners[0]!();
    });
    expect(handled).toBe(true);
    expect(mocks.playOnAfterLesson).toHaveBeenCalledTimes(1);
  });

  it('contains web Tab focus within tutorial-card when there is no spotlight target', async () => {
    // basics step 1 ('welcome') has no targetId and renders Skip lesson + Restart + Got it.
    useTutorial.setState({ active: { lessonId: 'basics', stepIndex: 1 }, justCompleted: null });
    await renderOverlay();

    const card = host.querySelector<HTMLElement>('[data-testid="tutorial-card"]')!;
    expect(card).not.toBeNull();
    const cardButtons = Array.from(card.querySelectorAll<HTMLElement>('[role="button"]'));
    expect(cardButtons.length).toBeGreaterThanOrEqual(2);

    // Starting on a dimmed background button outside the overlay, Tab pulls focus into the card.
    bgButton.focus();
    expect(document.activeElement).toBe(bgButton);

    const pressTab = (shiftKey = false) =>
      act(async () => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true }),
        );
      });

    await pressTab(false);
    expect(document.activeElement).toBe(cardButtons[0]);

    // Walk all card buttons and verify wrap-around never escapes to bgButton or target tiles.
    for (let i = 1; i < cardButtons.length; i++) {
      await pressTab(false);
      expect(document.activeElement).toBe(cardButtons[i]);
    }
    await pressTab(false);
    expect(document.activeElement).toBe(cardButtons[0]);

    // Shift+Tab wraps backward to the last card button.
    await pressTab(true);
    expect(document.activeElement).toBe(cardButtons[cardButtons.length - 1]);
  });

  it('contains web Tab focus within tutorial-card + active spotlight target without escaping to background controls', async () => {
    // basics step 2 ('your-hand') has targetId: 'own-hand'.
    useTutorial.setState({ active: { lessonId: 'basics', stepIndex: 2 }, justCompleted: null });
    await renderOverlay();

    const card = host.querySelector<HTMLElement>('[data-testid="tutorial-card"]')!;
    const cardButtons = Array.from(card.querySelectorAll<HTMLElement>('[role="button"]'));
    const expectedCycle = [...cardButtons, targetTileA, targetTileB];

    const pressTab = (shiftKey = false) =>
      act(async () => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true }),
        );
      });

    bgButton.focus();
    for (const el of expectedCycle) {
      await pressTab(false);
      expect(document.activeElement).toBe(el);
    }
    // Wrapping past the last spotlight tile returns to the first card button, never bgButton.
    await pressTab(false);
    expect(document.activeElement).toBe(expectedCycle[0]);

    // Shift+Tab from first card button wraps to the last spotlight tile.
    await pressTab(true);
    expect(document.activeElement).toBe(targetTileB);

    // Yields to any open aria-modal dialog (e.g. ScoringBreakdownModal).
    const modal = document.createElement('div');
    modal.setAttribute('aria-modal', 'true');
    const modalBtn = document.createElement('button');
    modalBtn.textContent = 'Close modal';
    modal.append(modalBtn);
    document.body.append(modal);
    modalBtn.focus();

    const tabEvent = new KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      window.dispatchEvent(tabEvent);
    });
    expect(tabEvent.defaultPrevented).toBe(false);
    modal.remove();
  });
});
