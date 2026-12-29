// @vitest-environment jsdom
import { emptyState } from '@mahjong/game-logic';
import { emptyMatchStats } from '@mahjong/match-session';
import type { CSSProperties, ReactNode, Ref } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGame } from '../../state/game';
import { clearSoloSnapshot, saveSoloSnapshot } from '../../state/solo-persist';
import { useTutorial } from '../../state/tutorial';
import { ConfirmLeaveMatchModal, hasActiveMatchToConfirm } from './ConfirmLeaveMatchModal';
import { clearInviteQueryParams, useConfirmLeaveMatch } from './useConfirmLeaveMatch';

const { mockRouter, mockTransport, viewport } = vi.hoisted(() => ({
  viewport: { width: 412, height: 915, scale: 1, fontScale: 1 },
  mockRouter: { dismissTo: vi.fn() },
  mockTransport: {
    joinInfo: { kind: 'solo' as const },
    joinSolo: vi.fn(),
    joinOnline: vi.fn(),
    joinLan: vi.fn(),
    joinSoloTutorial: vi.fn(),
    leave: vi.fn(),
  },
}));

vi.mock('expo-router', () => ({ useRouter: () => mockRouter }));
vi.mock('@/src/net/transport-context', () => ({ useTransport: () => mockTransport }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

vi.mock('react-native', async () => {
  const { forwardRef } = await import('react');
  const View = forwardRef(
    (
      {
        children,
        testID,
        dataSet,
        style,
      }: {
        children?: ReactNode;
        testID?: string;
        dataSet?: Record<string, string>;
        style?: CSSProperties;
      },
      ref: Ref<HTMLDivElement>,
    ) => (
      <div
        ref={ref}
        data-testid={testID}
        style={{ flexDirection: style?.flexDirection, justifyContent: style?.justifyContent }}
        {...Object.fromEntries(Object.entries(dataSet ?? {}).map(([k, v]) => [`data-${k}`, v]))}
      >
        {children}
      </div>
    ),
  );
  const Text = ({ children }: { children?: ReactNode }) => <span>{children}</span>;
  const Pressable = forwardRef(
    (
      {
        children,
        onPress,
        accessibilityLabel,
        accessibilityRole,
        testID,
        disabled,
      }: {
        children?: ReactNode | ((state: { pressed: boolean }) => ReactNode);
        onPress?: () => void;
        accessibilityLabel?: string;
        accessibilityRole?: string;
        testID?: string;
        disabled?: boolean;
      },
      ref: Ref<HTMLDivElement>,
    ) => (
      // biome-ignore lint/a11y/noStaticElementInteractions: jsdom mock for React Native Pressable with dynamic accessibilityRole
      <div
        ref={ref}
        role={accessibilityRole}
        aria-label={accessibilityLabel}
        data-testid={testID}
        tabIndex={disabled ? -1 : 0}
        onClick={() => {
          if (!disabled) onPress?.();
        }}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onPress?.();
          }
        }}
      >
        {typeof children === 'function' ? children({ pressed: false }) : children}
      </div>
    ),
  );
  const Modal = ({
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
    ) : null;
  return {
    Platform: { OS: 'web' },
    BackHandler: { addEventListener: () => ({ remove: () => {} }) },
    Modal,
    Pressable,
    Text,
    View,
    useWindowDimensions: () => viewport,
  };
});

describe('hasActiveMatchToConfirm', () => {
  beforeEach(() => {
    useGame.getState().reset();
    useTutorial.getState().dismiss();
    clearSoloSnapshot();
  });

  afterEach(() => {
    useGame.getState().reset();
    useTutorial.getState().dismiss();
    clearSoloSnapshot();
  });

  it('returns false when idle, waiting in lobby, or match is complete', () => {
    expect(hasActiveMatchToConfirm({ includeSavedSolo: true })).toBe(false);

    useGame.setState({ state: emptyState() });
    expect(hasActiveMatchToConfirm({ includeSavedSolo: true })).toBe(false);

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
    expect(hasActiveMatchToConfirm({ includeSavedSolo: true })).toBe(false);
  });

  it('returns true for a live hand in memory outside a tutorial', () => {
    useGame.setState({ state: { ...emptyState(), phase: 'turn' } });
    expect(hasActiveMatchToConfirm()).toBe(true);

    useTutorial.getState().begin('basics');
    expect(hasActiveMatchToConfirm()).toBe(false);
  });

  it('checks saved unfinished solo snapshot only when includeSavedSolo is true', () => {
    saveSoloSnapshot({
      state: { ...emptyState(), phase: 'turn' },
      lobby: { players: [], host: null, rules: emptyState().rules },
      you: 0,
      matchStats: emptyMatchStats(),
    });
    expect(hasActiveMatchToConfirm()).toBe(false);
    expect(hasActiveMatchToConfirm({ includeSavedSolo: true })).toBe(true);
  });
});

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

describe('ConfirmLeaveMatchModal', () => {
  let host: HTMLDivElement;
  let root: DomRoot;

  beforeEach(async () => {
    const { createRoot } = (await import('react-dom/client' as string)) as {
      createRoot: (container: Element) => DomRoot;
    };
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    useGame.getState().setSettings({
      locale: 'en',
      terminology: 'mandarin',
      terminologyOverridden: false,
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    useGame.getState().setSettings({
      locale: 'en',
      terminology: 'mandarin',
      terminologyOverridden: false,
    });
  });

  it.each([
    ['en', 'Leave current match?', 'Stay', 'Leave match'],
    ['zh-HK', '離開目前對局？', '留低', '離開對局'],
    ['zh-Hans', '离开当前对局？', '留下', '离开对局'],
  ] as const)('renders localized copy for %s', async (locale, title, stay, confirm) => {
    useGame.getState().setSettings({ locale });
    await act(async () => {
      root.render(<ConfirmLeaveMatchModal open onStay={() => {}} onConfirm={() => {}} />);
    });
    const dialog = host.querySelector('dialog');
    expect(dialog?.getAttribute('aria-label')).toBe(title);
    const modal = host.querySelector('[data-testid="confirm-leave-match-modal"]');
    expect(modal).not.toBeNull();
    expect(host.querySelector('[data-testid="confirm-leave-match-stay"]')?.textContent).toBe(stay);
    expect(host.querySelector('[data-testid="confirm-leave-match-confirm"]')?.textContent).toBe(
      confirm,
    );
  });

  it('focuses Stay, supports Escape/Space/Enter, and restores focus to opener on close', async () => {
    const opener = document.createElement('button');
    opener.textContent = 'Play vs bots';
    document.body.appendChild(opener);
    opener.focus();

    const onStay = vi.fn();
    const onConfirm = vi.fn();
    await act(async () => {
      root.render(<ConfirmLeaveMatchModal open onStay={onStay} onConfirm={onConfirm} />);
    });

    const stayBtn = host.querySelector<HTMLElement>('[data-testid="confirm-leave-match-stay"]');
    const confirmBtn = host.querySelector<HTMLElement>(
      '[data-testid="confirm-leave-match-confirm"]',
    );
    expect(document.activeElement).toBe(stayBtn);

    await act(async () => {
      stayBtn?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
      stayBtn?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onStay).toHaveBeenCalledTimes(2);

    await act(async () => {
      confirmBtn?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onStay).toHaveBeenCalledTimes(3);

    await act(async () => {
      root.render(<ConfirmLeaveMatchModal open={false} onStay={onStay} onConfirm={onConfirm} />);
    });
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  describe('in one-handed play', () => {
    const stay = () => host.querySelector<HTMLElement>('[data-testid="confirm-leave-match-stay"]')!;
    const leave = () =>
      host.querySelector<HTMLElement>('[data-testid="confirm-leave-match-confirm"]')!;
    /** How the two buttons are laid out, and where the sheet sits. */
    const layout = () => {
      const row = leave().parentElement!;
      const placed = Array.from(host.querySelectorAll<HTMLElement>('dialog div')).find(
        (el) => el.style.justifyContent !== '',
      )!;
      return [row.style.flexDirection, row.style.justifyContent, placed.style.justifyContent];
    };
    const USUAL = ['row', 'flex-end', 'center'];
    const show = async (thumbSide: 'off' | 'left' | 'right', onStay = () => {}) => {
      await act(async () => useGame.getState().setSettings({ thumbSide }));
      await act(async () => {
        root.render(<ConfirmLeaveMatchModal open onStay={onStay} onConfirm={() => {}} />);
      });
    };

    // Runs before the outer cleanup, while the dialog is still on the page.
    afterEach(async () => {
      await act(async () => {
        useGame.getState().setSettings({ thumbSide: 'off' });
        useTutorial.getState().dismiss();
      });
      viewport.width = 412;
      viewport.height = 915;
    });

    it.each([
      ['off', USUAL],
      ['left', ['row', 'flex-start', 'flex-end']],
      ['right', ['row-reverse', 'flex-start', 'flex-end']],
    ] as const)('%s: puts Stay at the edge and keeps it first and focused', async (side, want) => {
      const onStay = vi.fn();
      await show(side, onStay);
      expect(layout()).toEqual(want);
      expect(
        stay().compareDocumentPosition(leave()) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(document.activeElement).toBe(stay());
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      expect(onStay).toHaveBeenCalledTimes(1);
    });

    it.each([
      [915, 412],
      [600, 900],
    ])('keeps the usual dialog at %ix%i', async (width, height) => {
      Object.assign(viewport, { width, height });
      await show('right');
      expect(layout()).toEqual(USUAL);
    });

    it('keeps the usual dialog in a lesson', async () => {
      await act(async () => useTutorial.getState().begin('basics'));
      await show('left');
      expect(layout()).toEqual(USUAL);
    });
  });

  it('marks Stay with data-autofocus and keeps focus past a closing modal focus trap', async () => {
    const closingModal = document.createElement('dialog');
    closingModal.setAttribute('aria-modal', 'true');
    closingModal.innerHTML = '<button id="closing-btn">Close</button>';
    document.body.appendChild(closingModal);
    const closingBtn = closingModal.querySelector<HTMLButtonElement>('#closing-btn')!;
    closingBtn.focus();

    const trapFocus = () => {
      if (!closingModal.contains(document.activeElement)) closingBtn.focus();
    };
    document.addEventListener('focus', trapFocus, true);

    try {
      await act(async () => {
        root.render(<ConfirmLeaveMatchModal open onStay={() => {}} onConfirm={() => {}} />);
      });
      const stayBtn = host.querySelector<HTMLElement>('[data-testid="confirm-leave-match-stay"]');
      expect(stayBtn?.closest('[data-autofocus="true"]')).not.toBeNull();
      expect(document.activeElement).toBe(stayBtn);
    } finally {
      document.removeEventListener('focus', trapFocus, true);
      closingModal.remove();
    }
  });
});

describe('clearInviteQueryParams', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('strips join and spectate params while keeping unrelated params and hash', () => {
    window.history.replaceState(
      null,
      '',
      '/?join=ABCDE&serverUrl=http%3A%2F%2F127.0.0.1%3A8787&spectate=WXYZ9#top',
    );
    clearInviteQueryParams();
    expect(window.location.search).toBe('?serverUrl=http%3A%2F%2F127.0.0.1%3A8787');
    expect(window.location.hash).toBe('#top');

    window.history.replaceState(null, '', '/?join=ABCDE');
    clearInviteQueryParams();
    expect(window.location.pathname + window.location.search).toBe('/');
  });
});

describe('useConfirmLeaveMatch', () => {
  let host: HTMLDivElement;
  let root: DomRoot;
  let hook!: ReturnType<typeof useConfirmLeaveMatch>;
  const onStartQuickMatch = vi.fn();
  const onStartHostLan = vi.fn();

  function Harness() {
    hook = useConfirmLeaveMatch({ onStartQuickMatch, onStartHostLan });
    return null;
  }

  const savedSolo = () =>
    saveSoloSnapshot({
      state: { ...emptyState(), phase: 'turn' },
      lobby: { players: [], host: null, rules: emptyState().rules },
      you: 0,
      matchStats: emptyMatchStats(),
    });

  beforeEach(async () => {
    const { createRoot } = (await import('react-dom/client' as string)) as {
      createRoot: (container: Element) => DomRoot;
    };
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    vi.clearAllMocks();
    useGame.getState().reset();
    useTutorial.getState().dismiss();
    clearSoloSnapshot();
    window.history.replaceState(null, '', '/');
    await act(async () => {
      root.render(<Harness />);
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    useGame.getState().reset();
    useTutorial.getState().dismiss();
    clearSoloSnapshot();
    window.history.replaceState(null, '', '/');
  });

  it('executes every lobby action immediately when no active match is present', async () => {
    await act(async () => {
      hook.runOrConfirmLeave({ kind: 'solo' });
      hook.runOrConfirmLeave({ kind: 'join', code: 'ABCDE' });
      hook.runOrConfirmLeave({ kind: 'join', code: 'WXYZ9', asSpectator: true });
      hook.runOrConfirmLeave({ kind: 'create' });
      hook.runOrConfirmLeave({ kind: 'quickMatch' });
      hook.runOrConfirmLeave({ kind: 'lan', hostUrl: 'http://10.0.0.2:7777', code: 'HKMNP' });
      hook.runOrConfirmLeave({ kind: 'hostLan' });
      hook.runOrConfirmLeave({ kind: 'tutorial', lessonId: 'basics' });
    });

    expect(hook.confirmLeaveOpen).toBe(false);
    expect(mockTransport.joinSolo).toHaveBeenCalledTimes(1);
    expect(mockTransport.joinOnline).toHaveBeenNthCalledWith(1, 'ABCDE', undefined);
    expect(mockTransport.joinOnline).toHaveBeenNthCalledWith(2, 'WXYZ9', { asSpectator: true });
    expect(mockTransport.joinOnline).toHaveBeenNthCalledWith(
      3,
      expect.stringMatching(/^[A-Z2-9]{5}$/),
    );
    expect(onStartQuickMatch).toHaveBeenCalledTimes(1);
    expect(mockTransport.joinLan).toHaveBeenCalledWith('http://10.0.0.2:7777', 'HKMNP');
    expect(onStartHostLan).toHaveBeenCalledTimes(1);
    expect(mockTransport.joinSoloTutorial).toHaveBeenCalledWith('basics');
  });

  it.each([
    ['solo', { kind: 'solo' as const }],
    ['join', { kind: 'join' as const, code: 'ABCDE' }],
    ['watch', { kind: 'join' as const, code: 'WXYZ9', asSpectator: true }],
    ['create', { kind: 'create' as const }],
    ['quickMatch', { kind: 'quickMatch' as const }],
    ['lan', { kind: 'lan' as const, hostUrl: 'http://10.0.0.2:7777', code: 'HKMNP' }],
    ['hostLan', { kind: 'hostLan' as const }],
    ['tutorial', { kind: 'tutorial' as const, lessonId: 'basics' }],
  ])('gates %s behind confirmation when a saved solo match exists', async (_label, action) => {
    savedSolo();

    await act(async () => hook.runOrConfirmLeave(action));
    expect(hook.confirmLeaveOpen).toBe(true);
    expect(mockTransport.joinSolo).not.toHaveBeenCalled();
    expect(mockTransport.joinOnline).not.toHaveBeenCalled();
    expect(mockTransport.joinLan).not.toHaveBeenCalled();
    expect(mockTransport.joinSoloTutorial).not.toHaveBeenCalled();
    expect(onStartQuickMatch).not.toHaveBeenCalled();
    expect(onStartHostLan).not.toHaveBeenCalled();

    await act(async () => hook.confirmLeaveAndProceed());
    expect(hook.confirmLeaveOpen).toBe(false);
    expect(mockTransport.leave).not.toHaveBeenCalled();
    if (action.kind === 'solo') expect(mockTransport.joinSolo).toHaveBeenCalledTimes(1);
    else if (action.kind === 'join') expect(mockTransport.joinOnline).toHaveBeenCalledTimes(1);
    else if (action.kind === 'create') {
      expect(mockTransport.joinOnline).toHaveBeenCalledTimes(1);
    } else if (action.kind === 'quickMatch') expect(onStartQuickMatch).toHaveBeenCalledTimes(1);
    else if (action.kind === 'lan') expect(mockTransport.joinLan).toHaveBeenCalledTimes(1);
    else if (action.kind === 'hostLan') expect(onStartHostLan).toHaveBeenCalledTimes(1);
    else if (action.kind === 'tutorial') {
      expect(mockTransport.joinSoloTutorial).toHaveBeenCalledWith('basics');
    }
  });

  it('clears stale ?join= on Stay so Resume match is no longer blocked (#496)', async () => {
    savedSolo();
    window.history.replaceState(null, '', '/?join=ABCDE&serverUrl=http%3A%2F%2F127.0.0.1%3A8787');

    await act(async () => hook.promptLeaveForInvite({ code: 'ABCDE' }));
    expect(hook.confirmLeaveOpen).toBe(true);

    await act(async () => hook.stayInCurrentMatch());
    expect(hook.confirmLeaveOpen).toBe(false);
    expect(window.location.search).toBe('?serverUrl=http%3A%2F%2F127.0.0.1%3A8787');
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
  });

  it('leaves live match before non-tutorial actions, avoids double leave for tutorial, and returns on Stay', async () => {
    useGame.setState({ state: { ...emptyState(), phase: 'turn' } });
    window.history.replaceState(null, '', '/?spectate=ABCDE');

    await act(async () => hook.promptLeaveForInvite({ code: 'ABCDE', asSpectator: true }));
    await act(async () => hook.stayInCurrentMatch());
    expect(window.location.search).toBe('');
    expect(mockRouter.dismissTo).toHaveBeenCalledWith('/match?solo=1');

    await act(async () => hook.runOrConfirmLeave({ kind: 'tutorial', lessonId: 'basics' }));
    await act(async () => hook.confirmLeaveAndProceed());
    expect(mockTransport.leave).not.toHaveBeenCalled();
    expect(mockTransport.joinSoloTutorial).toHaveBeenCalledWith('basics');

    await act(async () => hook.runOrConfirmLeave({ kind: 'quickMatch' }));
    await act(async () => hook.confirmLeaveAndProceed());
    expect(mockTransport.leave).toHaveBeenCalledTimes(1);
    expect(onStartQuickMatch).toHaveBeenCalledTimes(1);
  });
});
