import { type ClaimOrPassPuzzle, generateTacticalPuzzle } from '@mahjong/game-logic';
import { act, type ReactNode, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Locale } from '../../i18n';
import { useGame } from '../../state/game';
import { buildPuzzleClaimComparison } from '../replay/claimCompareHelpers';
import { ClaimChallenge } from './ClaimChallenge';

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

function findFaan3PassPuzzle(): { puzzle: ClaimOrPassPuzzle; wrongKind: 'chi' | 'peng' | 'gang' } {
  for (let i = 0; i < 60; i++) {
    const puzzle = generateTacticalPuzzle(`claim-ui-faan3-${i}`, { kind: 'claim-or-pass' });
    if (puzzle.rules.faanMin !== 3 || puzzle.optimalClaim.kind !== 'pass') continue;
    const alt = puzzle.legalClaims.find(
      (k): k is 'chi' | 'peng' | 'gang' => k === 'chi' || k === 'peng' || k === 'gang',
    );
    if (!alt) continue;
    const report = buildPuzzleClaimComparison(puzzle, alt);
    if (report?.reasons.some((r) => r.includes('3-faan'))) {
      return { puzzle, wrongKind: alt };
    }
  }
  throw new Error('Expected a deterministic faanMin: 3 disciplined-pass puzzle');
}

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

describe('ClaimChallenge comparison localization', () => {
  it.each<Locale>(['zh-HK', 'zh-Hans'])(
    'preserves 3 番 in ClaimComparisonCard without double-localization (%s)',
    async (locale) => {
      useGame.getState().setSettings({ locale });
      const { puzzle, wrongKind } = findFaan3PassPuzzle();

      await act(async () => {
        root.render(
          <ClaimChallenge puzzle={puzzle} daily={false} onSolve={vi.fn()} onNext={vi.fn()} />,
        );
      });

      const wrongButton = host.querySelector<HTMLElement>(
        `[data-testid="puzzle-claim-${wrongKind}"]`,
      );
      expect(wrongButton).not.toBeNull();
      await act(async () => {
        wrongButton!.click();
      });

      const compareCard = host.querySelector<HTMLElement>('[data-testid="puzzle-claim-compare"]');
      expect(compareCard).not.toBeNull();
      expect(compareCard?.textContent).toContain('3 番');
    },
  );
});
