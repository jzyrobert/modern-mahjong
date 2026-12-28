import { faceKey, generateTacticalPuzzle } from '@mahjong/game-logic';
import { act, type ReactNode, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tileName } from '../../i18n/tiles';
import { useGame } from '../../state/game';
import { WaitChallenge } from './WaitChallenge';

vi.mock('react-native', () => vi.importActual('react-native-web' as string));
vi.mock('react-native-svg', () => ({
  default: () => null,
  Path: () => null,
}));
vi.mock('expo-router', () => ({
  useFocusEffect: (callback: () => void) => useEffect(callback, [callback]),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));
vi.mock('../Tile', () => ({
  TILE_CORNER_RADIUS_RATIO: 0.14,
  Tile: () => null,
}));

let root: { render(children: ReactNode): void; unmount(): void };
let host: HTMLElement;
let originalScrollIntoView: typeof Element.prototype.scrollIntoView | undefined;

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = vi.fn();
  useGame.getState().setSettings({ locale: 'en' });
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
  vi.unstubAllGlobals();
});

describe('WaitChallenge', () => {
  it('calls onSolve only once on rapid synchronous double-taps of Check waits', async () => {
    const puzzle = generateTacticalPuzzle('2026-06-15:waits', { kind: 'find-waits' });
    const onSolve = vi.fn();

    await act(async () => {
      root.render(
        <WaitChallenge puzzle={puzzle} daily={false} onSolve={onSolve} onNext={vi.fn()} />,
      );
    });

    // Select every exact winning wait tile.
    const expectedLabels = new Set(puzzle.waits.map((w) => `Wait ${tileName(w, 'en')}`));
    const checkboxes = Array.from(host.querySelectorAll<HTMLElement>('[role="checkbox"]'));
    let matchedCount = 0;
    for (const cb of checkboxes) {
      if (expectedLabels.has(cb.getAttribute('aria-label') ?? '')) {
        matchedCount++;
        await act(async () => {
          cb.click();
        });
      }
    }
    expect(matchedCount).toBe(puzzle.waits.length);

    const checkBtn = host.querySelector<HTMLElement>('[data-testid="puzzle-check-waits"]');
    expect(checkBtn).not.toBeNull();
    expect(puzzle.waits.map(faceKey).length).toBeGreaterThanOrEqual(2);

    // Fire two synchronous clicks before React flushes the re-render.
    await act(async () => {
      checkBtn!.click();
      checkBtn!.click();
    });

    expect(onSolve).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-testid="puzzle-result"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="puzzle-result"]')?.textContent).toContain('Optimal');
    const waits = host.querySelector('[data-testid="puzzle-winning-waits"]')?.textContent;
    for (const tile of puzzle.waits) expect(waits).toContain(tileName(tile, 'en'));
    expect(waits).not.toContain('Not selected');
  });

  it('names the winning tiles and marks only the ones the player missed', async () => {
    const puzzle = generateTacticalPuzzle('2026-06-15:waits', { kind: 'find-waits' });
    const onSolve = vi.fn();
    useGame.getState().setSettings({ locale: 'zh-HK' });
    await act(async () => {
      root.render(
        <WaitChallenge puzzle={puzzle} daily={false} onSolve={onSolve} onNext={vi.fn()} />,
      );
    });
    const firstName = tileName(puzzle.waits[0]!, 'zh-HK');
    const first = host.querySelector<HTMLElement>(`[aria-label="食糊牌 ${firstName}"]`);
    await act(async () => first!.click());
    await act(async () =>
      host.querySelector<HTMLElement>('[data-testid="puzzle-check-waits"]')!.click(),
    );
    const waits = host.querySelector('[data-testid="puzzle-winning-waits"]')?.textContent;
    expect(waits).toContain(firstName);
    expect(waits).not.toContain(`${firstName}未選`);
    for (const missed of puzzle.waits.slice(1)) {
      expect(waits).toContain(`${tileName(missed, 'zh-HK')}未選`);
    }
    expect(onSolve).not.toHaveBeenCalled();
  });
});
