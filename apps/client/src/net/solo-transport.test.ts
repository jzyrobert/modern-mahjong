import {
  type GameState,
  type Tile,
  emptyState,
  soloRulesFrom,
  startHand,
} from '@mahjong/game-logic';
import type { ServerMessage } from '@mahjong/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSoloTransport } from './solo-transport';

const suit = (s: 'man' | 'pin' | 'sou', rank: number, copy: number): Tile =>
  ({ kind: 'suit', suit: s, rank, copy }) as Tile;

function makeBotClaimWindowState(): GameState {
  const base = startHand(emptyState(soloRulesFrom()), 42, 0).state;
  const target: Tile = suit('man', 5, 0);
  // Give seat 0 the target tile to discard and seat 1 a pair of 5m so seat 1
  // enters the claim window unsubmitted (has a legal peng).
  const seat0Hand = [target, ...base.hands[0].slice(1)];
  const seat1Hand = [
    suit('man', 5, 1),
    suit('man', 5, 2),
    ...base.hands[1]
      .filter((t) => !(t.kind === 'suit' && t.suit === 'man' && t.rank === 5))
      .slice(0, 11),
  ];
  return {
    ...base,
    phase: 'turn',
    turn: 0,
    hasDrawn: true,
    hands: {
      ...base.hands,
      0: seat0Hand,
      1: seat1Hand,
    },
  };
}

describe('solo-transport guards', () => {
  let transport: ReturnType<typeof createSoloTransport> | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
    globalThis.__MAHJONG_TEST_BOT_PACE_MS__ = 100;
    globalThis.__MAHJONG_TEST_BOT_CLAIM_DELAY_MS__ = 25;
    globalThis.__MAHJONG_TEST_BOT_SCRIPTS__ = undefined;
    globalThis.__MAHJONG_TUTORIAL_FORCE_PASS__ = undefined;
  });

  afterEach(() => {
    transport?.close();
    transport = null;
    globalThis.__MAHJONG_TEST_BOT_PACE_MS__ = undefined;
    globalThis.__MAHJONG_TEST_BOT_CLAIM_DELAY_MS__ = undefined;
    globalThis.__MAHJONG_TEST_BOT_SCRIPTS__ = undefined;
    globalThis.__MAHJONG_TUTORIAL_FORCE_PASS__ = undefined;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('submits a fallback pass when a bot claim throws so the claim loop cannot retry infinitely', () => {
    // Script seat 1 with an illegal `hu` claim (hand is not a winning shape)
    // followed by another illegal `hu` so a retrying loop without fallback pass
    // would keep throwing forever.
    globalThis.__MAHJONG_TEST_BOT_SCRIPTS__ = {
      1: {
        claims: [{ kind: 'hu' }, { kind: 'hu' }, { kind: 'hu' }],
      },
      2: { claims: [{ kind: 'pass' }] },
      3: { claims: [{ kind: 'pass' }] },
    };

    const seedState = makeBotClaimWindowState();
    const solo = createSoloTransport({
      playerId: 'p0',
      displayName: 'Alice',
      botSkills: ['passive', 'passive', 'passive'],
      seedState,
    });
    transport = solo;
    const messages: ServerMessage[] = [];
    solo.onMessage((m) => messages.push(m));
    vi.advanceTimersByTime(0);

    // Seat 0 discards 5m, opening awaitingClaims where seat 1 has a legal peng.
    const discardedTile = seedState.hands[0][0]!;
    solo.send({ t: 'action', action: { t: 'discard', seat: 0, tile: discardedTile } });
    expect(solo.state().phase).toBe('awaitingClaims');
    expect(solo.state().pendingClaims?.submitted[1]).toBeUndefined();

    // Advance past the 25 ms bot claim delay (before the 100 ms next bot discard).
    vi.advanceTimersByTime(30);

    // Seat 1's illegal `hu` threw in the timer catch block and immediately
    // fell back to `{ kind: 'pass' }`, resolving the claim window cleanly
    // without consuming the remaining scripted claims in a retry loop.
    expect(solo.state().phase).toBe('turn');
    expect(solo.state().turn).toBe(1);
    expect(globalThis.__MAHJONG_TEST_BOT_SCRIPTS__?.[1]?.claims).toHaveLength(2);
  });

  it('rejects resetMatch mid-hand in turn and awaitingClaims phases without clobbering state', () => {
    const seedState = makeBotClaimWindowState();
    const initialStats = {
      totalHands: 2,
      wins: { 0: 1, 1: 1, 2: 0, 3: 0 },
      selfDrawWins: { 0: 1, 1: 0, 2: 0, 3: 0 },
      discardWins: { 0: 0, 1: 1, 2: 0, 3: 0 },
      draws: 0,
      highestFaan: { 0: 3, 1: 4, 2: 0, 3: 0 },
    };
    const solo = createSoloTransport({
      playerId: 'p0',
      displayName: 'Alice',
      botSkills: ['passive', 'passive', 'passive'],
      seedState,
      matchStats: initialStats,
    });
    transport = solo;
    const messages: ServerMessage[] = [];
    solo.onMessage((m) => messages.push(m));
    vi.advanceTimersByTime(0);

    // Mid-hand in `phase: 'turn'`
    const beforeTurn = messages.length;
    solo.send({ t: 'action', action: { t: 'startHand', seed: 99, resetMatch: true } });
    expect(messages.slice(beforeTurn)).toEqual([
      { t: 'error', code: 'PHASE', detail: 'resetMatch is only allowed between hands' },
    ]);
    expect(solo.state().phase).toBe('turn');
    expect(solo.state().seed).toBe(seedState.seed);
    expect(solo.matchStats()).toEqual(initialStats);

    // Mid-hand in `phase: 'awaitingClaims'`
    globalThis.__MAHJONG_TEST_BOT_SCRIPTS__ = {
      1: { claims: [{ kind: 'peng' }] },
      2: { claims: [{ kind: 'pass' }] },
      3: { claims: [{ kind: 'pass' }] },
    };
    solo.send({ t: 'action', action: { t: 'discard', seat: 0, tile: seedState.hands[0][0]! } });
    expect(solo.state().phase).toBe('awaitingClaims');

    const beforeClaim = messages.length;
    solo.send({ t: 'action', action: { t: 'startHand', seed: 100, resetMatch: true } });
    expect(messages.slice(beforeClaim)).toEqual([
      { t: 'error', code: 'PHASE', detail: 'resetMatch is only allowed between hands' },
    ]);
    expect(solo.state().phase).toBe('awaitingClaims');
    expect(solo.state().seed).toBe(seedState.seed);
    expect(solo.matchStats()).toEqual(initialStats);
  });

  it('allows resetMatch in waiting and resolved phases', () => {
    const waitingSolo = createSoloTransport({
      playerId: 'p0',
      displayName: 'Alice',
    });
    transport = waitingSolo;
    const inbox: ServerMessage[] = [];
    waitingSolo.onMessage((m) => inbox.push(m));
    vi.advanceTimersByTime(0);

    expect(waitingSolo.state().phase).toBe('waiting');
    waitingSolo.send({
      t: 'action',
      action: { t: 'startHand', seed: 12, dealer: 0, resetMatch: true },
    });
    expect(waitingSolo.state().phase).toBe('turn');
    expect(waitingSolo.state().seed).toBe(12);
    waitingSolo.close();

    const resolvedState: GameState = {
      ...emptyState(soloRulesFrom()),
      phase: 'resolved',
      seed: 12,
      scoreboard: { 0: 10, 1: -10, 2: 0, 3: 0 },
      lastResult: { kind: 'draw', reason: 'wall-empty' },
    };
    const resolvedSolo = createSoloTransport({
      playerId: 'p0',
      displayName: 'Alice',
      seedState: resolvedState,
    });
    transport = resolvedSolo;
    vi.advanceTimersByTime(0);

    resolvedSolo.send({
      t: 'action',
      action: { t: 'startHand', seed: 13, dealer: 0, resetMatch: true },
    });
    expect(resolvedSolo.state().phase).toBe('turn');
    expect(resolvedSolo.state().seed).toBe(13);
    expect(resolvedSolo.state().scoreboard).toEqual({ 0: 0, 1: 0, 2: 0, 3: 0 });
  });
});
