import { act, type ReactElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Locale } from '../i18n';
import { useGame } from '../state/game';
import { buildReplayFixture } from './fixture';
import { PlaybackProvider, usePlayback } from './playback';

afterEach(() => {
  useGame.getState().setSettings({ locale: 'en' });
  vi.unstubAllGlobals();
});

async function createTestRoot() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const dom = (await import('react-dom/client' as string)) as {
    createRoot(container: Element): { render(element: ReactElement): void; unmount(): void };
  };
  return dom.createRoot(document.createElement('div'));
}

it('words the bookmarks of an English recording in the language of the app', async () => {
  const root = await createTestRoot();
  const record = buildReplayFixture({ seed: 5, hands: 1 });
  let labels: string[] = [];
  function Probe() {
    labels = usePlayback().bookmarks.map((b) => b.label);
    return null;
  }
  const show = (locale: Locale) =>
    act(async () => {
      useGame.getState().setSettings({ locale });
      root.render(
        <PlaybackProvider record={record}>
          <Probe />
        </PlaybackProvider>,
      );
    });

  await show('en');
  expect(labels).toEqual(record.bookmarks.map((b) => b.label));
  await show('zh-HK');
  expect(labels[0]).toMatch(/^第 1 局 — .*做莊$/);
  await act(async () => root.unmount());
});

it('rewinds to frame 0 when play() or togglePlay() is called on the final frame', async () => {
  const root = await createTestRoot();
  const record = buildReplayFixture({ seed: 5, hands: 1 });
  let latest!: ReturnType<typeof usePlayback>;
  function Probe() {
    latest = usePlayback();
    return null;
  }

  await act(async () => {
    root.render(
      <PlaybackProvider record={record} initialCursor={Number.POSITIVE_INFINITY}>
        <Probe />
      </PlaybackProvider>,
    );
  });

  expect(latest.totalFrames).toBeGreaterThan(1);
  expect(latest.cursor).toBe(latest.totalFrames - 1);
  expect(latest.isPlaying).toBe(false);

  // Play from the final frame rewinds to 0 and stays playing.
  await act(async () => latest.play());
  expect(latest.cursor).toBe(0);
  expect(latest.isPlaying).toBe(true);

  // Pause, jump back to the end, and test togglePlay() (Space key).
  await act(async () => latest.pause());
  await act(async () => latest.goto(latest.totalFrames - 1));
  expect(latest.cursor).toBe(latest.totalFrames - 1);
  expect(latest.isPlaying).toBe(false);

  await act(async () => latest.togglePlay());
  expect(latest.cursor).toBe(0);
  expect(latest.isPlaying).toBe(true);

  // Calling togglePlay() mid-playback pauses without rewinding.
  await act(async () => latest.goto(2));
  await act(async () => latest.togglePlay());
  expect(latest.cursor).toBe(2);
  expect(latest.isPlaying).toBe(false);

  await act(async () => root.unmount());
});

it('stays paused when play() or togglePlay() is invoked on a single-frame replay', async () => {
  const root = await createTestRoot();
  const full = buildReplayFixture({ seed: 5, hands: 1 });
  const singleFrameRecord = {
    ...full,
    frames: [full.frames[0]!],
  };
  let latest!: ReturnType<typeof usePlayback>;
  function Probe() {
    latest = usePlayback();
    return null;
  }

  await act(async () => {
    root.render(
      <PlaybackProvider record={singleFrameRecord}>
        <Probe />
      </PlaybackProvider>,
    );
  });

  expect(latest.totalFrames).toBe(1);
  await act(async () => latest.play());
  expect(latest.cursor).toBe(0);
  expect(latest.isPlaying).toBe(false);

  await act(async () => latest.togglePlay());
  expect(latest.cursor).toBe(0);
  expect(latest.isPlaying).toBe(false);

  await act(async () => root.unmount());
});

it('exposes a single memoized ReplayAnalysisContext across cursor steps and POV switches', async () => {
  const root = await createTestRoot();
  const record = buildReplayFixture({ seed: 5, hands: 1 });
  let latest!: ReturnType<typeof usePlayback>;
  function Probe() {
    latest = usePlayback();
    return null;
  }

  await act(async () => {
    root.render(
      <PlaybackProvider record={record}>
        <Probe />
      </PlaybackProvider>,
    );
  });

  const initialCtx = latest.analysisContext;
  expect(initialCtx.frames).toBe(record.frames);

  await act(async () => latest.step(1));
  await act(async () => latest.setPov(1));
  expect(latest.analysisContext).toBe(initialCtx);

  await act(async () => root.unmount());
});
