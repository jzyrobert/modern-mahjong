// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGame } from '../../state/game';
import { LESSON_ORDER, useTutorial } from '../../state/tutorial';
import { isDialogOpen } from '../useDismissLayer';
import { TutorialOverlay } from './TutorialOverlay';

const mocks = vi.hoisted(() => ({
  os: 'web' as 'web' | 'android',
  pathname: '/match',
  backListeners: [] as Array<() => boolean>,
  lastModalProps: null as null | {
    visible?: boolean | undefined;
    transparent?: boolean | undefined;
    ariaLabel?: string | undefined;
    onRequestClose?: (() => void) | undefined;
    statusBarTranslucent?: boolean | undefined;
    navigationBarTranslucent?: boolean | undefined;
  },
  dismissTo: vi.fn(),
  playOnAfterLesson: vi.fn(),
  joinSoloTutorial: vi.fn(),
  leave: vi.fn(),
}));

vi.mock('react-native', async () => {
  const rnw = (await vi.importActual('react-native-web' as string)) as Record<string, unknown>;
  const RealModal = rnw.Modal as React.ComponentType<Record<string, unknown>>;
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
  const Modal = (props: {
    visible?: boolean;
    transparent?: boolean;
    animationType?: 'none' | 'slide' | 'fade';
    children?: ReactNode;
    'aria-label'?: string;
    onRequestClose?: () => void;
    statusBarTranslucent?: boolean;
    navigationBarTranslucent?: boolean;
  }) => {
    mocks.lastModalProps = {
      visible: props.visible,
      transparent: props.transparent,
      ariaLabel: props['aria-label'],
      onRequestClose: props.onRequestClose,
      statusBarTranslucent: props.statusBarTranslucent,
      navigationBarTranslucent: props.navigationBarTranslucent,
    };
    if (mocks.os === 'web') {
      return <RealModal {...props} />;
    }
    return props.visible ? (
      <dialog open aria-modal="true" aria-label={props['aria-label']}>
        {props.children}
      </dialog>
    ) : null;
  };
  return {
    ...rnw,
    Platform,
    BackHandler,
    Modal,
  };
});

vi.mock('react-native-svg', () => ({
  default: () => null,
  Path: () => null,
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

describe('CompletionPrompt modal accessibility & dismissal', () => {
  let host: HTMLDivElement;
  let root: DomRoot;
  let hiddenTileClicks: number;
  let hiddenTile: HTMLButtonElement;

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    mocks.os = 'web';
    mocks.pathname = '/match';
    mocks.backListeners.length = 0;
    mocks.lastModalProps = null;
    vi.clearAllMocks();

    useGame.getState().reset();
    useGame.getState().setSettings({
      locale: 'en',
      terminology: 'mandarin',
      terminologyOverridden: false,
      tutorialsCompleted: ['basics'],
    });
    useTutorial.setState({ active: null, justCompleted: null });

    hiddenTileClicks = 0;
    hiddenTile = document.createElement('button');
    hiddenTile.type = 'button';
    hiddenTile.textContent = 'Occluded hand tile';
    hiddenTile.addEventListener('click', () => {
      hiddenTileClicks++;
    });
    document.body.append(hiddenTile);
    hiddenTile.focus();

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
    hiddenTile.remove();
    useGame.getState().reset();
    useTutorial.setState({ active: null, justCompleted: null });
    vi.unstubAllGlobals();
  });

  const showCompletion = async (lessonId = 'basics') => {
    await act(async () => {
      useTutorial.setState({ active: null, justCompleted: lessonId });
      root.render(<TutorialOverlay />);
    });
  };

  it('mounts an aria-modal dialog, registers isDialogOpen(), and moves focus inside the card', async () => {
    expect(isDialogOpen()).toBe(false);
    expect(document.activeElement).toBe(hiddenTile);

    await showCompletion('basics');

    const dialog = document.querySelector('[aria-modal="true"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.getAttribute('role')).toBe('dialog');
    expect(dialog?.getAttribute('aria-label')).toBe('Nice work!');
    expect(mocks.lastModalProps?.onRequestClose).toBeUndefined();
    expect(isDialogOpen()).toBe(true);

    // Focus moved off the occluded hand tile and into the dialog card's first button.
    const focused = document.activeElement as HTMLElement | null;
    expect(focused).not.toBeNull();
    expect(focused).not.toBe(hiddenTile);
    expect(dialog?.contains(focused)).toBe(true);
    expect(focused?.getAttribute('aria-label')).toBe('Start next lesson: Winning off a discard');

    // Pressing Enter/Space on the focused dialog element never activates the hidden hand tile.
    await act(async () => {
      focused?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      );
      focused?.dispatchEvent(
        new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }),
      );
    });
    expect(hiddenTileClicks).toBe(0);

    // Unmounting clears the dismiss layer so isDialogOpen() returns false.
    await act(async () => {
      useTutorial.setState({ active: null, justCompleted: null });
    });
    expect(isDialogOpen()).toBe(false);
  });

  it('dismisses cleanly on Escape without touching occluded hand tiles', async () => {
    await showCompletion('basics');
    expect(isDialogOpen()).toBe(true);

    await act(async () => {
      for (const type of ['keydown', 'keyup']) {
        window.dispatchEvent(
          new KeyboardEvent(type, { key: 'Escape', bubbles: true, cancelable: true }),
        );
      }
    });

    expect(mocks.playOnAfterLesson).toHaveBeenCalledTimes(1);
    expect(hiddenTileClicks).toBe(0);
  });

  it('focuses Continue playing when all lessons are already complete', async () => {
    useGame.getState().setSettings({
      tutorialsCompleted: [...LESSON_ORDER],
    });
    await showCompletion('basics');

    const dialog = document.querySelector('[aria-modal="true"]');
    const focused = document.activeElement as HTMLElement | null;
    expect(dialog?.contains(focused)).toBe(true);
    expect(focused?.getAttribute('aria-label')).toBe('Continue playing');
  });

  it('dismisses on Android hardware Back and wires onRequestClose', async () => {
    mocks.os = 'android';
    await showCompletion('basics');

    expect(mocks.lastModalProps?.onRequestClose).toBe(mocks.playOnAfterLesson);
    expect(mocks.backListeners).toHaveLength(1);

    let handled = false;
    await act(async () => {
      handled = mocks.backListeners[0]!();
    });
    expect(handled).toBe(true);
    expect(mocks.playOnAfterLesson).toHaveBeenCalledTimes(1);
    expect(hiddenTileClicks).toBe(0);
  });
});
