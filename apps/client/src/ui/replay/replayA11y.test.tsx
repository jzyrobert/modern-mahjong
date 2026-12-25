import { type ReactNode, act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildReplayFixture } from '../../replay/fixture';
import { PlaybackProvider, usePlayback } from '../../replay/playback';
import { useGame } from '../../state/game';
import { GlassScrubber } from './GlassScrubber';
import { ReplayAnnouncer } from './ReplayAnnouncer';
import { Scrubber } from './Scrubber';
import { useChapters } from './chapters';
import { mistakesAround } from './heatmapHelpers';
import { type Decisions, useDecisions } from './useDecisions';
import { useReplayKeys } from './useReplayKeys';

vi.mock('react-native', () => vi.importActual('react-native-web' as string));
vi.mock('react-native-svg', () => ({
  default: () => null,
  Line: () => null,
  Path: () => null,
  Rect: () => null,
}));

const dialog = vi.hoisted(() => ({ open: false }));
vi.mock('../useDismissLayer', () => ({ isDialogOpen: () => dialog.open }));

const record = buildReplayFixture({ seed: 5, hands: 1 });

let root: { render(children: ReactNode): void; unmount(): void };
let host: HTMLElement;

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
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
  dialog.open = false;
  useGame.getState().setSettings({ locale: 'en' });
  vi.unstubAllGlobals();
});

let playback: ReturnType<typeof usePlayback>;
let decisions: Decisions;

function Player({ glass, mistakes }: { glass: boolean; mistakes: readonly number[] }) {
  playback = usePlayback();
  const chapters = useChapters();
  const real = useDecisions();
  const { previous, next } = mistakesAround(
    mistakes.map((visibleCursor) => ({ visibleCursor, grade: 'mistake' as const })),
    playback.cursor,
  );
  decisions = {
    markers: real.markers,
    previousMistake: previous === undefined ? undefined : () => playback.goto(previous),
    nextMistake: next === undefined ? undefined : () => playback.goto(next),
  };
  useReplayKeys(decisions);
  return (
    <>
      <ReplayAnnouncer />
      {glass ? (
        <GlassScrubber
          chapters={chapters}
          decisions={decisions}
          showMistakes
          layout="stack"
          compact
        />
      ) : (
        <Scrubber chapters={chapters} decisions={decisions} compact />
      )}
    </>
  );
}

const show = (glass: boolean, mistakes: readonly number[] = [], cursor = 0) =>
  act(async () =>
    root.render(
      <PlaybackProvider record={record} initialCursor={cursor}>
        <Player glass={glass} mistakes={mistakes} />
      </PlaybackProvider>,
    ),
  );
const byLabel = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`)!;
const press = (key: string, target: EventTarget = document.body) => {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  return act(async () => {
    target.dispatchEvent(e);
  });
};

describe.each([
  ['classic', false],
  ['3D', true],
] as const)('the %s scrubber', (_, glass) => {
  it('has a timeline that is one slider and says how the frame was graded', async () => {
    await show(glass);
    const marker = decisions.markers[0]!;
    await act(async () => playback.goto(marker.visibleCursor));
    const timeline = byLabel('Replay timeline');
    expect(timeline.getAttribute('role')).toBe('slider');
    expect(timeline.querySelectorAll('button, [role="button"], [tabindex="0"]')).toHaveLength(0);
    expect(timeline.getAttribute('aria-valuenow')).toBe(String(marker.visibleCursor + 1));
    expect(timeline.getAttribute('aria-valuetext')).toContain(marker.label);
  });

  it('goes from mistake to mistake by button and by key', async () => {
    await show(glass, [4, 9]);
    expect(byLabel('Previous mistake').getAttribute('aria-disabled')).toBe('true');
    await act(async () => byLabel('Next mistake').click());
    expect(playback.cursor).toBe(4);
    await press('.');
    expect(playback.cursor).toBe(9);
    expect(byLabel('Next mistake').getAttribute('aria-disabled')).toBe('true');
    await press('.');
    expect(playback.cursor).toBe(9);
    await press(',');
    expect(playback.cursor).toBe(4);
  });

  it('has no control lower than 32 px', async () => {
    await show(glass, [4]);
    const controls = host.querySelectorAll<HTMLElement>(
      '[aria-label^="Speed"], [aria-label^="POV"], [aria-label$="mistake"], [aria-label$="bookmark"], [aria-label^="Step"], [aria-label="Play"]',
    );
    expect(controls.length).toBe(16);
    for (const el of Array.from(controls))
      expect(
        Number.parseFloat(getComputedStyle(el).height),
        el.getAttribute('aria-label')!,
      ).toBeGreaterThanOrEqual(32);
  });
});

it('chooses a focused option on Space instead of starting playback', async () => {
  await show(false);
  await press(' ', byLabel('Speed 2x'));
  expect(playback.speed).toBe(2);
  expect(playback.isPlaying).toBe(false);
});

it('leaves Space to a focused button, and every key to an open dialog', async () => {
  await show(false);
  await press(' ', byLabel('Step forward'));
  expect(playback.isPlaying).toBe(false);
  dialog.open = true;
  await press(' ');
  await press('ArrowRight');
  expect(playback.isPlaying).toBe(false);
  expect(playback.cursor).toBe(0);
  dialog.open = false;
  await press('ArrowRight');
  expect(playback.cursor).toBe(1);
  await press(' ');
  expect(playback.isPlaying).toBe(true);
});

it('says what happened on the frame the player stops on, not during playback', async () => {
  const thrown = record.frames.findIndex((f) => f.events.some((e) => e.t === 'discarded'));
  await show(false);
  const news = host.querySelector('[data-testid="replay-news"]')!;
  expect(news.getAttribute('aria-live')).toBe('polite');
  await act(async () => playback.goto(playback.visibleSeqs.indexOf(thrown)));
  expect(news.textContent).toMatch(/ discarded /);
  await act(async () => playback.play());
  expect(news.textContent).toBe('');
});

it('counts only mistakes, not lesser slips', () => {
  const markers = [
    { visibleCursor: 2, grade: 'mistake' as const },
    { visibleCursor: 5, grade: 'inaccuracy' as const },
    { visibleCursor: 8, grade: 'mistake' as const },
  ];
  expect(mistakesAround(markers, 5)).toEqual({ previous: 2, next: 8 });
  expect(mistakesAround(markers, 8)).toEqual({ previous: 2, next: undefined });
});
