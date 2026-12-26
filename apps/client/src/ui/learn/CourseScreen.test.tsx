import { emptyState } from '@mahjong/game-logic';
import { type ReactNode, act, useEffect } from 'react';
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
    // biome-ignore lint/correctness/useExhaustiveDependencies: test mock mirrors expo-router useFocusEffect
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
});
