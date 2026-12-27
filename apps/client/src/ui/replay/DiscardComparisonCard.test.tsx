import { type DiscardComparisonResult, type Meld, parseHandNotation } from '@mahjong/game-logic';
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGame } from '../../state/game';
import { DiscardComparisonCard } from './DiscardComparisonCard';
import { buildPuzzleDiscardComparison, formatComparisonReason } from './discardCompareHelpers';

vi.mock('react-native', () => vi.importActual('react-native-web' as string));
vi.mock('../Tile', () => ({ Tile: () => null }));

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
  useGame.getState().setSettings({ locale: 'en' });
  vi.unstubAllGlobals();
});

function buildSampleComparison(): DiscardComparisonResult {
  const parsed = parseHandNotation('123p 456s 789s 23p 5m EE');
  if (!parsed.ok) throw new Error(parsed.error.message);
  const man = (rank: 1 | 2 | 3 | 7 | 8 | 9, copy: 0 | 1 | 2 = 0) => ({
    kind: 'suit' as const,
    suit: 'man' as const,
    rank,
    copy,
  });
  const oppMelds: Meld[] = [
    { kind: 'chi', tiles: [man(1), man(2), man(3)], from: 0 },
    { kind: 'chi', tiles: [man(7), man(8), man(9)], from: 0 },
    { kind: 'peng', tiles: [man(9, 0), man(9, 1), man(9, 2)], from: 2 },
  ];
  const safeGenbutsu = parsed.concealed.find(
    (t) => t.kind === 'suit' && t.suit === 'pin' && t.rank === 1,
  )!;
  const dangerousMan = parsed.concealed.find(
    (t) => t.kind === 'suit' && t.suit === 'man' && t.rank === 5,
  )!;
  const cmp = buildPuzzleDiscardComparison({
    hand: parsed.concealed,
    optimalTile: safeGenbutsu,
    chosenTile: dangerousMan,
    category: 'defense-folding',
    opponentMelds: oppMelds,
    opponentDiscards: [safeGenbutsu],
  });
  if (!cmp) throw new Error('expected sample comparison');
  return cmp;
}

describe('DiscardComparisonCard', () => {
  it('renders localized reasons when preferred is candidate a (optimal)', async () => {
    const cmp = buildSampleComparison();
    expect(cmp.preferred).toBe('a');
    await act(async () =>
      root.render(
        <DiscardComparisonCard
          comparison={cmp}
          chosenLabel="Your pick"
          testID="puzzle-discard-compare"
        />,
      ),
    );
    expect(host.textContent).toContain('Why was the optimal discard better?');
    expect(host.textContent).toContain(formatComparisonReason('safer-discard', 'en'));
  });

  it('never prints preferred === "b" reasons verbatim under "Why optimal wins"', async () => {
    const cmp: DiscardComparisonResult = {
      ...buildSampleComparison(),
      preferred: 'b',
      reasons: ['better-shanten', 'more-live-waits'],
    };
    await act(async () =>
      root.render(
        <DiscardComparisonCard
          comparison={cmp}
          chosenLabel="Your pick"
          testID="puzzle-discard-compare"
        />,
      ),
    );
    expect(host.textContent).toContain('Why was the optimal discard better?');
    expect(host.textContent).not.toContain(formatComparisonReason('better-shanten', 'en'));
    expect(host.textContent).not.toContain(formatComparisonReason('more-live-waits', 'en'));
  });

  it('does not print tie reasons under "Why optimal wins"', async () => {
    const cmp: DiscardComparisonResult = {
      ...buildSampleComparison(),
      preferred: 'tie',
      reasons: ['identical-face'],
    };
    await act(async () =>
      root.render(
        <DiscardComparisonCard
          comparison={cmp}
          chosenLabel="Your pick"
          testID="puzzle-discard-compare"
        />,
      ),
    );
    expect(host.textContent).not.toContain(formatComparisonReason('identical-face', 'en'));
  });
});
