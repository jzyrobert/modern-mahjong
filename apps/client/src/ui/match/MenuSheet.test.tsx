import { emptyState } from '@mahjong/game-logic';
import { type ReactNode, act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGame } from '../../state/game';
import { useTutorial } from '../../state/tutorial';
import { MenuSheet } from './MenuSheet';

const { mockTransport } = vi.hoisted(() => ({
  mockTransport: {
    joinSoloTutorial: vi.fn(),
  },
}));

vi.mock('react-native', async () => {
  const rnw = (await vi.importActual('react-native-web' as string)) as Record<string, unknown>;
  return {
    ...rnw,
    Modal: ({
      visible,
      children,
      'aria-label': ariaLabel,
    }: {
      visible?: boolean;
      children?: ReactNode;
      'aria-label'?: string;
    }) =>
      visible ? (
        <dialog open aria-modal="true" aria-label={ariaLabel}>
          {children}
        </dialog>
      ) : null,
  };
});
vi.mock('react-native-svg', () => ({
  default: () => null,
  Circle: () => null,
  Path: () => null,
  Rect: () => null,
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock('../../net/transport-context', () => ({
  useTransport: () => mockTransport,
}));

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

describe('MenuSheet tutorial row', () => {
  let host: HTMLDivElement;
  let root: DomRoot;

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const { createRoot } = (await import('react-dom/client' as string)) as {
      createRoot: (container: Element) => DomRoot;
    };
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    vi.clearAllMocks();
    useGame.getState().reset();
    useGame.getState().setSettings({
      locale: 'en',
      terminology: 'mandarin',
      terminologyOverridden: false,
      tutorialsCompleted: [],
    });
    useTutorial.getState().dismiss();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    useGame.getState().reset();
    useTutorial.getState().dismiss();
    vi.unstubAllGlobals();
  });

  const renderMenu = async (onClose = vi.fn(), onLeave = vi.fn()) => {
    await act(async () => {
      root.render(
        <MenuSheet
          open
          onClose={onClose}
          onOpenSettings={() => {}}
          onOpenLog={() => {}}
          onOpenReference={() => {}}
          onOpenScoring={() => {}}
          onLeave={onLeave}
        />,
      );
    });
    return { onClose, onLeave };
  };

  it('restarts the currently active lesson instead of nextLesson(tutorialsCompleted)', async () => {
    useGame.setState({ state: { ...emptyState(), phase: 'turn' } });
    useGame.getState().setSettings({ tutorialsCompleted: [] });
    useTutorial.getState().begin('claims');

    const { onClose } = await renderMenu();
    const restartBtn = document.body.querySelector<HTMLElement>('[aria-label="Restart tutorial"]');
    expect(restartBtn).not.toBeNull();

    await act(async () => {
      restartBtn?.click();
    });

    expect(document.body.querySelector('[data-testid="confirm-leave-match-modal"]')).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockTransport.joinSoloTutorial).toHaveBeenCalledWith('claims');
  });

  it('gates launching a tutorial behind ConfirmLeaveMatchModal during a live non-tutorial match', async () => {
    useGame.setState({ state: { ...emptyState(), phase: 'turn' } });
    useGame.getState().setSettings({ tutorialsCompleted: ['basics'] });

    const { onClose } = await renderMenu();
    const tutorialBtn = document.body.querySelector<HTMLElement>('[aria-label^="Tutorial:"]');
    expect(tutorialBtn).not.toBeNull();

    await act(async () => {
      tutorialBtn?.click();
    });

    expect(document.body.querySelector('[data-testid="confirm-leave-match-modal"]')).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(mockTransport.joinSoloTutorial).not.toHaveBeenCalled();

    // Stay cancels and leaves the live match running.
    const stayBtn = document.body.querySelector<HTMLElement>(
      '[data-testid="confirm-leave-match-stay"]',
    );
    await act(async () => {
      stayBtn?.click();
    });
    expect(document.body.querySelector('[data-testid="confirm-leave-match-modal"]')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(mockTransport.joinSoloTutorial).not.toHaveBeenCalled();

    // Confirming closes the menu and launches the next tutorial lesson (`ron`).
    await act(async () => {
      tutorialBtn?.click();
    });
    const confirmBtn = document.body.querySelector<HTMLElement>(
      '[data-testid="confirm-leave-match-confirm"]',
    );
    await act(async () => {
      confirmBtn?.click();
    });
    expect(document.body.querySelector('[data-testid="confirm-leave-match-modal"]')).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockTransport.joinSoloTutorial).toHaveBeenCalledWith('ron');
  });

  it('launches tutorial directly when match is already complete or justCompleted is set', async () => {
    useGame.getState().setSettings({ tutorialsCompleted: ['basics'] });
    const eastRules = { ...emptyState().rules, matchLength: 'east' as const };
    useGame.setState({
      state: {
        ...emptyState(eastRules),
        phase: 'resolved',
        prevailingWind: 'E',
        dealer: 3,
        roundStartDealer: 0,
        lastResult: {
          kind: 'win',
          winner: 1,
          from: 3,
          tile: { kind: 'suit', suit: 'man', rank: 1, copy: 0 },
          selfDraw: false,
          faan: 3,
          breakdown: [],
        },
      },
    });

    const { onClose } = await renderMenu();
    const tutorialBtn = document.body.querySelector<HTMLElement>('[aria-label^="Tutorial:"]');
    await act(async () => {
      tutorialBtn?.click();
    });
    expect(document.body.querySelector('[data-testid="confirm-leave-match-modal"]')).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockTransport.joinSoloTutorial).toHaveBeenCalledWith('ron');

    // Reset to an active state but mark tutorial as justCompleted — no confirmation needed.
    mockTransport.joinSoloTutorial.mockClear();
    onClose.mockClear();
    useGame.setState({ state: { ...emptyState(), phase: 'turn' } });
    useTutorial.setState({ active: null, justCompleted: 'basics' });
    await act(async () => {
      tutorialBtn?.click();
    });
    expect(document.body.querySelector('[data-testid="confirm-leave-match-modal"]')).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockTransport.joinSoloTutorial).toHaveBeenCalledWith('ron');
  });
});
