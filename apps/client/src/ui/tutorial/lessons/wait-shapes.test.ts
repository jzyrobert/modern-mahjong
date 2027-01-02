import { emptyState, startHand, tileId, waitTiles } from '@mahjong/game-logic';
import { act, createElement, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TransportProvider, useTransport } from '../../../net/transport-context';
import { useGame } from '../../../state/game';
import { activeStepOf, useTutorial } from '../../../state/tutorial';
import { useTutorialController } from '../useTutorialController';
import { installSeat0Hand, waitShapesLesson } from './wait-shapes';

vi.mock('react-native', () => ({
  Platform: { OS: 'web' },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('expo-router', () => ({ router: {}, useLocalSearchParams: () => ({}) }));
vi.mock('../../../net/lan-host-bridge', () => ({ getActiveLanHostBridge: () => null }));
vi.mock('../../../net/server-host', () => ({ resolveServerHost: () => 'http://server.test' }));
vi.mock('../../../net/stats', () => ({
  reportTutorial: () => {},
  reportVisit: () => {},
  statsLeaveMatch: () => {},
  statsOnEvents: () => {},
  statsOnTable: vi.fn(),
}));
vi.mock('../../../sound', () => ({
  playTileClick: () => {},
  playDiceRoll: () => {},
  playWinFanfare: () => {},
}));

describe('wait-shapes lesson production pacing & donor swap', () => {
  let net: ReturnType<typeof useTransport>;
  let root: { render(element: ReactElement): void; unmount(): void };

  const Table = () => {
    net = useTransport();
    useTutorialController();
    return null;
  };

  const step = async (fn: () => void, ms = 0) => {
    await act(async () => fn());
    await act(async () => {
      vi.advanceTimersByTime(ms);
    });
  };

  beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    globalThis.__MAHJONG_TEST_RENDERER__ = 'classic';
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    useGame.getState().reset();
    useTutorial.getState().dismiss();
    const { createRoot } = (await import('react-dom/client' as string)) as {
      createRoot: (el: Element) => typeof root;
    };
    root = createRoot(document.createElement('div'));
    await act(async () =>
      root.render(createElement(TransportProvider, null, createElement(Table))),
    );
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    useGame.getState().reset();
    useTutorial.getState().dismiss();
    vi.useRealTimers();
  });

  it('waits through all 3s-paced bot turns before entering kanchan so staged hands are never overwritten', async () => {
    await step(() => net.joinSoloTutorial('wait-shapes'));
    expect(activeStepOf(useTutorial.getState())?.id).toBe('intro');

    // Advance intro -> discard.
    await step(() => useTutorial.getState().advance());
    expect(activeStepOf(useTutorial.getState())?.id).toBe('discard');

    // Discard the West wind (honour W) to enter tenpai.
    const west = useGame
      .getState()
      .state!.hands[0].find((t) => t.kind === 'honor' && t.honor === 'W')!;
    expect(west).toBeDefined();
    await step(() => net.send({ t: 'discard', seat: 0, tile: west }));

    // Immediately after discarding, bots have not finished (~9 s under 3 s pacing).
    // The lesson must hold on `watch`, not jump straight to `kanchan`.
    expect(activeStepOf(useTutorial.getState())?.id).toBe('watch');

    // After bot 1 (3 s) and bot 2 (6 s), still waiting for bot 3.
    await step(() => {}, 3_000);
    expect(activeStepOf(useTutorial.getState())?.id).toBe('watch');
    await step(() => {}, 3_000);
    expect(activeStepOf(useTutorial.getState())?.id).toBe('watch');

    // After bot 3 (9 s total), play returns to seat 0 (pre-draw) and advances to kanchan.
    await step(() => {}, 3_000);
    const stateAtKanchan = useGame.getState().state!;
    expect(stateAtKanchan.phase).toBe('turn');
    expect(stateAtKanchan.turn).toBe(0);
    expect(stateAtKanchan.hasDrawn).toBe(false);
    expect(activeStepOf(useTutorial.getState())?.id).toBe('kanchan');

    // Advance to ryanmen (`setupBeforeStep` swaps seat 0's hand) and advance timers
    // well past any bot timer window to confirm no late delta overwrites the staged hand.
    await step(() => useTutorial.getState().advance());
    expect(activeStepOf(useTutorial.getState())?.id).toBe('ryanmen');
    await step(() => {}, 15_000);

    const ryanmenHand = useGame.getState().state!.hands[0];
    expect(ryanmenHand).toHaveLength(13);
    const ryanmenWaits = waitTiles({ hand: ryanmenHand, exposedMelds: 0, allowSpecial: false });
    expect(ryanmenWaits).toHaveLength(2);
    expect(
      ryanmenWaits.every(
        (w) => w.kind === 'suit' && w.suit === 'pin' && (w.rank === 6 || w.rank === 9),
      ),
    ).toBe(true);

    // Remaining shape steps also stay intact across delayed timers.
    await step(() => useTutorial.getState().advance(), 6_000);
    expect(activeStepOf(useTutorial.getState())?.id).toBe('shanpon');
    expect(
      waitTiles({ hand: useGame.getState().state!.hands[0], exposedMelds: 0, allowSpecial: false }),
    ).toHaveLength(2);

    await step(() => useTutorial.getState().advance(), 6_000);
    expect(activeStepOf(useTutorial.getState())?.id).toBe('tanki');
    expect(
      waitTiles({ hand: useGame.getState().state!.hands[0], exposedMelds: 0, allowSpecial: false }),
    ).toHaveLength(1);
  });

  it('installSeat0Hand swaps a needed tile from state.discards[1] while preserving counts and 136-tile uniqueness', () => {
    const base = waitShapesLesson.prepareState!(
      startHand(emptyState(), waitShapesLesson.seed, waitShapesLesson.dealer).state,
    );
    // Simulate post-discard 13-tile seat 0 hand (drop W).
    const westIdx = base.hands[0].findIndex((t) => t.kind === 'honor' && t.honor === 'W');
    const seat0AfterDiscard = base.hands[0].filter((_, i) => i !== westIdx);
    const seat0Discards = [base.hands[0][westIdx]!];

    // Relocate 7-pin copy 0 (required by RYANMEN_HAND_13) out of whichever non-seat-0
    // location holds it and into `state.discards[1]`, as if seat 1 had discarded it.
    const targetTile = {
      kind: 'suit' as const,
      suit: 'pin' as const,
      rank: 7 as const,
      copy: 0 as const,
    };
    const targetId = tileId(targetTile);

    const hands = {
      0: seat0AfterDiscard,
      1: [...base.hands[1]],
      2: [...base.hands[2]],
      3: [...base.hands[3]],
    };
    const wall = [...base.wall];
    const deadWall = [...base.deadWall];
    let removed = false;
    for (const pool of [hands[1], hands[2], hands[3], wall, deadWall]) {
      const idx = pool.findIndex((t) => tileId(t) === targetId);
      if (idx >= 0) {
        pool.splice(idx, 1);
        removed = true;
        break;
      }
    }
    expect(removed).toBe(true);

    const stateWithBotDiscard = {
      ...base,
      hands,
      wall,
      deadWall,
      discards: {
        0: seat0Discards,
        1: [targetTile],
        2: [],
        3: [],
      },
      lastDiscard: { from: 1 as const, tile: targetTile },
    };

    const ryanmenStep = waitShapesLesson.steps.find((s) => s.id === 'ryanmen')!;
    const next = ryanmenStep.setupBeforeStep!(stateWithBotDiscard);

    // Seat 0 received the needed 7-pin copy 0 and kept 13 tiles.
    expect(next.hands[0]).toHaveLength(13);
    expect(next.hands[0].some((t) => tileId(t) === targetId)).toBe(true);

    // Seat 1's discard count is preserved (swapped with a surplus tile) and lastDiscard stays in sync.
    expect(next.discards[1]).toHaveLength(1);
    expect(tileId(next.discards[1][0]!)).not.toBe(targetId);
    expect(next.lastDiscard).toEqual({ from: 1, tile: next.discards[1][0] });

    // Every physical tile on the board remains unique and totals 136.
    const allIds = [
      ...next.hands[0],
      ...next.hands[1],
      ...next.hands[2],
      ...next.hands[3],
      ...next.discards[0],
      ...next.discards[1],
      ...next.discards[2],
      ...next.discards[3],
      ...next.wall,
      ...next.deadWall,
    ].map(tileId);
    expect(allIds).toHaveLength(136);
    expect(new Set(allIds).size).toBe(136);

    // Also confirm direct call to installSeat0Hand handles the same donor swap cleanly.
    const direct = installSeat0Hand(stateWithBotDiscard, next.hands[0]);
    expect(direct.discards[1]).toHaveLength(1);
    expect(direct.hands[0].some((t) => tileId(t) === targetId)).toBe(true);
  });
});
