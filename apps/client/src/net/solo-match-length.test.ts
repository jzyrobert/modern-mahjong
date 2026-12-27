import {
  type GameState,
  type MatchLength,
  type Tile,
  emptyState,
  soloRulesFrom,
} from '@mahjong/game-logic';
import type { MatchSummary, ServerMessage, WireAction } from '@mahjong/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildRematchAction } from './rematch';
import { createSoloTransport } from './solo-transport';

const suit = (s: 'man' | 'pin' | 'sou', rank: number, copy: number): Tile =>
  ({ kind: 'suit', suit: s, rank, copy }) as Tile;

/** Four triplets and a pair of red dragons. */
const WINNING_HAND: Tile[] = [
  suit('man', 1, 0),
  suit('man', 1, 1),
  suit('man', 1, 2),
  suit('man', 2, 0),
  suit('man', 2, 1),
  suit('man', 2, 2),
  suit('pin', 3, 0),
  suit('pin', 3, 1),
  suit('pin', 3, 2),
  suit('sou', 4, 0),
  suit('sou', 4, 1),
  suit('sou', 4, 2),
  { kind: 'honor', honor: 'Z', copy: 0 },
  { kind: 'honor', honor: 'Z', copy: 1 },
];

/** Seat 0 is one tap from self-drawing the last hand of the East round. */
function lastEastHand(matchLength: MatchLength): GameState {
  return {
    ...emptyState({ ...soloRulesFrom(), faanMin: 0, matchLength }),
    seed: 7,
    phase: 'turn',
    dealer: 3,
    roundStartDealer: 0,
    prevailingWind: 'E',
    turn: 0,
    hasDrawn: true,
    drewThisTurn: true,
    hands: { 0: WINNING_HAND, 1: [], 2: [], 3: [] },
    wall: [suit('sou', 9, 0)],
    scoreboard: { 0: 2, 1: 5, 2: 0, 3: 0 },
  };
}

const WIN: WireAction = { t: 'declareWin', seat: 0, selfDraw: true };

type SoloOptions = Parameters<typeof createSoloTransport>[0];

describe('solo match length', () => {
  let transport: ReturnType<typeof createSoloTransport> | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    transport?.close();
    transport = null;
    vi.useRealTimers();
  });

  /** Start a solo match from `seedState` and collect everything it sends. */
  function play(seedState: GameState, extra: Partial<SoloOptions> = {}) {
    const solo = createSoloTransport({
      playerId: 'p0',
      displayName: 'Alice',
      seedState,
      ...extra,
    });
    transport = solo;
    const inbox: ServerMessage[] = [];
    solo.onMessage((m) => inbox.push(m));
    vi.advanceTimersByTime(0);
    return {
      inbox,
      act(action: WireAction): ServerMessage[] {
        const from = inbox.length;
        solo.send({ t: 'action', action });
        return inbox.slice(from);
      },
      solo,
    };
  }

  const summaryIn = (messages: ServerMessage[]): MatchSummary | undefined => {
    for (const m of messages) if (m.t === 'state' && m.matchSummary) return m.matchSummary;
    return undefined;
  };

  it('ends an East match with the standings and refuses another hand', () => {
    const { act } = play(lastEastHand('east'));

    const summary = summaryIn(act(WIN));
    expect(summary).toMatchObject({ matchLength: 'east', totalHands: 1, windsCompleted: 1 });
    expect(summary?.standings).toHaveLength(4);
    expect(summary?.standings.find((row) => row.seat === 0)).toMatchObject({
      displayName: 'Alice',
      isBot: false,
      wins: 1,
      selfDrawWins: 1,
    });
    expect(summary?.standings.find((row) => row.seat === 1)).toMatchObject({
      isBot: true,
      score: 5,
      wins: 0,
    });

    const refused = act({ t: 'startHand', seed: 8, dealer: 0 });
    expect(refused).toEqual([expect.objectContaining({ t: 'error', code: 'MATCH_COMPLETE' })]);
  });

  it('plays on after the East round of an endless match', () => {
    const { act } = play(lastEastHand('endless'));

    expect(summaryIn(act(WIN))).toBeUndefined();
    const next = act({ t: 'startHand', seed: 8, dealer: 0 }).find((m) => m.t === 'delta');
    expect(next?.t === 'delta' && next.state).toMatchObject({ phase: 'turn', prevailingWind: 'S' });
  });

  it('sends the standings when a rule change between hands ends the match', () => {
    const { act } = play(lastEastHand('endless'));
    act(WIN);

    const summary = summaryIn(act({ t: 'setRules', rules: { matchLength: 'east' } }));
    expect(summary).toMatchObject({ matchLength: 'east', totalHands: 1 });
  });

  it('starts a rematch from zero, dealt by the player who rolls highest', () => {
    const { act } = play(lastEastHand('east'));
    act(WIN);

    const rematch = act(buildRematchAction(8));
    const dealt = rematch.find((m) => m.t === 'delta');
    expect(dealt?.t === 'delta' && dealt.state).toMatchObject({
      phase: 'turn',
      dealer: 2,
      openingRolls: { dice: { 0: [1, 4], 1: [3, 1], 2: [6, 5], 3: [4, 1] } },
      prevailingWind: 'E',
      scoreboard: { 0: 0, 1: 0, 2: 0, 3: 0 },
    });
    expect(transport?.matchStats()).toMatchObject({ totalHands: 0, wins: { 0: 0 } });
  });

  it('shows a finished match its standings again after a reload', () => {
    const first = play(lastEastHand('east'));
    const summary = summaryIn(first.act(WIN));
    const resolved = first.inbox.findLast((m) => m.t === 'state');
    if (resolved?.t !== 'state') throw new Error('expected a state message');
    const stats = first.solo.matchStats();
    first.solo.close();

    const { inbox } = play(resolved.state, { matchStats: stats });
    const hands = ({ standings, ...rest }: MatchSummary) => ({
      ...rest,
      // Bots get new names on every load.
      standings: standings.map(({ displayName: _name, ...row }) => row),
    });
    expect(hands(summaryIn(inbox)!)).toEqual(hands(summary!));
  });
});
