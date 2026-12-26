import type { ClaimComparisonReport } from '@mahjong/game-logic';
import { type ReactNode, act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildReplayFixture } from '../../replay/fixture';
import { PlaybackProvider, usePlayback } from '../../replay/playback';
import { useGame } from '../../state/game';
import { ClaimComparisonCard } from './ClaimComparisonCard';
import { ReplayAnalysisPanel } from './ReplayAnalysisPanel';
import { QUICKLY_GRADED } from './heatmapHelpers';
import { type Decisions, useDecisions } from './useDecisions';

// Animations end at once in tests, so these wait for `settle`.
const motion = vi.hoisted(() => ({
  finish: undefined as ((r: { finished: true }) => void) | undefined,
}));
vi.mock('react-native', async () => {
  const web = await vi.importActual<Record<'Animated', object>>('react-native-web' as string);
  const timing = () => ({
    start: (done: typeof motion.finish) => {
      motion.finish = done;
    },
    stop: () => {},
  });
  return { ...web, Animated: { ...web.Animated, timing } };
});
vi.mock('expo-router', () => ({ useRouter: () => ({}) }));
vi.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));
vi.mock('react-native-svg', () => ({
  default: () => null,
  Circle: () => null,
  Defs: () => null,
  G: () => null,
  Line: () => null,
  LinearGradient: () => null,
  Path: () => null,
  Polygon: () => null,
  Polyline: () => null,
  Rect: () => null,
  Stop: () => null,
  Text: () => null,
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

let root: { render(children: ReactNode): void; unmount(): void };
let host: HTMLElement;

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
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
  useGame.getState().setSettings({ locale: 'en', terminology: 'mandarin' });
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const show = (hands: number, open: boolean) => {
  const record = records.get(hands) ?? buildReplayFixture({ seed: 5, hands });
  records.set(hands, record);
  return act(async () =>
    root.render(
      <PlaybackProvider record={record}>
        <ReplayAnalysisPanel open={open} onClose={() => {}} />
      </PlaybackProvider>,
    ),
  );
};
const records = new Map<number, ReturnType<typeof buildReplayFixture>>();
const accuracy = () => document.querySelector('[data-testid="replay-accuracy-pct"]');
const settle = () => act(async () => motion.finish?.({ finished: true }));

it('opens the review of a long match before grading it, and closes it with its figures', async () => {
  await show(6, false);
  await show(6, true);
  expect(document.body.textContent).toContain('Going over the moves');
  expect(accuracy()).toBeNull();
  await settle();
  expect(accuracy()?.textContent).toMatch(/%$/);
  expect(document.body.textContent).not.toContain('Going over the moves');

  await show(6, false);
  expect(accuracy()).not.toBeNull();
  await settle();
  expect(accuracy()).toBeNull();
});

it('grades a short match at once', async () => {
  await show(1, false);
  await show(1, true);
  expect(accuracy()?.textContent).toMatch(/%$/);
});

it('defers heavy timeline grading on long matches and shares PlaybackProvider analysisContext with Review', async () => {
  vi.useFakeTimers();
  const record = buildReplayFixture({ seed: 5, hands: 6 });
  expect(record.frames.length).toBeGreaterThan(QUICKLY_GRADED);

  let latestPlayback!: ReturnType<typeof usePlayback>;
  let latestDecisions!: Decisions;

  function Harness({ open }: { open: boolean }) {
    latestPlayback = usePlayback();
    latestDecisions = useDecisions();
    return <ReplayAnalysisPanel open={open} onClose={() => {}} />;
  }

  await act(async () =>
    root.render(
      <PlaybackProvider record={record}>
        <Harness open={false} />
      </PlaybackProvider>,
    ),
  );

  // Initial mount on a long match does not synchronously block with grading.
  expect(latestDecisions.markers).toEqual([]);
  expect(latestPlayback.analysisContext.hasFullSeatEvaluation(0, { includeClaims: true })).toBe(
    false,
  );

  // Deferred timer populates markers and caches seat 0 on the shared analysisContext.
  await act(async () => {
    vi.runOnlyPendingTimers();
  });
  expect(latestDecisions.markers.length).toBeGreaterThan(0);
  expect(latestPlayback.analysisContext.hasFullSeatEvaluation(0, { includeClaims: true })).toBe(
    true,
  );
  const seat0Markers = latestDecisions.markers;

  // Switching POV to an ungraded seat stays responsive (defers grading).
  await act(async () => latestPlayback.setPov(1));
  expect(latestDecisions.markers).toEqual([]);
  expect(latestPlayback.analysisContext.hasFullSeatEvaluation(1, { includeClaims: true })).toBe(
    false,
  );

  // Switching back to already-graded seat 0 returns cached markers synchronously!
  await act(async () => latestPlayback.setPov(0));
  expect(latestDecisions.markers).toEqual(seat0Markers);

  // Opening Review reuses the exact same PlaybackProvider analysisContext once settled.
  const sharedCtx = latestPlayback.analysisContext;
  await act(async () =>
    root.render(
      <PlaybackProvider record={record}>
        <Harness open={true} />
      </PlaybackProvider>,
    ),
  );
  expect(latestPlayback.analysisContext).toBe(sharedCtx);
  await settle();
  expect(accuracy()?.textContent).toMatch(/%$/);
  expect(sharedCtx.hasFullSeatEvaluation(1, { includeClaims: true })).toBe(true);
});

it('renders ClaimComparisonCard with localized Chinese reasons and Cantonese terminology', async () => {
  const report: ClaimComparisonReport = {
    seat: 0,
    discardedTile: { kind: 'suit', suit: 'man', rank: 4, copy: 0 },
    isSameAction: false,
    shantenDelta: -1,
    ukeireDelta: 4,
    optimal: {
      action: {
        kind: 'chi',
        with: [
          { kind: 'suit', suit: 'man', rank: 2, copy: 0 },
          { kind: 'suit', suit: 'man', rank: 3, copy: 0 },
        ],
      },
      shanten: 1,
      ukeire: 12,
      bestDiscard: null,
      tenpaiGrade: null,
      isConcealed: false,
      fitsFaanStrategy: true,
    },
    chosen: {
      action: { kind: 'pass' },
      shanten: 2,
      ukeire: 8,
      bestDiscard: null,
      tenpaiGrade: null,
      isConcealed: true,
      fitsFaanStrategy: true,
    },
    reasons: [
      'Improves hand speed to 1-shanten (vs 2-shanten).',
      'Keeps more live accepting tiles (12 vs 8 live copies).',
    ],
  };

  await act(async () => {
    useGame.getState().setSettings({ locale: 'zh-HK', terminology: 'cantonese' });
    root.render(
      <ClaimComparisonCard comparison={report} chosenLabel="實戰選擇" testID="claim-card" />,
    );
  });

  const cardText = host.querySelector('[data-testid="claim-card"]')?.textContent ?? '';
  expect(cardText).toContain('· 上');
  expect(cardText).not.toContain('Improves hand speed');
  expect(cardText).not.toContain('live copies');
  expect(cardText).toContain('向聽');

  await act(async () => {
    useGame.getState().setSettings({ locale: 'en', terminology: 'cantonese' });
    root.render(
      <ClaimComparisonCard comparison={report} chosenLabel="Actual play" testID="claim-card" />,
    );
  });

  const enCantoneseText = host.querySelector('[data-testid="claim-card"]')?.textContent ?? '';
  expect(enCantoneseText).toContain('Sheung (上)');
  expect(enCantoneseText).not.toContain('Chi (吃)');
});
