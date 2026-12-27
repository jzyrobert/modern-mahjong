import { emptyState } from '@mahjong/game-logic';
import { act, type ReactNode, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JoinInfo } from '../../net/join-info';
import { useGame } from '../../state/game';
import { CourseFinish } from './CourseFinish';
import { CourseScreen } from './CourseScreen';
import { STEPS } from './course';
import { useCourseProgress } from './progress';

const mockRouter = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  back: vi.fn(),
  dismissTo: vi.fn(),
}));

const mockTransport = vi.hoisted(() => ({
  joinInfo: null as JoinInfo | null,
  joinSoloTutorial: vi.fn(),
}));

vi.mock('react-native', () => vi.importActual('react-native-web' as string));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock('react-native-svg', () => ({
  default: () => null,
  Path: () => null,
  Circle: () => null,
  Rect: () => null,
  Line: () => null,
  G: () => null,
}));
vi.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useFocusEffect: (callback: () => void) => {
    useEffect(callback, [callback]);
  },
}));
vi.mock('../../net/transport-context', () => ({
  useTransport: () => mockTransport,
}));
vi.mock('../Tile', () => ({
  Tile: () => null,
}));
vi.mock('./CourseDiagram', () => ({
  CourseDiagram: () => null,
}));
vi.mock('../menu/GlassSheet', () => ({
  GlassSheet: ({ children }: { children?: ReactNode }) => children ?? null,
}));
vi.mock('../useGoBack', () => ({
  useGoBack: () => vi.fn(),
}));
vi.mock('../useOrientation', () => ({
  useIsLandscape: () => false,
}));

let root: { render(children: ReactNode): void; unmount(): void };
let host: HTMLElement;

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  mockRouter.push.mockReset();
  mockRouter.replace.mockReset();
  mockRouter.back.mockReset();
  mockRouter.dismissTo.mockReset();
  mockTransport.joinInfo = null;
  mockTransport.joinSoloTutorial.mockReset();
  useGame.setState({ state: null });
  useGame.getState().setSettings({ locale: 'en' });
  useCourseProgress.setState({ completed: [], current: 0 });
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
  useGame.setState({ state: null });
  useGame.getState().setSettings({ locale: 'en' });
  vi.unstubAllGlobals();
});

describe('CourseScreen active-match redirect and accessibility', () => {
  it.each<[string, JoinInfo, string]>([
    ['online room', { kind: 'online', host: 'https://srv.test', code: 'ABCD' }, '/match?code=ABCD'],
    [
      'online spectator',
      { kind: 'online', host: 'https://srv.test', code: 'ABCD', spectate: true },
      '/match?code=ABCD&spectate=1',
    ],
    [
      'LAN room',
      { kind: 'lan', hostUrl: 'http://192.168.1.42:7777', code: 'WXYZ' },
      '/match?code=WXYZ&host=http%3A%2F%2F192.168.1.42%3A7777',
    ],
    ['solo match', { kind: 'solo' }, '/match?solo=1'],
  ])('preserves the active match URL for %s', async (_label, joinInfo, expectedUrl) => {
    mockTransport.joinInfo = joinInfo;
    useGame.setState({ state: emptyState() });

    await act(async () => {
      root.render(<CourseScreen />);
    });

    expect(mockRouter.dismissTo).toHaveBeenCalledTimes(1);
    expect(mockRouter.dismissTo).toHaveBeenCalledWith(expectedUrl);
  });

  it('does not redirect when no match is active', async () => {
    await act(async () => {
      root.render(<CourseScreen />);
    });
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
  });

  it('exposes course-title as a heading and keeps course-feedback live region persistently mounted', async () => {
    const step0 = STEPS[0]!;
    const wrongIndex = step0.choices.findIndex((_, idx) => idx !== step0.correct);
    expect(wrongIndex).toBeGreaterThanOrEqual(0);

    await act(async () => {
      root.render(<CourseScreen />);
    });

    const title = host.querySelector<HTMLElement>('[data-testid="course-title"]');
    expect(title?.getAttribute('role')).toBe('heading');
    expect(title?.textContent).toBe(step0.title.en);

    const liveRegion = host.querySelector<HTMLElement>('[data-testid="course-feedback-region"]');
    expect(liveRegion).not.toBeNull();
    expect(liveRegion?.getAttribute('aria-live')).toBe('polite');
    expect(host.querySelector('[data-testid="course-feedback"]')).toBeNull();

    // Selecting a wrong choice mounts course-feedback inside the same live region node.
    const wrongButton = host.querySelector<HTMLElement>(
      `[data-testid="course-option-${wrongIndex}"]`,
    )!;
    await act(async () => {
      wrongButton.click();
    });

    const liveRegionAfterWrong = host.querySelector<HTMLElement>(
      '[data-testid="course-feedback-region"]',
    );
    expect(liveRegionAfterWrong).toBe(liveRegion);
    const feedbackAfterWrong = liveRegionAfterWrong?.querySelector<HTMLElement>(
      '[data-testid="course-feedback"]',
    );
    expect(feedbackAfterWrong?.textContent).toContain(step0.choices[wrongIndex]!.feedback.en);

    // Selecting the correct choice updates feedback inside the same persistent live region node.
    const rightButton = host.querySelector<HTMLElement>(
      `[data-testid="course-option-${step0.correct}"]`,
    )!;
    await act(async () => {
      rightButton.click();
    });

    const liveRegionAfterRight = host.querySelector<HTMLElement>(
      '[data-testid="course-feedback-region"]',
    );
    expect(liveRegionAfterRight).toBe(liveRegion);
    const feedbackAfterRight = liveRegionAfterRight?.querySelector<HTMLElement>(
      '[data-testid="course-feedback"]',
    );
    expect(feedbackAfterRight?.textContent).toContain(step0.choices[step0.correct]!.feedback.en);
  });

  it('exposes CourseFinish title as a heading', async () => {
    await act(async () => {
      root.render(
        <CourseFinish
          completed={STEPS.map((s) => s.id)}
          isDesktop={false}
          onStartGuidedHand={vi.fn()}
          onJumpToStep={vi.fn()}
          onBackToLobby={vi.fn()}
        />,
      );
    });

    const title = host.querySelector<HTMLElement>('[data-testid="course-title"]');
    expect(title?.getAttribute('role')).toBe('heading');
  });

  it('tracks real completed steps on the progress bar when starting, skipping ahead, and jumping to summary', async () => {
    await act(async () => {
      root.render(<CourseScreen />);
    });

    const getBar = () => host.querySelector<HTMLElement>('[data-testid="course-progress"]')!;
    const getFill = () => host.querySelector<HTMLElement>('[data-testid="course-progress-fill"]')!;
    const getIndicator = () =>
      host.querySelector<HTMLElement>('[data-testid="course-step-indicator"]')!;

    // Fresh start: 0 of 24 completed.
    expect(getBar().getAttribute('role')).toBe('progressbar');
    expect(getBar().getAttribute('aria-valuemin')).toBe('0');
    expect(getBar().getAttribute('aria-valuemax')).toBe(String(STEPS.length));
    expect(getBar().getAttribute('aria-valuenow')).toBe('0');
    expect(getBar().getAttribute('aria-valuetext')).toBe(`0 of ${STEPS.length} steps completed`);
    expect(getFill().style.width).toBe('0%');
    expect(getIndicator().textContent).toBe(`Step 1 of ${STEPS.length}`);

    // Complete step 1, then skip ahead to step 12: bar stays at 1/24 (4%), not 12/24 (50%).
    await act(async () => {
      host
        .querySelector<HTMLElement>(`[data-testid="course-option-${STEPS[0]!.correct}"]`)!
        .click();
    });
    await act(async () => {
      host.querySelector<HTMLElement>('[data-testid="course-step-11"]')!.click();
    });
    expect(getBar().getAttribute('aria-valuenow')).toBe('1');
    expect(getBar().getAttribute('aria-valuetext')).toBe(`1 of ${STEPS.length} steps completed`);
    expect(getFill().style.width).toBe(`${Math.round((1 / STEPS.length) * 100)}%`);
    expect(getIndicator().textContent).toBe(`Step 12 of ${STEPS.length}`);

    // Jump to Summary with 1 completed: bar stays at 1/24 (4%), never 100%, with honest count.
    const summaryButton = host.querySelector<HTMLElement>(
      '[aria-label="Course summary and guided hand"]',
    )!;
    await act(async () => {
      summaryButton.click();
    });
    expect(getBar().getAttribute('aria-valuenow')).toBe('1');
    expect(getBar().getAttribute('aria-valuetext')).toBe(`1 of ${STEPS.length} steps completed`);
    expect(getFill().style.width).toBe(`${Math.round((1 / STEPS.length) * 100)}%`);
    expect(getIndicator().textContent).toBe(`Summary · 1/${STEPS.length}`);
  });

  it('shows localized progress text and 100% completion when all steps are done', async () => {
    useGame.getState().setSettings({ locale: 'zh-HK' });
    useCourseProgress.setState({ completed: [STEPS[0]!.id], current: 0 });

    await act(async () => {
      root.render(<CourseScreen />);
    });

    const summaryZh = host.querySelector<HTMLElement>('[aria-label="課程總結與指導牌局"]')!;
    await act(async () => {
      summaryZh.click();
    });
    const bar = host.querySelector<HTMLElement>('[data-testid="course-progress"]')!;
    const fill = host.querySelector<HTMLElement>('[data-testid="course-progress-fill"]')!;
    const indicator = host.querySelector<HTMLElement>('[data-testid="course-step-indicator"]')!;
    expect(bar.getAttribute('aria-valuenow')).toBe('1');
    expect(bar.getAttribute('aria-valuetext')).toBe(`已完成 1 / ${STEPS.length} 個步驟`);
    expect(fill.style.width).toBe(`${Math.round((1 / STEPS.length) * 100)}%`);
    expect(indicator.textContent).toBe(`總結 · 1/${STEPS.length}`);

    await act(async () => {
      useCourseProgress.setState({ completed: STEPS.map((s) => s.id), current: STEPS.length - 1 });
    });
    expect(bar.getAttribute('aria-valuenow')).toBe(String(STEPS.length));
    expect(bar.getAttribute('aria-valuetext')).toBe(
      `已完成 ${STEPS.length} / ${STEPS.length} 個步驟`,
    );
    expect(fill.style.width).toBe('100%');
    expect(indicator.textContent).toBe(`總結 · ${STEPS.length}/${STEPS.length}`);
  });
});
