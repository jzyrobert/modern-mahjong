// @vitest-environment jsdom
import { emptyState } from '@mahjong/game-logic';
import { emptyMatchStats } from '@mahjong/match-session';
import type { ReactNode, Ref } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGame } from '../../state/game';
import { clearSoloSnapshot, saveSoloSnapshot } from '../../state/solo-persist';
import { useTutorial } from '../../state/tutorial';
import { ConfirmLeaveMatchModal, hasActiveMatchToConfirm } from './ConfirmLeaveMatchModal';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

vi.mock('react-native', async () => {
  const { forwardRef } = await import('react');
  const View = forwardRef(
    ({ children, testID }: { children?: ReactNode; testID?: string }, ref: Ref<HTMLDivElement>) => (
      <div ref={ref} data-testid={testID}>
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
});
