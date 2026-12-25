import { type ReactElement, act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Locale } from '../i18n';
import { useGame } from '../state/game';
import { buildReplayFixture } from './fixture';
import { PlaybackProvider, usePlayback } from './playback';

afterEach(() => useGame.getState().setSettings({ locale: 'en' }));

it('words the bookmarks of an English recording in the language of the app', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const dom = (await import('react-dom/client' as string)) as {
    createRoot(container: Element): { render(element: ReactElement): void };
  };
  const root = dom.createRoot(document.createElement('div'));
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
});
