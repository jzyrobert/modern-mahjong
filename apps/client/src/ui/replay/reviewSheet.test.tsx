import { type ReactNode, act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildReplayFixture } from '../../replay/fixture';
import { PlaybackProvider } from '../../replay/playback';
import { ReplayAnalysisPanel } from './ReplayAnalysisPanel';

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
vi.mock('react-native-svg', () => ({ default: () => null }));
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
