import { emptyState } from '@mahjong/game-logic';
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGame } from '../../state/game';
import { useTutorial } from '../../state/tutorial';
import { MenuSheet } from './MenuSheet';
import { MenuSidePanel } from './MenuSidePanel';

const { mockTransport, renderer, viewport } = vi.hoisted(() => ({
  renderer: { value: 'classic' as '3d' | 'classic' },
  viewport: { width: 412, height: 915, scale: 1, fontScale: 1 },
  mockTransport: {
    joinSoloTutorial: vi.fn(),
  },
}));

vi.mock('react-native', async () => {
  const rnw = (await vi.importActual('react-native-web' as string)) as Record<string, unknown>;
  return {
    ...rnw,
    useWindowDimensions: () => viewport,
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
  Line: () => null,
  Path: () => null,
  Rect: () => null,
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock('../../three/renderer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../three/renderer')>()),
  useRenderer: () => renderer.value,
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

  const renderMenu = async (
    onClose = vi.fn(),
    onLeave = vi.fn(),
    Component: typeof MenuSheet | typeof MenuSidePanel = MenuSheet,
    open = true,
  ) => {
    await act(async () => {
      root.render(
        <Component
          open={open}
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

  describe('discard help', () => {
    const help = () => document.body.querySelector('[data-testid="menu-discard-help"]');
    const follows = (a: Element | null, b: Element | null) =>
      Boolean(a && b && a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

    beforeEach(() => {
      renderer.value = '3d';
    });
    afterEach(() => {
      renderer.value = 'classic';
      viewport.width = 412;
      viewport.height = 915;
    });

    it.each([
      ['en', 'Tap discards'],
      ['zh-HK', '點一下捨牌'],
      ['zh-Hans', '点一下舍牌'],
    ] as const)('is plain text above the rows in %s', async (locale, start) => {
      useGame.getState().setSettings({ locale });
      await renderMenu();
      expect(help()?.textContent).toContain(start);
      expect(help()?.closest('button, [role="button"]')).toBeNull();
      expect(follows(help(), document.body.querySelector('[data-testid="open-settings"]'))).toBe(
        true,
      );
    });

    it('comes after the last row on a short phone', async () => {
      viewport.width = 375;
      viewport.height = 667;
      await renderMenu();
      expect(follows(document.body.querySelector('[aria-label="Leave match"]'), help())).toBe(true);
    });

    it('is left out of the 2D view, a sideways phone and a lesson', async () => {
      renderer.value = 'classic';
      await renderMenu();
      expect(help()).toBeNull();

      renderer.value = '3d';
      viewport.width = 915;
      viewport.height = 412;
      await renderMenu();
      expect(help()).toBeNull();

      viewport.width = 412;
      viewport.height = 915;
      await renderMenu();
      expect(help()).not.toBeNull();
      await act(async () => useTutorial.getState().begin('claims'));
      expect(help()).toBeNull();
    });
  });

  describe('in one-handed play', () => {
    const find = (selector: string) => {
      const el = document.body.querySelector<HTMLElement>(selector);
      if (!el) throw new Error(`no ${selector}`);
      return el;
    };
    const bar = () => find('[data-testid="dialog-title-bar"]');
    const settingsRow = () => find('[data-testid="open-settings"]');
    const isBefore = (a: Element, b: Element) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    const setSide = (thumbSide: 'off' | 'left' | 'right') =>
      act(async () => useGame.getState().setSettings({ thumbSide }));

    // Runs before the outer cleanup, while the menu is still on the page.
    afterEach(async () => {
      await setSide('off');
      viewport.width = 412;
      viewport.height = 915;
    });

    it('keeps Settings and Close at the bottom, with focus on Close', async () => {
      await setSide('left');
      await renderMenu();
      expect(document.body.querySelectorAll('[data-testid="open-settings"]')).toHaveLength(1);
      expect(isBefore(find('[aria-label="Leave match"]'), settingsRow())).toBe(true);
      expect(isBefore(settingsRow(), bar())).toBe(true);
      expect(getComputedStyle(bar()).flexDirection).toBe('row-reverse');
      expect(document.activeElement).toBe(find('[aria-label="Close"]'));
    });

    it('moves Close to the other thumb while open, without rebuilding the rows', async () => {
      await setSide('left');
      await renderMenu();
      const row = settingsRow();
      await setSide('right');
      expect(getComputedStyle(bar()).flexDirection).toBe('row');
      expect(isBefore(row, bar())).toBe(true);
      expect(settingsRow()).toBe(row);
    });

    it('turned on or off while open, changes the layout the next time it opens', async () => {
      await renderMenu();
      const row = settingsRow();
      await setSide('right');
      expect(isBefore(bar(), row)).toBe(true);
      expect(settingsRow()).toBe(row);

      await act(async () => root.unmount());
      const { createRoot } = (await import('react-dom/client' as string)) as {
        createRoot: (container: Element) => DomRoot;
      };
      root = createRoot(host);
      await renderMenu();
      expect(isBefore(settingsRow(), bar())).toBe(true);
      await setSide('off');
      expect(isBefore(settingsRow(), bar())).toBe(true);
    });

    it.each([
      [480, 900, true],
      [481, 900, false],
      [600, 900, false],
    ])('at %ix%i, one-handed is %s', async (width, height, oneHanded) => {
      await setSide('left');
      viewport.width = width;
      viewport.height = height;
      await renderMenu();
      expect(isBefore(settingsRow(), bar())).toBe(oneHanded);
    });

    it('keeps the usual menu sideways and in a lesson', async () => {
      await setSide('right');
      viewport.width = 915;
      viewport.height = 412;
      await renderMenu();
      expect(isBefore(bar(), settingsRow())).toBe(true);

      await act(async () => root.render(null));
      viewport.width = 412;
      viewport.height = 915;
      await act(async () => useTutorial.getState().begin('claims'));
      await renderMenu();
      expect(isBefore(bar(), settingsRow())).toBe(true);
    });
  });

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

  it.each([
    ['MenuSheet', MenuSheet],
    ['MenuSidePanel', MenuSidePanel],
  ] as const)(
    'hides %s while gating a tutorial behind ConfirmLeaveMatchModal during a live match',
    async (_name, Component) => {
      useGame.setState({ state: { ...emptyState(), phase: 'turn' } });
      useGame.getState().setSettings({ tutorialsCompleted: ['basics'] });

      const { onClose } = await renderMenu(vi.fn(), vi.fn(), Component);
      const getTutorialBtn = () =>
        document.body.querySelector<HTMLElement>('[aria-label^="Tutorial:"]');
      expect(getTutorialBtn()).not.toBeNull();

      await act(async () => {
        getTutorialBtn()?.click();
      });

      expect(
        document.body.querySelector('[data-testid="confirm-leave-match-modal"]'),
      ).not.toBeNull();
      expect(getTutorialBtn()).toBeNull();
      expect(document.body.querySelectorAll('[aria-modal="true"]')).toHaveLength(1);
      expect(onClose).not.toHaveBeenCalled();
      expect(mockTransport.joinSoloTutorial).not.toHaveBeenCalled();

      // Stay cancels, leaves the live match running, and brings the menu back.
      const stayBtn = document.body.querySelector<HTMLElement>(
        '[data-testid="confirm-leave-match-stay"]',
      );
      await act(async () => {
        stayBtn?.click();
      });
      expect(document.body.querySelector('[data-testid="confirm-leave-match-modal"]')).toBeNull();
      expect(getTutorialBtn()).not.toBeNull();
      expect(document.body.querySelectorAll('[aria-modal="true"]')).toHaveLength(1);
      expect(onClose).not.toHaveBeenCalled();
      expect(mockTransport.joinSoloTutorial).not.toHaveBeenCalled();

      // Confirming closes both dialogs and launches the next tutorial lesson (`ron`).
      await act(async () => {
        getTutorialBtn()?.click();
      });
      expect(getTutorialBtn()).toBeNull();
      expect(document.body.querySelectorAll('[aria-modal="true"]')).toHaveLength(1);
      const confirmBtn = document.body.querySelector<HTMLElement>(
        '[data-testid="confirm-leave-match-confirm"]',
      );
      await act(async () => {
        confirmBtn?.click();
      });
      await renderMenu(onClose, vi.fn(), Component, false);
      expect(document.body.querySelector('[data-testid="confirm-leave-match-modal"]')).toBeNull();
      expect(getTutorialBtn()).toBeNull();
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(mockTransport.joinSoloTutorial).toHaveBeenCalledWith('ron');
    },
  );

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
