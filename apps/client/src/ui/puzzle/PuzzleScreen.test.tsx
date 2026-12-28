import { faceKey, generateCategoryDrill, generateTacticalPuzzle } from '@mahjong/game-logic';
import { act, type ReactNode, useEffect } from 'react';
import { AppState } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tileName } from '../../i18n/tiles';
import { useGame } from '../../state/game';
import {
  drillSolvedCount,
  EMPTY_PUZZLE_STREAK,
  todayDateKey,
  usePuzzleStreak,
} from '../../state/puzzle-streak';
import { DailyResults } from './DailyResults';
import { drillSeedKey } from './drillHelpers';
import { PuzzleResult } from './PuzzleResult';
import { PuzzleScreen, usePuzzleDate } from './PuzzleScreen';

const mockClipboard = vi.hoisted(() => ({
  setStringAsync: vi.fn(),
}));

vi.mock('react-native', () => vi.importActual('react-native-web' as string));
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children?: ReactNode }) => children ?? null,
}));
vi.mock('react-native-svg', () => ({
  default: () => null,
  Path: () => null,
  Rect: () => null,
  Circle: () => null,
  Line: () => null,
  G: () => null,
}));
vi.mock('expo-router', () => ({
  useFocusEffect: (callback: () => void) => useEffect(callback, [callback]),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));
vi.mock('expo-clipboard', () => mockClipboard);
vi.mock('../Tile', () => ({
  TILE_CORNER_RADIUS_RATIO: 0.14,
  Tile: () => null,
}));
vi.mock('../menu/LobbyBackdrop', () => ({
  LobbyBackdrop: () => null,
}));
vi.mock('../useGoBack', () => ({
  useBackButton: () => ({ label: 'Back', onPress: vi.fn() }),
}));

let root: { render(children: ReactNode): void; unmount(): void };
let host: HTMLElement;

let originalScrollIntoView: typeof Element.prototype.scrollIntoView | undefined;

function DateProbe() {
  const date = usePuzzleDate();
  return <span data-testid="puzzle-date">{date}</span>;
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = vi.fn();
  mockClipboard.setStringAsync.mockReset();
  useGame.getState().setSettings({ locale: 'en' });
  usePuzzleStreak.setState({
    streak: { ...EMPTY_PUZZLE_STREAK, solvedModes: [] },
  });
  const { createRoot } = (await import('react-dom/client' as string)) as {
    createRoot: (container: Element) => typeof root;
  };
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  if (originalScrollIntoView === undefined) {
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  } else {
    HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
  }
  useGame.getState().setSettings({ locale: 'en' });
  usePuzzleStreak.setState({
    streak: { ...EMPTY_PUZZLE_STREAK, solvedModes: [] },
  });
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('usePuzzleDate', () => {
  it('waits past midnight with a +1000ms buffer before rolling over', async () => {
    vi.setSystemTime(new Date(2026, 5, 15, 23, 59, 58, 0));

    await act(async () => {
      root.render(<DateProbe />);
    });
    expect(host.textContent).toBe('2026-06-15');

    // Exactly at midnight (2000ms later), the +1000ms buffer has not yet fired.
    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    expect(host.textContent).toBe('2026-06-15');

    // After the +1000ms buffer elapses (00:00:01.000), the date rolls over.
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(host.textContent).toBe('2026-06-16');
  });

  it('re-arms instead of stalling when the timer wakes up early before midnight', async () => {
    vi.setSystemTime(new Date(2026, 5, 15, 23, 59, 55, 0));

    const scheduled: Array<{ fn: () => void; delay: number }> = [];
    const realSetTimeout = globalThis.setTimeout;
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
      handler: TimerHandler,
      timeout?: number,
      ...args: unknown[]
    ) => {
      if (typeof handler === 'function') {
        scheduled.push({ fn: handler as () => void, delay: Number(timeout ?? 0) });
      }
      return realSetTimeout(handler, timeout, ...args);
    }) as typeof setTimeout);

    await act(async () => {
      root.render(<DateProbe />);
    });
    expect(host.textContent).toBe('2026-06-15');
    expect(scheduled.length).toBe(1);
    expect(scheduled[0]!.delay).toBe(6000);

    // Simulate OS/JS timer jitter waking 1ms BEFORE midnight while todayDateKey() is still yesterday.
    vi.setSystemTime(new Date(2026, 5, 15, 23, 59, 59, 999));
    await act(async () => {
      scheduled[0]!.fn();
    });
    expect(host.textContent).toBe('2026-06-15');
    // Must have re-armed a follow-up timer (1ms until midnight + 1000ms buffer = 1001ms).
    expect(scheduled.length).toBe(2);
    expect(scheduled[1]!.delay).toBe(1001);

    // Advance past the re-armed timer to verify rollover succeeds.
    await act(async () => {
      vi.advanceTimersByTime(1001);
    });
    expect(host.textContent).toBe('2026-06-16');
    setTimeoutSpy.mockRestore();
  });

  it('refreshes on AppState active and re-arms safely if still on the same date', async () => {
    vi.setSystemTime(new Date(2026, 5, 15, 23, 59, 50, 0));

    let onChange: ((state: string) => void) | null = null;
    vi.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
      onChange = handler as (state: string) => void;
      return { remove: vi.fn() };
    });

    await act(async () => {
      root.render(<DateProbe />);
    });
    expect(host.textContent).toBe('2026-06-15');

    // App foregrounds while still on 2026-06-15 -> stays on 2026-06-15 and keeps timer armed.
    await act(async () => {
      onChange?.('active');
    });
    expect(host.textContent).toBe('2026-06-15');

    // App foregrounds after midnight -> immediately updates to 2026-06-16.
    vi.setSystemTime(new Date(2026, 5, 16, 0, 5, 0, 0));
    await act(async () => {
      onChange?.('active');
    });
    expect(host.textContent).toBe('2026-06-16');
  });
});

describe('puzzle persistent live regions', () => {
  it('mounts verdict and sweep live regions before reveal and populates them in place on 4/4 sweep', async () => {
    vi.setSystemTime(new Date(2026, 5, 15, 12, 0, 0, 0));
    const date = todayDateKey();
    usePuzzleStreak.setState({
      streak: {
        ...EMPTY_PUZZLE_STREAK,
        currentStreak: 1,
        bestStreak: 1,
        totalSolved: 1,
        lastSolvedDate: date,
        solvedDates: [date],
        solvedModes: ['daily-waits', 'daily-claim', 'daily-score'],
      },
    });

    await act(async () => {
      root.render(<PuzzleScreen initialMode="daily-discard" initialCategory="flush-building" />);
    });

    const verdictRegion = host.querySelector<HTMLElement>(
      '[data-testid="puzzle-verdict-announcer"]',
    );
    const sweepRegion = host.querySelector<HTMLElement>('[data-testid="puzzle-sweep-announcer"]');
    expect(verdictRegion).not.toBeNull();
    expect(sweepRegion).not.toBeNull();
    expect(verdictRegion?.getAttribute('aria-live')).toBe('polite');
    expect(sweepRegion?.getAttribute('aria-live')).toBe('polite');
    expect(verdictRegion?.textContent).toBe('');
    expect(sweepRegion?.textContent).toBe('');
    expect(host.querySelector('[data-testid="puzzle-daily-sweep-live"]')).toBeNull();

    // Solve the 4th daily challenge using the exact deterministic optimal tile.
    const puzzle = generateTacticalPuzzle(`${date}:discard`, { kind: 'best-discard' });
    const best = puzzle.optimalTiles[0]!;
    const bestLabel = `Discard ${tileName(best, 'en')}`;
    const bestButton = Array.from(
      host.querySelectorAll<HTMLElement>('[data-testid="puzzle-hand"] button'),
    ).find((el) => el.getAttribute('aria-label') === bestLabel);
    expect(bestButton).toBeDefined();

    await act(async () => {
      bestButton!.click();
    });

    // Exact same live-region DOM nodes must remain mounted and populated.
    expect(host.querySelector('[data-testid="puzzle-verdict-announcer"]')).toBe(verdictRegion);
    expect(host.querySelector('[data-testid="puzzle-sweep-announcer"]')).toBe(sweepRegion);
    expect(verdictRegion?.textContent).toContain('Optimal');
    expect(verdictRegion?.textContent).not.toContain('Daily Sweep');
    expect(sweepRegion?.textContent).toBe('Daily Sweep · 4/4');
    // The inner result banner should not duplicate aria-live when PuzzleScreen hosts it.
    expect(host.querySelector('[data-testid="puzzle-result"] [aria-live="polite"]')).toBeNull();
    // Sweep banner inside DailyResults stays visually mounted without duplicate aria-live.
    const sweepBanner = host.querySelector<HTMLElement>('[data-testid="puzzle-daily-sweep"]');
    expect(sweepBanner).not.toBeNull();
    expect(sweepBanner?.getAttribute('aria-live')).toBeNull();
  });

  it('announces verdicts through the persistent live region in skill-drills modes', async () => {
    vi.setSystemTime(new Date(2026, 5, 15, 12, 0, 0, 0));

    await act(async () => {
      root.render(<PuzzleScreen initialMode="skill-drills" initialCategory="flush-building" />);
    });

    const verdictRegion = host.querySelector<HTMLElement>(
      '[data-testid="puzzle-verdict-announcer"]',
    );
    expect(verdictRegion).not.toBeNull();
    expect(verdictRegion?.textContent).toBe('');

    const firstTile = host.querySelector<HTMLElement>('[data-testid="puzzle-hand"] button');
    expect(firstTile).not.toBeNull();
    await act(async () => {
      firstTile!.click();
    });

    expect(host.querySelector('[data-testid="puzzle-verdict-announcer"]')).toBe(verdictRegion);
    expect(verdictRegion?.textContent?.length).toBeGreaterThan(0);

    // Switching category clears the announcement without unmounting the live region node.
    const sevenPairs = host.querySelector<HTMLElement>(
      '[data-testid="drill-category-seven-pairs"]',
    );
    expect(sevenPairs).not.toBeNull();
    await act(async () => {
      sevenPairs!.click();
    });
    expect(host.querySelector('[data-testid="puzzle-verdict-announcer"]')).toBe(verdictRegion);
    expect(verdictRegion?.textContent).toBe('');
  });

  it('keeps aria-live on standalone PuzzleResult and persistent regions on standalone DailyResults', async () => {
    await act(async () => {
      root.render(
        <PuzzleResult
          correct
          summary="Good cut"
          calculatorPath="/calculator?h=123m"
          daily={false}
          onNext={vi.fn()}
        />,
      );
    });
    expect(host.querySelector('[data-testid="puzzle-result"] [aria-live="polite"]')).not.toBeNull();

    // Standalone DailyResults keeps sweep and manual-copy live regions mounted before reveal.
    mockClipboard.setStringAsync.mockResolvedValue(false);
    await act(async () => {
      root.render(
        <DailyResults
          dateKey="2026-06-15"
          completed={['daily-discard', 'daily-waits', 'daily-claim']}
          streak={1}
        />,
      );
    });
    const sweepLive = host.querySelector<HTMLElement>('[data-testid="puzzle-daily-sweep-live"]');
    const manualLive = host.querySelector<HTMLElement>('[data-testid="puzzle-share-manual-live"]');
    expect(sweepLive?.getAttribute('aria-live')).toBe('polite');
    expect(manualLive?.getAttribute('aria-live')).toBe('polite');
    expect(sweepLive?.textContent).toBe('');
    expect(manualLive?.textContent).toBe('');

    // Transition to 4/4 sweep populates the same persistent node.
    await act(async () => {
      root.render(
        <DailyResults
          dateKey="2026-06-15"
          completed={['daily-discard', 'daily-waits', 'daily-claim', 'daily-score']}
          streak={1}
        />,
      );
    });
    expect(host.querySelector('[data-testid="puzzle-daily-sweep-live"]')).toBe(sweepLive);
    expect(sweepLive?.textContent).toBe('Daily Sweep · 4/4');
    expect(
      host.querySelector('[data-testid="puzzle-daily-sweep"]')?.getAttribute('aria-live'),
    ).toBeNull();

    // Triggering clipboard fallback populates the persistent manual-copy live region.
    const shareBtn = host.querySelector<HTMLElement>('[data-testid="puzzle-share-daily"]')!;
    await act(async () => {
      shareBtn.click();
    });
    expect(host.querySelector('[data-testid="puzzle-share-manual-live"]')).toBe(manualLive);
    expect(manualLive?.textContent).toContain('Copy the results below manually.');
  });

  it('exercises wait-reading challenge verdict announcement via persistent live region', async () => {
    vi.setSystemTime(new Date(2026, 5, 15, 12, 0, 0, 0));
    const date = todayDateKey();
    const waitPuzzle = generateTacticalPuzzle(`${date}:waits`, { kind: 'find-waits' });
    const firstWait = waitPuzzle.waits[0]!;
    expect(faceKey(firstWait)).toBeGreaterThanOrEqual(0);

    await act(async () => {
      root.render(<PuzzleScreen initialMode="daily-waits" initialCategory="wait-reading" />);
    });

    const verdictRegion = host.querySelector<HTMLElement>(
      '[data-testid="puzzle-verdict-announcer"]',
    );
    expect(verdictRegion?.textContent).toBe('');

    const checkbox = host.querySelector<HTMLElement>('[role="checkbox"]');
    expect(checkbox).not.toBeNull();
    await act(async () => {
      checkbox!.click();
    });
    const checkBtn = host.querySelector<HTMLElement>('[data-testid="puzzle-check-waits"]');
    expect(checkBtn).not.toBeNull();
    await act(async () => {
      checkBtn!.click();
    });

    expect(host.querySelector('[data-testid="puzzle-verdict-announcer"]')).toBe(verdictRegion);
    expect(verdictRegion?.textContent?.length).toBeGreaterThan(0);
  });
});

describe('PuzzleScreen double-submit guard and midnight rollover date consistency', () => {
  it('prevents rapid synchronous double-taps from double-incrementing Skill Drill counts', async () => {
    vi.setSystemTime(new Date(2026, 5, 15, 12, 0, 0, 0));
    const date = todayDateKey();
    const drill = generateCategoryDrill('flush-building', drillSeedKey(date, 1));
    const bestLabel = `Discard ${tileName(drill.optimalTiles[0]!, 'en')}`;

    await act(async () => {
      root.render(<PuzzleScreen initialMode="skill-drills" initialCategory="flush-building" />);
    });

    const bestButton = Array.from(
      host.querySelectorAll<HTMLElement>('[data-testid="puzzle-hand"] button'),
    ).find((el) => el.getAttribute('aria-label') === bestLabel);
    expect(bestButton).toBeDefined();

    // Two synchronous clicks in the same turn before React re-renders.
    await act(async () => {
      bestButton!.click();
      bestButton!.click();
    });

    expect(drillSolvedCount(usePuzzleStreak.getState().streak, 'flush-building')).toBe(1);

    // Advancing to drill #2 allows the next solve to increment cleanly to 2.
    const nextBtn = host.querySelector<HTMLElement>('[data-testid="drill-next-button"]');
    expect(nextBtn).not.toBeNull();
    await act(async () => {
      nextBtn!.click();
    });

    const drill2 = generateCategoryDrill('flush-building', drillSeedKey(date, 2));
    const bestLabel2 = `Discard ${tileName(drill2.optimalTiles[0]!, 'en')}`;
    const bestButton2 = Array.from(
      host.querySelectorAll<HTMLElement>('[data-testid="puzzle-hand"] button'),
    ).find((el) => el.getAttribute('aria-label') === bestLabel2);
    expect(bestButton2).toBeDefined();

    await act(async () => {
      bestButton2!.click();
    });

    expect(drillSolvedCount(usePuzzleStreak.getState().streak, 'flush-building')).toBe(2);
  });

  it('uses PuzzleScreen date in PuzzleResult so midnight rollover buffers do not drop the 4/4 Daily Sweep badge', async () => {
    // Open PuzzleScreen 1 second before midnight on 2026-06-15 with 3/4 dailies done.
    vi.setSystemTime(new Date(2026, 5, 15, 23, 59, 59, 0));
    const prevDate = todayDateKey();
    expect(prevDate).toBe('2026-06-15');
    usePuzzleStreak.setState({
      streak: {
        ...EMPTY_PUZZLE_STREAK,
        currentStreak: 1,
        bestStreak: 1,
        totalSolved: 1,
        lastSolvedDate: prevDate,
        solvedDates: [prevDate],
        solvedModes: ['daily-waits', 'daily-claim', 'daily-score'],
      },
    });

    await act(async () => {
      root.render(<PuzzleScreen initialMode="daily-discard" initialCategory="flush-building" />);
    });

    // Advance clock to 00:00:00.500 on 2026-06-16 (inside the +1000ms midnight buffer:
    // todayDateKey() is now 2026-06-16, while PuzzleScreen's usePuzzleDate() is still 2026-06-15).
    vi.setSystemTime(new Date(2026, 5, 16, 0, 0, 0, 500));
    expect(todayDateKey()).toBe('2026-06-16');

    const puzzle = generateTacticalPuzzle(`${prevDate}:discard`, { kind: 'best-discard' });
    const bestLabel = `Discard ${tileName(puzzle.optimalTiles[0]!, 'en')}`;
    const bestButton = Array.from(
      host.querySelectorAll<HTMLElement>('[data-testid="puzzle-hand"] button'),
    ).find((el) => el.getAttribute('aria-label') === bestLabel);
    expect(bestButton).toBeDefined();

    await act(async () => {
      bestButton!.click();
    });

    const resultCard = host.querySelector<HTMLElement>('[data-testid="puzzle-result"]');
    expect(resultCard).not.toBeNull();
    expect(resultCard?.textContent).toContain('Daily Sweep · 4/4');
  });

  it('respects explicit date prop on standalone PuzzleResult even after midnight rollover', async () => {
    vi.setSystemTime(new Date(2026, 5, 16, 0, 0, 5, 0));
    usePuzzleStreak.setState({
      streak: {
        ...EMPTY_PUZZLE_STREAK,
        currentStreak: 1,
        bestStreak: 1,
        totalSolved: 1,
        lastSolvedDate: '2026-06-15',
        solvedDates: ['2026-06-15'],
        solvedModes: ['daily-discard', 'daily-waits', 'daily-claim', 'daily-score'],
      },
    });

    await act(async () => {
      root.render(
        <PuzzleResult
          correct
          summary="Swept"
          calculatorPath="/calculator?h=123m"
          daily
          date="2026-06-15"
          onNext={vi.fn()}
        />,
      );
    });

    expect(host.querySelector('[data-testid="puzzle-result"]')?.textContent).toContain(
      'Daily Sweep · 4/4',
    );
  });
});
