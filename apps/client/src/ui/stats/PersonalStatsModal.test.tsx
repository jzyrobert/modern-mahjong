import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Locale } from '../../i18n';
import { emptyPersonalStats, type PersonalStats } from '../../state/personal-stats';
import { PersonalStatsModal } from './PersonalStatsModal';

const stateMock = vi.hoisted(() => ({
  stats: null as unknown as PersonalStats,
  resetStats: vi.fn<() => void>(),
  locale: 'en' as Locale,
  width: 390,
  height: 844,
  capturedStyles: new Map<string, Record<string, unknown>>(),
}));

vi.mock('../../state/personal-stats', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../state/personal-stats')>();
  return {
    ...actual,
    usePersonalStats: (
      selector: (s: { stats: PersonalStats; resetStats: () => void }) => unknown,
    ) => selector({ stats: stateMock.stats, resetStats: stateMock.resetStats }),
  };
});

import { MATCH_MESSAGES } from '../../i18n/match';

vi.mock('../../i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../i18n')>();
  return {
    ...actual,
    useI18n: () => ({
      locale: stateMock.locale,
      t: actual.MESSAGES[stateMock.locale],
      m: MATCH_MESSAGES[stateMock.locale],
    }),
  };
});

vi.mock('../Modal', () => ({
  Modal: ({ open, children }: { open: boolean; children?: ReactNode }) =>
    open ? <div data-testid="modal-root">{children}</div> : null,
}));

vi.mock('../match/SheetBody', () => ({
  SheetBody: ({ children, testID }: { children?: ReactNode; testID?: string }) => (
    <div data-testid={testID}>{children}</div>
  ),
}));

vi.mock('../menu/icons', () => ({
  CheckIcon: () => <span data-testid="check-icon">✓</span>,
}));

vi.mock('../menu/MenuButtons', () => ({
  GlassButton: ({
    children,
    onPress,
    testID,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    testID?: string;
  }) => (
    <button type="button" data-testid={testID} onClick={onPress}>
      {children}
    </button>
  ),
  DangerButton: ({
    children,
    onPress,
    testID,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    testID?: string;
    accessibilityLabel?: string;
  }) => (
    <button type="button" data-testid={testID} aria-label={accessibilityLabel} onClick={onPress}>
      {children}
    </button>
  ),
}));

function flattenStyle(style: unknown): Record<string, unknown> {
  if (!style) return {};
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map(flattenStyle));
  }
  return typeof style === 'object' ? (style as Record<string, unknown>) : {};
}

vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  useWindowDimensions: () => ({ width: stateMock.width, height: stateMock.height }),
  View: ({
    children,
    testID,
    accessibilityRole,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    testID?: string;
    accessibilityRole?: string;
    accessibilityLabel?: string;
  }) => (
    <div data-testid={testID} role={accessibilityRole} aria-label={accessibilityLabel}>
      {children}
    </div>
  ),
  Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  Pressable: ({
    children,
    onPress,
    testID,
    disabled,
    accessibilityRole,
    accessibilityLabel,
    accessibilityState,
    'aria-checked': ariaChecked,
    'aria-expanded': ariaExpanded,
    style,
  }: {
    children?: ReactNode | ((s: { pressed: boolean }) => ReactNode);
    onPress?: () => void;
    testID?: string;
    disabled?: boolean;
    accessibilityRole?: string;
    accessibilityLabel?: string;
    accessibilityState?: {
      checked?: boolean;
      selected?: boolean;
      expanded?: boolean;
      disabled?: boolean;
    };
    'aria-checked'?: boolean;
    'aria-expanded'?: boolean;
    style?: unknown;
  }) => {
    const resolved = typeof style === 'function' ? style({ pressed: false }) : style;
    if (testID) stateMock.capturedStyles.set(testID, flattenStyle(resolved));
    return (
      <button
        type="button"
        data-testid={testID}
        disabled={disabled}
        role={accessibilityRole}
        aria-label={accessibilityLabel}
        aria-checked={ariaChecked}
        aria-expanded={ariaExpanded}
        data-selected={accessibilityState?.selected ? 'true' : 'false'}
        data-disabled={accessibilityState?.disabled ? 'true' : 'false'}
        onClick={onPress}
      >
        {typeof children === 'function' ? children({ pressed: false }) : children}
      </button>
    );
  },
}));

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

describe('PersonalStatsModal', () => {
  let container: HTMLDivElement;
  let root: DomRoot;

  beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    stateMock.stats = emptyPersonalStats();
    stateMock.resetStats.mockReset();
    stateMock.locale = 'en';
    stateMock.width = 390;
    stateMock.height = 844;
    stateMock.capturedStyles.clear();
    const { createRoot } = (await import('react-dom/client' as string)) as {
      createRoot: (el: Element) => DomRoot;
    };
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const renderModal = (onClose = vi.fn()) => {
    act(() => {
      root.render(<PersonalStatsModal open onClose={onClose} />);
    });
    return onClose;
  };

  it('renders actionable full-opacity locked yaku chips, readable faan spacing, and ≥40px filter targets when empty', () => {
    renderModal();

    expect(container.querySelector('[data-testid="stats-outcome-bar"]')).toBeNull();

    const lockedChip = container.querySelector('[data-testid="stats-yaku-自摸"]') as HTMLElement;
    expect(lockedChip).not.toBeNull();
    expect(lockedChip.textContent).toContain('1 faan');
    expect(lockedChip.textContent).not.toContain('1faan');
    expect(lockedChip.getAttribute('aria-expanded')).toBe('false');
    expect(stateMock.capturedStyles.get('stats-yaku-自摸')?.opacity).toBeUndefined();

    for (const id of [
      'stats-yaku-filter-all',
      'stats-yaku-filter-unlocked',
      'stats-yaku-filter-locked',
      'stats-yaku-tier-all',
      'stats-yaku-tier-common',
      'stats-yaku-tier-rare',
      'stats-yaku-tier-limit',
    ]) {
      expect(stateMock.capturedStyles.get(id)?.minHeight).toBeGreaterThanOrEqual(40);
    }

    const resetBtn = container.querySelector(
      '[data-testid="stats-reset-button"]',
    ) as HTMLButtonElement;
    expect(resetBtn.disabled).toBe(true);
    expect(resetBtn.getAttribute('data-disabled')).toBe('true');
  });

  it('shows outcome breakdown, updates accessible filter states, expands inline rule cards, and confirms reset', () => {
    stateMock.stats = {
      ...emptyPersonalStats(),
      handsPlayed: 6,
      wins: 3,
      selfDrawWins: 2,
      draws: 1,
      losses: 2,
      totalFaan: 9,
      highestFaan: 4,
      currentStreak: 2,
      bestStreak: 2,
      discoveredYaku: { 自摸: 2, 混一色: 1 },
    };
    renderModal();

    expect(container.querySelector('[data-testid="stats-outcome-bar"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="stats-yaku-自摸"]')?.textContent).toContain('×2');

    const filterUnlocked = container.querySelector(
      '[data-testid="stats-yaku-filter-unlocked"]',
    ) as HTMLButtonElement;
    act(() => filterUnlocked.click());
    expect(filterUnlocked.getAttribute('aria-checked')).toBe('true');
    expect(filterUnlocked.getAttribute('data-selected')).toBe('true');

    const tierLimit = container.querySelector(
      '[data-testid="stats-yaku-tier-limit"]',
    ) as HTMLButtonElement;
    act(() => tierLimit.click());
    expect(tierLimit.getAttribute('aria-checked')).toBe('true');
    expect(container.textContent).toContain('No scoring patterns match this filter.');

    act(() => {
      (
        container.querySelector('[data-testid="stats-yaku-filter-all"]') as HTMLButtonElement
      ).click();
      (container.querySelector('[data-testid="stats-yaku-tier-all"]') as HTMLButtonElement).click();
    });

    const chip = container.querySelector('[data-testid="stats-yaku-人糊"]') as HTMLButtonElement;
    act(() => chip.click());
    expect(chip.getAttribute('aria-expanded')).toBe('true');

    const explanation = container.querySelector('[data-testid="stats-yaku-explanation"]');
    expect(explanation).not.toBeNull();
    expect(explanation?.textContent).toContain('人糊');
    // Inline placement: explanation renders after the tapped chip in DOM order.
    expect(
      chip.compareDocumentPosition(explanation!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    act(() => chip.click());
    expect(container.querySelector('[data-testid="stats-yaku-explanation"]')).toBeNull();

    // Two-step reset clears stats and collapses any expanded explanation.
    act(() => chip.click());
    expect(container.querySelector('[data-testid="stats-yaku-explanation"]')).not.toBeNull();
    act(() =>
      (container.querySelector('[data-testid="stats-reset-button"]') as HTMLButtonElement).click(),
    );
    act(() =>
      (
        container.querySelector('[data-testid="stats-reset-confirm-button"]') as HTMLButtonElement
      ).click(),
    );
    expect(stateMock.resetStats).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-testid="stats-yaku-explanation"]')).toBeNull();
  });

  it('uses localized zh-HK copy across chips and reset confirmation', () => {
    stateMock.locale = 'zh-HK';
    stateMock.stats = {
      ...emptyPersonalStats(),
      handsPlayed: 2,
      wins: 1,
      totalFaan: 3,
      highestFaan: 3,
      discoveredYaku: { 自摸: 1 },
    };
    renderModal();

    expect(container.querySelector('[data-testid="stats-yaku-混一色"]')?.textContent).toContain(
      '3',
    );
    act(() =>
      (container.querySelector('[data-testid="stats-reset-button"]') as HTMLButtonElement).click(),
    );
    expect(container.querySelector('[data-testid="stats-reset-confirm-button"]')?.textContent).toBe(
      '確認重設',
    );
  });
});
