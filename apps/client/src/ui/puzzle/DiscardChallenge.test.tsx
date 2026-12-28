import {
  type BestDiscardPuzzle,
  generateCategoryDrill,
  generateTacticalPuzzle,
} from '@mahjong/game-logic';
import { act, type ReactNode, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Locale } from '../../i18n';
import { tileCode, tileName } from '../../i18n/tiles';
import { useGame } from '../../state/game';
import { DiscardChallenge } from './DiscardChallenge';

const mockRouter = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  back: vi.fn(),
}));

vi.mock('react-native', () => vi.importActual('react-native-web' as string));
vi.mock('react-native-svg', () => ({
  default: () => null,
  Path: () => null,
}));
vi.mock('expo-router', () => ({
  useFocusEffect: (callback: () => void) => useEffect(callback, [callback]),
  useRouter: () => mockRouter,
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
  mockRouter.push.mockReset();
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

describe('DiscardChallenge flush-building faanMin: 3', () => {
  it.each<[Locale, string]>([
    ['en', 'Minimum 3 faan'],
    ['zh-HK', '起糊 3 番'],
    ['zh-Hans', '起和 3 番'],
  ])(
    'shows the localized 3-faan minimum badge and deep-links min=3 (%s)',
    async (locale, badge) => {
      useGame.getState().setSettings({ locale });
      const drill = generateCategoryDrill('flush-building', '2026-12-23-1');

      await act(async () => {
        root.render(
          <DiscardChallenge puzzle={drill} daily={false} onSolve={vi.fn()} onNext={vi.fn()} />,
        );
      });

      expect(host.textContent).toContain(badge);

      const firstTile = host.querySelector<HTMLElement>('[data-testid="puzzle-hand"] button');
      expect(firstTile).not.toBeNull();
      await act(async () => {
        firstTile!.click();
      });

      const calcBtn = host.querySelector<HTMLElement>('[data-testid="puzzle-open-calculator"]');
      expect(calcBtn).not.toBeNull();
      await act(async () => {
        calcBtn!.click();
      });

      expect(mockRouter.push).toHaveBeenCalledTimes(1);
      const pushed = mockRouter.push.mock.calls[0]?.[0] as string;
      const url = new URL(pushed, 'https://example.test');
      expect(url.pathname).toBe('/calculator');
      expect(url.searchParams.get('min')).toBe('3');
    },
  );

  it.each(['seven-pairs', 'defense-folding'] as const)(
    'does not add the 3-faan minimum badge or min=3 query param for %s drills',
    async (category) => {
      const drill = generateCategoryDrill(category, '2026-12-23-1');

      await act(async () => {
        root.render(
          <DiscardChallenge puzzle={drill} daily={false} onSolve={vi.fn()} onNext={vi.fn()} />,
        );
      });

      expect(host.textContent).not.toContain('Minimum 3 faan');

      const firstTile = host.querySelector<HTMLElement>('[data-testid="puzzle-hand"] button');
      expect(firstTile).not.toBeNull();
      await act(async () => {
        firstTile!.click();
      });

      const calcBtn = host.querySelector<HTMLElement>('[data-testid="puzzle-open-calculator"]');
      expect(calcBtn).not.toBeNull();
      await act(async () => {
        calcBtn!.click();
      });

      expect(mockRouter.push).toHaveBeenCalledTimes(1);
      const pushed = mockRouter.push.mock.calls[0]?.[0] as string;
      const url = new URL(pushed, 'https://example.test');
      expect(url.searchParams.get('min')).toBeNull();
    },
  );
});

describe('DiscardChallenge top-candidate ukeire consistency', () => {
  it('displays true live ukeire matching DiscardComparisonCard for non-min-shanten top-4 candidates', async () => {
    let targetPuzzle: BestDiscardPuzzle | null = null;
    let nonMinCandidate: BestDiscardPuzzle['ranked'][number] | null = null;

    for (let i = 0; i < 60; i++) {
      const candidatePuzzle = generateTacticalPuzzle(`top4-ukeire-${i}`, { kind: 'best-discard' });
      const nonMin = candidatePuzzle.ranked
        .slice(0, 4)
        .find((r) => r.shanten > candidatePuzzle.shanten && r.ukeire > 0);
      if (nonMin) {
        targetPuzzle = candidatePuzzle;
        nonMinCandidate = nonMin;
        break;
      }
    }
    expect(targetPuzzle).not.toBeNull();
    expect(nonMinCandidate).not.toBeNull();

    await act(async () => {
      root.render(
        <DiscardChallenge
          puzzle={targetPuzzle!}
          daily={false}
          onSolve={vi.fn()}
          onNext={vi.fn()}
        />,
      );
    });

    const pickLabel = `Discard ${tileName(nonMinCandidate!.tile, 'en')}`;
    const pickButton = Array.from(
      host.querySelectorAll<HTMLElement>('[data-testid="puzzle-hand"] button'),
    ).find((el) => el.getAttribute('aria-label') === pickLabel);
    expect(pickButton).toBeDefined();

    await act(async () => {
      pickButton!.click();
    });

    const compareCard = host.querySelector<HTMLElement>('[data-testid="puzzle-discard-compare"]');
    expect(compareCard).not.toBeNull();
    const code = tileCode(nonMinCandidate!.tile, 'en');
    // Both DiscardComparisonCard and Top candidates report the exact same positive live ukeire.
    expect(compareCard?.textContent).toContain(`Unseen: ${nonMinCandidate!.ukeire}`);
    expect(host.textContent).toContain(`${code} · ${nonMinCandidate!.ukeire} unseen`);
    expect(host.textContent).not.toContain(`${code} · 0 unseen`);
  });
});
