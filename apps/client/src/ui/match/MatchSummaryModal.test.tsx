import type { MatchSummary } from '@mahjong/protocol';
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGame } from '../../state/game';
import { MatchSummaryModal } from './MatchSummaryModal';

vi.mock('react-native', async () => ({
  ...((await vi.importActual('react-native-web' as string)) as Record<string, unknown>),
  useWindowDimensions: () => ({ width: 412, height: 915, scale: 1, fontScale: 1 }),
  Modal: ({ visible, children }: { visible?: boolean; children?: ReactNode }) =>
    visible ? <dialog open>{children}</dialog> : null,
}));
vi.mock('react-native-svg', () => ({
  default: () => null,
  Circle: () => null,
  Line: () => null,
  Path: () => null,
  Rect: () => null,
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

interface DomRoot {
  render(children: ReactNode): void;
  unmount(): void;
}

const SUMMARY: MatchSummary = {
  matchLength: 'east',
  totalHands: 4,
  draws: 1,
  windsCompleted: 1,
  standings: ([0, 1, 2, 3] as const).map((seat) => ({
    seat,
    displayName: `Player ${seat}`,
    isBot: seat !== 0,
    score: seat === 0 ? 9 : -3,
    wins: seat === 0 ? 3 : 0,
    selfDrawWins: 0,
    highestFaan: seat === 0 ? 3 : 0,
  })),
};

describe('MatchSummaryModal actions', () => {
  let host: HTMLDivElement;
  let root: DomRoot;

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    useGame.getState().setSettings({ locale: 'en' });
    const { createRoot } = (await import('react-dom/client' as string)) as {
      createRoot: (container: Element) => DomRoot;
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

  const show = async (thumbSide: 'left' | 'right' | null, isHost = true) => {
    const calls = { onClose: vi.fn(), onLeave: vi.fn(), onRematch: vi.fn() };
    await act(async () =>
      root.render(
        <MatchSummaryModal
          open
          summary={SUMMARY}
          mySeat={0}
          onClose={calls.onClose}
          onLeave={calls.onLeave}
          onRematch={isHost ? calls.onRematch : undefined}
          thumbSide={thumbSide}
        />,
      ),
    );
    return calls;
  };
  const button = (text: string) =>
    Array.from(host.querySelectorAll<HTMLElement>('[role="button"]')).find(
      (el) => el.textContent === text,
    );

  it.each([
    [null, 'row', 'wrap'],
    ['left', 'row', 'wrap-reverse'],
    ['right', 'row-reverse', 'wrap-reverse'],
  ] as const)('thumb on %s: keeps every way on', async (thumbSide, direction, wrap) => {
    const calls = await show(thumbSide);
    const rematch = button('Rematch')!;
    const style = getComputedStyle(rematch.parentElement!);
    expect([style.flexDirection, style.flexWrap]).toEqual([direction, wrap]);
    // One-handed, the standings scroll and the actions stay.
    const body = host.querySelector('[data-testid="match-summary-modal"]')!;
    expect(body.textContent).toContain('+9');
    expect(body.contains(rematch)).toBe(thumbSide === null);

    await act(async () => rematch.click());
    expect(calls.onRematch).toHaveBeenCalledTimes(1);
    await act(async () => button('Back to table')!.click());
    expect(calls.onClose).toHaveBeenCalledTimes(1);
    await act(async () => button('Leave match')!.click());
    expect(calls.onLeave).toHaveBeenCalledTimes(1);
  });

  it('offers a guest no rematch', async () => {
    await show('left', false);
    expect(button('Rematch')).toBeUndefined();
    expect(button('Back to table')).toBeDefined();
    expect(button('Leave match')).toBeDefined();
  });
});
