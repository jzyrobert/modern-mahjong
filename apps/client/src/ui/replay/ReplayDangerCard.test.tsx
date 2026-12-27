import { emptyState, type GameState } from '@mahjong/game-logic';
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MATCH_MESSAGES } from '../../i18n/match';
import { buildReplayFixture } from '../../replay/fixture';
import { ReplayDangerCard } from './ReplayDangerCard';

const localeMock = vi.hoisted(() => ({ locale: 'en' as 'en' | 'zh-HK' | 'zh-Hans' }));
const captured = vi.hoisted(() => ({
  cardStyle: null as Record<string, unknown> | null,
  headingColors: [] as string[],
  scrollCount: 0,
}));

vi.mock('../../i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../i18n')>();
  return {
    ...actual,
    useI18n: () => ({
      locale: localeMock.locale,
      t: actual.MESSAGES[localeMock.locale],
      m: MATCH_MESSAGES[localeMock.locale],
    }),
  };
});

vi.mock('../Tile', () => ({
  Tile: () => <span data-testid="mock-tile" />,
}));

function flattenStyle(style: unknown): Record<string, unknown> {
  if (!style) return {};
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flattenStyle));
  return typeof style === 'object' ? (style as Record<string, unknown>) : {};
}

vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  View: ({
    children,
    testID,
    style,
  }: {
    children?: ReactNode;
    testID?: string;
    style?: unknown;
  }) => {
    if (testID === 'replay-danger-card') captured.cardStyle = flattenStyle(style);
    return <div data-testid={testID}>{children}</div>;
  },
  ScrollView: ({ children }: { children?: ReactNode }) => {
    captured.scrollCount += 1;
    return <div data-testid="danger-scroll">{children}</div>;
  },
  Text: ({ children, style }: { children?: ReactNode; style?: unknown }) => {
    const color = flattenStyle(style).color;
    if (typeof color === 'string') captured.headingColors.push(color);
    return <span>{children}</span>;
  },
  Pressable: ({
    children,
    onPress,
    testID,
    accessibilityRole,
    accessibilityLabel,
  }: {
    children?: ReactNode | ((s: { pressed: boolean }) => ReactNode);
    onPress?: () => void;
    testID?: string;
    accessibilityRole?: string;
    accessibilityLabel?: string;
  }) => (
    <button
      type="button"
      data-testid={testID}
      role={accessibilityRole}
      aria-label={accessibilityLabel}
      onClick={onPress}
    >
      {typeof children === 'function' ? children({ pressed: false }) : children}
    </button>
  ),
}));

function buildThreatState(): GameState {
  const base = emptyState();
  const man = (rank: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9, copy: 0 | 1 | 2 | 3 = 0) => ({
    kind: 'suit' as const,
    suit: 'man' as const,
    rank,
    copy,
  });
  const pin = (rank: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9, copy: 0 | 1 | 2 | 3 = 0) => ({
    kind: 'suit' as const,
    suit: 'pin' as const,
    rank,
    copy,
  });
  return {
    ...base,
    phase: 'awaitingClaims',
    turn: 0,
    wall: Array.from({ length: 12 }, (_, i) =>
      pin(((i % 9) + 1) as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9, 3),
    ),
    melds: {
      0: [],
      1: [
        { kind: 'chi', tiles: [man(1, 0), man(2, 0), man(3, 0)], from: 0 },
        { kind: 'chi', tiles: [man(7, 0), man(8, 0), man(9, 0)], from: 0 },
        { kind: 'peng', tiles: [man(9, 1), man(9, 2), man(9, 3)], from: 2 },
      ],
      2: [],
      3: [],
    },
    discards: { 0: [man(5, 0)], 1: [pin(1, 0)], 2: [], 3: [] },
    discardOrder: [
      { tile: pin(1, 0), from: 1 },
      { tile: man(5, 0), from: 0 },
    ],
    lastDiscard: { tile: man(5, 0), from: 0 },
  };
}

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

describe('ReplayDangerCard', () => {
  const header = buildReplayFixture({ seed: 5, hands: 1 }).header;
  let host: HTMLDivElement;
  let root: DomRoot;

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    localeMock.locale = 'en';
    captured.cardStyle = null;
    captured.headingColors = [];
    captured.scrollCount = 0;
    const { createRoot } = (await import('react-dom/client' as string)) as {
      createRoot: (el: Element) => DomRoot;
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

  it('uses dark-ink colors on paper, scrolls body content, and wires the close button', () => {
    const onClose = vi.fn();
    act(() => {
      root.render(
        <ReplayDangerCard
          state={buildThreatState()}
          viewerSeat={0}
          handShown
          header={header}
          theme="paper"
          onClose={onClose}
        />,
      );
    });

    expect(captured.scrollCount).toBe(1);
    expect(captured.cardStyle?.maxHeight).toBe('100%');
    expect(captured.headingColors).toContain('#9b2c20');
    expect(captured.headingColors).toContain('#1c6b41');
    expect(captured.headingColors).not.toContain('#eb8f80');
    expect(captured.headingColors).not.toContain('#6dd19c');

    const closeBtn = host.querySelector('[data-testid="replay-danger-close"]') as HTMLButtonElement;
    expect(closeBtn).not.toBeNull();
    expect(closeBtn.getAttribute('aria-label')).toBe('Close');
    act(() => closeBtn.click());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('omits the close button when rendered inline and uses solid glass tokens', () => {
    act(() => {
      root.render(
        <ReplayDangerCard
          state={buildThreatState()}
          viewerSeat={0}
          handShown
          header={header}
          theme="glass"
        />,
      );
    });

    expect(host.querySelector('[data-testid="replay-danger-close"]')).toBeNull();
    expect(captured.cardStyle?.backgroundColor).toBe('rgba(11,21,18,0.95)');
    expect(captured.headingColors).toContain('#f2a397');
    expect(captured.headingColors).toContain('#6dd19c');
  });
});
