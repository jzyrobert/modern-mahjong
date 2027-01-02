import { act, createElement, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TransportProvider, useTransport } from '../../../net/transport-context';
import { useGame } from '../../../state/game';
import { activeStepOf, useTutorial } from '../../../state/tutorial';
import { useTutorialController } from '../useTutorialController';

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

describe('promoted-gang lesson production bot pacing', () => {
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

  it('holds on watch-bots after post-peng discard until all 3s-paced bots finish before prompting draw', async () => {
    await step(() => net.joinSoloTutorial('promoted-gang'));
    expect(activeStepOf(useTutorial.getState())?.id).toBe('intro');

    // intro -> discard
    await step(() => useTutorial.getState().advance());
    expect(activeStepOf(useTutorial.getState())?.id).toBe('discard');

    // Discard the tail honour F so the 7-pin pair stays intact.
    const fa = useGame
      .getState()
      .state!.hands[0].find((t) => t.kind === 'honor' && t.honor === 'F')!;
    expect(fa).toBeDefined();
    await step(() => net.send({ t: 'discard', seat: 0, tile: fa }));
    expect(activeStepOf(useTutorial.getState())?.id).toBe('watch');

    // Bot 1 plays (3 s) and discards the scripted 7-pin -> claim step.
    await step(() => {}, 3_000);
    expect(activeStepOf(useTutorial.getState())?.id).toBe('claim');

    // Claim peng -> discard-again.
    await step(() => net.send({ t: 'declareClaim', seat: 0, claim: { kind: 'peng' } }));
    expect(activeStepOf(useTutorial.getState())?.id).toBe('discard-again');

    // Discard the post-peng singleton N.
    const north = useGame
      .getState()
      .state!.hands[0].find((t) => t.kind === 'honor' && t.honor === 'N')!;
    expect(north).toBeDefined();
    await step(() => net.send({ t: 'discard', seat: 0, tile: north }));

    // Must NOT jump straight to `draw` ("The bots have played their turns") while
    // bots 1, 2, 3 still need ~9 s to play under production pacing.
    expect(activeStepOf(useTutorial.getState())?.id).toBe('watch-bots');

    await step(() => {}, 3_000);
    expect(activeStepOf(useTutorial.getState())?.id).toBe('watch-bots');

    await step(() => {}, 3_000);
    expect(activeStepOf(useTutorial.getState())?.id).toBe('watch-bots');

    // After bot 3 finishes, play returns to seat 0 pre-draw and `draw` opens.
    await step(() => {}, 3_000);
    const drawState = useGame.getState().state!;
    expect(drawState.phase).toBe('turn');
    expect(drawState.turn).toBe(0);
    expect(drawState.hasDrawn).toBe(false);
    expect(activeStepOf(useTutorial.getState())?.id).toBe('draw');

    // Draw the 4th 7-pin -> promote -> complete.
    await step(() => net.send({ t: 'draw', seat: 0 }));
    expect(activeStepOf(useTutorial.getState())?.id).toBe('promote');

    const sevenPin = useGame
      .getState()
      .state!.hands[0].find((t) => t.kind === 'suit' && t.suit === 'pin' && t.rank === 7)!;
    expect(sevenPin).toBeDefined();
    await step(() => net.send({ t: 'declareGangPromoted', seat: 0, tile: sevenPin }));
    expect(activeStepOf(useTutorial.getState())?.id).toBe('complete');
  });
});
