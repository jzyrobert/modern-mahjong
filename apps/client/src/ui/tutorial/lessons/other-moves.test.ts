import {
  type Action,
  type Claim,
  canScoredHu,
  chiOptions,
  type GameState,
  IllegalActionError,
  legalClaimsFor,
  reduce,
  sameFace,
  tileId,
} from '@mahjong/game-logic';
import { act, createElement, type ReactElement } from 'react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TransportProvider, useTransport } from '../../../net/transport-context';
import { useGame } from '../../../state/game';
import { activeStepOf, LESSON_ORDER, LESSONS, useTutorial } from '../../../state/tutorial';
import type { TutorialTargetId } from '../types';
import { useTutorialController } from '../useTutorialController';

/**
 * Plays every lesson through the real table with every move the player could
 * make, and fails where the card would go on asking for something they can no
 * longer do.
 */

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

type TableMove = Extract<
  Action,
  {
    t:
      | 'draw'
      | 'discard'
      | 'declareClaim'
      | 'declareWin'
      | 'declareGangConcealed'
      | 'declareGangPromoted';
  }
>;
type Move = TableMove | 'Got it';

/** Where on the table a move is made. The scrim takes the taps everywhere else. */
const PLACE: Record<TableMove['t'], TutorialTargetId> = {
  draw: 'wall-draw',
  discard: 'own-hand',
  declareClaim: 'claim-bar',
  declareWin: 'tsumo-button',
  declareGangConcealed: 'tsumo-button',
  declareGangPromoted: 'promote-gang',
};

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

const table = () => useGame.getState().state!;

const waitsForPlayer = ({ phase, turn, lastDiscard, pendingClaims }: GameState) =>
  phase === 'awaitingClaims'
    ? lastDiscard!.from !== 0 && !pendingClaims!.submitted[0]
    : phase === 'resolved' || turn === 0;

/** Lets the bots play until it is up to the player. */
const settle = async () => {
  for (let i = 0; i < 10 && !waitsForPlayer(table()); i++) await step(() => {}, 3_000);
  expect(waitsForPlayer(table())).toBe(true);
};

const start = async (lessonId: string) => {
  await step(() => net.joinSoloTutorial(lessonId));
  await settle();
};

const make = async (move: Move) => {
  await step(() => (move === 'Got it' ? useTutorial.getState().advance() : net.send(move)));
  await settle();
};

/** Everything the rules and the lesson let the player do. */
function moves(): TableMove[] {
  const state = table();
  const seat = 0;
  if (state.phase === 'awaitingClaims' && state.lastDiscard) {
    const { tile } = state.lastDiscard;
    const claims = legalClaimsFor(state, seat).flatMap((kind): Claim[] =>
      kind === 'chi'
        ? chiOptions(state.hands[seat], tile).map((pair) => ({ kind, with: pair }))
        : [{ kind }],
    );
    if (canScoredHu(state, seat, tile, !!state.pendingPromotedGang)) claims.push({ kind: 'hu' });
    return claims.map((claim) => ({ t: 'declareClaim', seat, claim }));
  }
  const faces = state.hands[0].filter(
    (tile, i, hand) => hand.findIndex((other) => sameFace(other, tile)) === i,
  );
  const candidates: TableMove[] = [
    { t: 'draw', seat },
    { t: 'declareWin', seat, selfDraw: true },
    ...faces.flatMap((tile): TableMove[] => [
      { t: 'declareGangConcealed', seat, tile },
      { t: 'declareGangPromoted', seat, tile },
      { t: 'discard', seat, tile },
    ]),
  ];
  return candidates.filter((move) => {
    if (move.t === 'discard' && !useTutorial.getState().allowDiscard(move.tile)) return false;
    try {
      reduce(state, move);
      return true;
    } catch (e) {
      if (!(e instanceof IllegalActionError)) throw e;
      return false;
    }
  });
}

const name = (move: Move) => {
  if (move === 'Got it') return move;
  if (move.t === 'declareClaim') return move.claim.kind;
  return 'tile' in move ? `${move.t} ${tileId({ ...move.tile, copy: 0 })}` : move.t;
};

/** The ways to play `lessonId` that leave its card asking for something out of reach. */
async function deadEnds(lessonId: string): Promise<string[]> {
  const { steps } = LESSONS[lessonId]!;
  const lastWait = steps.findLastIndex(({ completedWhen }) => completedWhen);
  const found: string[] = [];
  const visited = new Map<string, number>();

  /** Explores what can follow `path`, and returns the step it leads to. */
  async function follow(path: Move[]): Promise<number> {
    if (path.length > 25) throw new Error(`no end to ${path.map(name).join(', ')}`);
    await start(lessonId);
    for (const move of path) await make(move);

    const { active } = useTutorial.getState();
    const index = active?.stepIndex ?? steps.length;
    if (index > lastWait || active?.missed) return index;
    const { hands, melds, wall, phase, hasDrawn } = table();
    const key = JSON.stringify([index, hands[0], melds[0], wall.length, phase, hasDrawn]);
    if (visited.has(key)) return visited.get(key)!;
    visited.set(key, index);

    const { id, completedWhen, targetId, claim } = activeStepOf({ active })!;
    if (!completedWhen) {
      // One early move behind a card that is only read, by keyboard.
      const early = path.every((move) => move === 'Got it') ? moves() : [];
      for (const move of ['Got it' as const, ...early]) await follow([...path, move]);
      return index;
    }
    let canGoOn = false;
    for (const move of moves()) {
      const goesOn = (await follow([...path, move])) > index;
      if (goesOn && PLACE[move.t] === targetId) canGoOn = true;
      if (claim && goesOn !== (name(move) === claim))
        found.push(`${id} is not about ${name(move)}`);
    }
    if (!canGoOn) found.push(`${id}, after ${path.map(name).join(', ')}`);
    return index;
  }

  await follow([]);
  return found;
}

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.__MAHJONG_TEST_RENDERER__ = 'classic';
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  const { createRoot } = (await import('react-dom/client' as string)) as {
    createRoot: (el: Element) => typeof root;
  };
  root = createRoot(document.createElement('div'));
  await act(async () => root.render(createElement(TransportProvider, null, createElement(Table))));
});

afterAll(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

describe('whatever the player does instead', () => {
  it.each(LESSON_ORDER)(
    '%s: the card can be followed, or offers a restart',
    async (lessonId) => {
      expect(await deadEnds(lessonId)).toEqual([]);
    },
    60_000,
  );
});
