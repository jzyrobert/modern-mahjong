import { tileFromId } from '@mahjong/game-logic';
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useGame } from '../../state/game';
import { ReadyHandBadge } from './ReadyHandBadge';

// With a Chinese font. `tableMarks.test.tsx` covers a system without one.
vi.mock('react-native', () => vi.importActual('react-native-web' as string));
vi.mock('../tableMarks', () => ({ useChineseFont: () => true }));
vi.mock('../Tile', () => ({ Tile: () => null }));
vi.mock('./TenpaiPreview', () => ({ TenpaiPreview: () => null }));

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

let root: DomRoot;
let host: HTMLElement;

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { createRoot } = (await import('react-dom/client' as string)) as {
    createRoot: (container: Element) => DomRoot;
  };
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  useGame.getState().setSettings({ locale: 'en' });
  vi.unstubAllGlobals();
});

test.each([
  ['en', true, 'READY2'],
  ['en', false, '聽2'],
  ['zh-HK', true, '聽2'],
  ['zh-Hans', true, '听2'],
] as const)('the low %s badge (quiet: %s) shows %s', async (locale, quiet, shown) => {
  useGame.getState().setSettings({ locale });
  const waits = [tileFromId(0), tileFromId(12)];
  await act(async () =>
    root.render(<ReadyHandBadge waits={waits} dense countOnly quiet={quiet} />),
  );
  expect(host.textContent).toBe(shown);
});
