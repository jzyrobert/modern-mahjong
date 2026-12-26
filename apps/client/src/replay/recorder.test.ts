import type { Event as EngineEvent, GameState, HandResult, Seat, Tile } from '@mahjong/game-logic';
import { emptyState } from '@mahjong/game-logic';
import type { ServerMessage } from '@mahjong/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computeVisibleSeqs } from './playback';
import { useRecorder } from './recorder';
import { listHeaders, loadRecord } from './storage';
import { winnerOf } from './winner';

const SAMPLE_TILE: Tile = { kind: 'suit', suit: 'man', rank: 1, copy: 0 };

function makeState(over: Partial<GameState> = {}): GameState {
  return { ...emptyState(), phase: 'turn', ...over };
}

function init() {
  return {
    state: emptyState(),
    you: 0 as Seat | 'spectator',
    matchCode: 'AAAA',
    joinKind: 'solo' as const,
    rules: emptyState().rules,
  };
}

beforeEach(() => {
  localStorage.clear();
  // Partial set — don't pass `replace: true`, that would strip the
  // action methods off the store.
  useRecorder.setState({ draft: null, savedThisMatch: false });
});

afterEach(() => {
  localStorage.clear();
});

describe('replay recorder', () => {
  it('startMatch creates a frame-0 draft with the initial state', () => {
    useRecorder.getState().startMatch(init());
    const draft = useRecorder.getState().draft;
    expect(draft).not.toBeNull();
    expect(draft!.frames).toHaveLength(1);
    expect(draft!.frames[0]!.seq).toBe(0);
    expect(draft!.frames[0]!.events).toEqual([]);
  });

  it('onDelta appends frames with monotonic seq + post-event state', () => {
    useRecorder.getState().startMatch(init());
    const events: EngineEvent[] = [{ t: 'drew', seat: 0, tile: SAMPLE_TILE }];
    useRecorder.getState().onDelta(events, makeState({ turn: 1 }));
    useRecorder.getState().onDelta([], makeState({ turn: 2 }));
    const draft = useRecorder.getState().draft;
    expect(draft!.frames.map((f) => f.seq)).toEqual([0, 1, 2]);
    expect(draft!.frames[1]!.events).toEqual(events);
    expect(draft!.frames[2]!.state.turn).toBe(2);
  });

  it('onDelta is a no-op when there is no active draft', () => {
    useRecorder.getState().onDelta([], makeState());
    expect(useRecorder.getState().draft).toBeNull();
  });

  describe('a state received again', () => {
    const discard = { tile: SAMPLE_TILE, from: 0 as Seat };
    const discarded = makeState({ phase: 'turn', seed: 7, turn: 1, discardOrder: [discard] });

    beforeEach(() => {
      const { startMatch, onDelta } = useRecorder.getState();
      startMatch(init());
      onDelta([{ t: 'handStarted', seed: 7 }], makeState({ phase: 'turn', seed: 7 }));
      onDelta([{ t: 'discarded', seat: 0, tile: SAMPLE_TILE }], discarded);
    });

    it('adds nothing when it is the position recorded last', () => {
      useRecorder.getState().onState({ ...discarded, turnDeadlineMs: 5 });
      const { frames } = useRecorder.getState().draft!;
      expect(frames).toHaveLength(3);
      expect(frames[2]!.state).toBe(discarded);
    });

    it('is a frame of its own when play went on without this client', () => {
      const later = { ...discarded, turn: 2 as Seat, discardOrder: [discard, discard, discard] };
      useRecorder.getState().onState(later);
      const { frames } = useRecorder.getState().draft!;
      expect(frames[2]!.state).toBe(discarded);
      expect(frames[3]).toMatchObject({ seq: 3, state: later, events: [] });
      expect(computeVisibleSeqs(frames)).toEqual([0, 1, 2, 3]);
    });

    it('counts and bookmarks a hand that was won in the meantime', () => {
      const lastResult: HandResult = {
        kind: 'win',
        winner: 2,
        from: 0,
        tile: SAMPLE_TILE,
        selfDraw: false,
        faan: 3,
        breakdown: [],
      };
      useRecorder.getState().onState(makeState({ phase: 'resolved', seed: 8, lastResult }));
      expect(useRecorder.getState().saveExplicit(50)).toBe(true);
      const { header, bookmarks } = loadRecord(listHeaders()[0]!.id)!;
      expect(header.handsPlayed).toBe(2);
      expect(bookmarks.map((b) => [b.seq, b.kind])).toEqual([
        [1, 'hand-start'],
        [3, 'hand-start'],
        [3, 'win'],
      ]);
    });
  });

  it('onLobby refreshes per-seat player meta on the header', () => {
    useRecorder.getState().startMatch(init());
    const lobby: ServerMessage & { t: 'lobby' } = {
      t: 'lobby',
      players: [
        {
          seat: 0,
          playerId: 'p0',
          displayName: 'Alice',
          isBot: false,
          connected: true,
        },
        {
          seat: 2,
          playerId: 'p2',
          displayName: 'Carol-bot',
          isBot: true,
          connected: true,
        },
      ],
      host: 'p0',
      rules: emptyState().rules,
    };
    useRecorder.getState().onLobby(lobby);
    const players = useRecorder.getState().draft!.header.players;
    expect(players[0]?.displayName).toBe('Alice');
    expect(players[1]).toBeNull();
    expect(players[2]?.isBot).toBe(true);
  });

  it('saveExplicit persists the current draft and flips savedThisMatch', () => {
    useRecorder.getState().startMatch(init());
    useRecorder.getState().onDelta([], makeState({ turn: 1 }));
    const ok = useRecorder.getState().saveExplicit(50);
    expect(ok).toBe(true);
    expect(useRecorder.getState().savedThisMatch).toBe(true);
    const headers = listHeaders();
    expect(headers).toHaveLength(1);
    const saved = loadRecord(headers[0]!.id);
    expect(saved?.frames).toHaveLength(2);
  });

  it('saveExplicit returns false with no active draft', () => {
    const ok = useRecorder.getState().saveExplicit(50);
    expect(ok).toBe(false);
    expect(listHeaders()).toEqual([]);
  });

  it('discardThisMatch flips savedThisMatch off but leaves the disk record alone', () => {
    useRecorder.getState().startMatch(init());
    useRecorder.getState().saveExplicit(50);
    expect(listHeaders()).toHaveLength(1);
    useRecorder.getState().discardThisMatch();
    expect(useRecorder.getState().savedThisMatch).toBe(false);
    expect(listHeaders()).toHaveLength(1);
  });

  it('finalizeMatch writes when autoRecord=true even without an explicit save', () => {
    useRecorder.getState().startMatch(init());
    useRecorder.getState().onDelta([], makeState({ turn: 1 }));
    useRecorder.getState().finalizeMatch(true, 50);
    expect(useRecorder.getState().draft).toBeNull();
    expect(listHeaders()).toHaveLength(1);
  });

  it('finalizeMatch writes when savedThisMatch=true even with autoRecord=false', () => {
    useRecorder.getState().startMatch(init());
    useRecorder.getState().saveExplicit(50);
    useRecorder.getState().onDelta([], makeState({ turn: 2 }));
    useRecorder.getState().finalizeMatch(false, 50);
    expect(useRecorder.getState().draft).toBeNull();
    // The header should reflect the post-save frame count (2 frames).
    const headers = listHeaders();
    const saved = loadRecord(headers[0]!.id);
    expect(saved?.frames).toHaveLength(2);
  });

  it('finalizeMatch discards an unsaved + non-autoRecord draft', () => {
    useRecorder.getState().startMatch(init());
    useRecorder.getState().onDelta([], makeState());
    useRecorder.getState().finalizeMatch(false, 50);
    expect(useRecorder.getState().draft).toBeNull();
    expect(listHeaders()).toEqual([]);
  });

  it('finalize derives handsPlayed from handStarted events across frames', () => {
    useRecorder.getState().startMatch(init());
    useRecorder.getState().onDelta([{ t: 'handStarted', seed: 1 }], makeState());
    useRecorder.getState().onDelta([], makeState());
    useRecorder.getState().onDelta([{ t: 'handStarted', seed: 2 }], makeState());
    useRecorder.getState().finalizeMatch(true, 50);
    const headers = listHeaders();
    expect(headers[0]!.handsPlayed).toBe(2);
  });

  describe('a match worth keeping', () => {
    beforeEach(() => vi.useFakeTimers({ now: 1_000_000 }));
    afterEach(() => vi.useRealTimers());

    const drawn = { t: 'drawn-game', reason: 'wall-empty' } as const;
    const resolved = (over: Partial<GameState> = {}) =>
      makeState({ phase: 'resolved', lastResult: { kind: 'draw', reason: 'wall-empty' }, ...over });
    const saveHand = (autoRecord = true) => {
      useRecorder.getState().saveHand(autoRecord, 50);
      vi.advanceTimersByTime(0);
    };
    /** Record a hand, after which seat 0 stands at `score`, the way the wire router does. */
    const playHand = (seed: number, score: number) => {
      const { onDelta } = useRecorder.getState();
      const scoreboard = { 0: score, 1: -score, 2: 0, 3: 0 };
      onDelta([{ t: 'handStarted', seed }], makeState({ seed }));
      saveHand();
      onDelta([drawn], resolved({ seed, scoreboard }));
      saveHand();
    };
    /** What a closed tab, a reload or a killed app leaves behind. */
    const losePage = () => useRecorder.setState({ draft: null, savedThisMatch: false });
    const saved = () => listHeaders().map((h) => [h.handsPlayed, h.finalScoreboard[0]]);

    it('is in the library from the end of its first hand on', () => {
      const { startMatch, onDelta } = useRecorder.getState();
      startMatch(init());
      onDelta([{ t: 'handStarted', seed: 1 }], makeState({ seed: 1 }));
      saveHand();
      expect(listHeaders()).toEqual([]);
      onDelta([drawn], resolved({ seed: 1 }));
      saveHand(false);
      expect(listHeaders()).toEqual([]);
      saveHand();
      expect(saved()).toEqual([[1, 0]]);
      playHand(2, 8);
      expect(saved()).toEqual([[2, 8]]);
    });

    it('does not hold up the result of the hand while it is written', () => {
      const { startMatch, onDelta } = useRecorder.getState();
      startMatch(init());
      onDelta([drawn], resolved({ seed: 1 }));
      const setItem = vi.spyOn(Storage.prototype, 'setItem');
      useRecorder.getState().saveHand(true, 50);
      expect(setItem).not.toHaveBeenCalled();
      setItem.mockRestore();
      vi.advanceTimersByTime(0);
      expect(listHeaders()).toHaveLength(1);
    });

    it('is written once per hand, and not again when the player leaves right after one', () => {
      useRecorder.getState().startMatch(init());
      playHand(1, 8);
      const setItem = vi.spyOn(Storage.prototype, 'setItem');
      saveHand();
      useRecorder.getState().finalizeMatch(true, 50);
      expect(setItem).not.toHaveBeenCalled();
      setItem.mockRestore();
      expect(saved()).toEqual([[1, 8]]);
    });

    it('stays one replay when the page is lost and the match goes on', () => {
      const { startMatch, onDelta, finalizeMatch } = useRecorder.getState();
      startMatch(init());
      vi.advanceTimersByTime(60_000);
      playHand(1, 8);
      onDelta([{ t: 'handStarted', seed: 2 }], makeState({ seed: 2 }));
      losePage();
      vi.advanceTimersByTime(86_400_000);

      const inSecondHand = makeState({ seed: 2, turn: 3, scoreboard: { 0: 8, 1: -8, 2: 0, 3: 0 } });
      startMatch({ ...init(), state: inSecondHand });
      expect(useRecorder.getState().savedThisMatch).toBe(true);
      vi.advanceTimersByTime(30_000);
      onDelta([drawn], resolved({ seed: 2, scoreboard: { 0: 8, 1: -8, 2: 0, 3: 0 } }));
      playHand(3, 20);
      finalizeMatch(true, 50);

      expect(saved()).toEqual([[3, 20]]);
      // The day in between was not spent playing.
      expect(listHeaders()[0]!.durationMs).toBe(90_000);
      const { frames } = loadRecord(listHeaders()[0]!.id)!;
      expect(frames.map((f) => f.seq)).toEqual(frames.map((_, i) => i));
    });

    it.each([
      ['another room', { matchCode: 'BBBB' }],
      ['another seat', { you: 2 as Seat }],
      ['a new match', { state: emptyState() }],
    ])('is not continued by %s', (_, other) => {
      useRecorder.getState().startMatch(init());
      playHand(1, 8);
      losePage();
      useRecorder.getState().startMatch({ ...init(), state: makeState({ seed: 2 }), ...other });
      expect(useRecorder.getState().draft?.frames).toHaveLength(1);
      playHand(2, 0);
      expect(saved()).toEqual([
        [1, 0],
        [1, 8],
      ]);
    });

    it('is not continued after the player left it', () => {
      useRecorder.getState().startMatch(init());
      playHand(1, 8);
      useRecorder.getState().finalizeMatch(true, 50);
      useRecorder.getState().startMatch({ ...init(), state: makeState({ seed: 2 }) });
      expect(useRecorder.getState().draft?.frames).toHaveLength(1);
    });

    it('is not continued by a later match, even one that was never saved', () => {
      const { startMatch } = useRecorder.getState();
      startMatch(init());
      playHand(1, 8);
      losePage();
      startMatch(init());
      losePage();
      startMatch({ ...init(), state: makeState({ seed: 2 }) });
      expect(useRecorder.getState().draft?.frames).toHaveLength(1);
    });

    it('is not continued after the player decided against saving it', () => {
      const { startMatch, saveExplicit, discardThisMatch } = useRecorder.getState();
      startMatch({ ...init(), state: makeState({ seed: 1 }) });
      saveExplicit(50);
      discardThisMatch();
      losePage();
      startMatch({ ...init(), state: makeState({ seed: 2 }) });
      expect(useRecorder.getState().savedThisMatch).toBe(false);
      expect(useRecorder.getState().draft?.frames).toHaveLength(1);
    });

    it('is left out when it never got past the waiting room', () => {
      const { startMatch, onDelta, finalizeMatch } = useRecorder.getState();
      startMatch(init());
      onDelta([{ t: 'rulesChanged', rules: emptyState().rules }], emptyState());
      finalizeMatch(true, 50);
      expect(listHeaders()).toEqual([]);
    });

    it('cancels a pending saveHand timer on discardThisMatch without writing or resurrecting open key', () => {
      const { startMatch, onDelta, discardThisMatch } = useRecorder.getState();
      startMatch(init());
      onDelta([{ t: 'handStarted', seed: 1 }], makeState({ seed: 1 }));
      onDelta([drawn], resolved({ seed: 1, scoreboard: { 0: 8, 1: -8, 2: 0, 3: 0 } }));

      useRecorder.getState().saveHand(true, 50);
      discardThisMatch();
      vi.advanceTimersByTime(0);

      expect(listHeaders()).toEqual([]);
      expect(localStorage.getItem('mj.replay.v1.open')).toBeNull();
    });

    it('cancels a pending saveHand timer on finalizeMatch without resurrecting open key or writing abandoned drafts', () => {
      const { startMatch, onDelta, finalizeMatch } = useRecorder.getState();
      startMatch(init());
      onDelta([{ t: 'handStarted', seed: 1 }], makeState({ seed: 1 }));
      onDelta([drawn], resolved({ seed: 1, scoreboard: { 0: 8, 1: -8, 2: 0, 3: 0 } }));

      // Schedule saveHand, then finalize with autoRecord=false before the timer fires.
      useRecorder.getState().saveHand(true, 50);
      finalizeMatch(false, 50);
      vi.advanceTimersByTime(0);

      expect(listHeaders()).toEqual([]);
      expect(localStorage.getItem('mj.replay.v1.open')).toBeNull();

      // Also verify finalizeMatch(true) writes once and leaves mj.replay.v1.open cleared after timer flush.
      startMatch(init());
      onDelta([{ t: 'handStarted', seed: 2 }], makeState({ seed: 2 }));
      onDelta([drawn], resolved({ seed: 2, scoreboard: { 0: 12, 1: -12, 2: 0, 3: 0 } }));

      useRecorder.getState().saveHand(true, 50);
      finalizeMatch(true, 50);
      expect(localStorage.getItem('mj.replay.v1.open')).toBeNull();
      const setItem = vi.spyOn(Storage.prototype, 'setItem');
      vi.advanceTimersByTime(0);
      expect(setItem).not.toHaveBeenCalled();
      setItem.mockRestore();
      expect(localStorage.getItem('mj.replay.v1.open')).toBeNull();
      expect(saved()).toEqual([[1, 12]]);
    });

    it('cancels a pending saveHand timer when startMatch begins a new match or draft is replaced', () => {
      const { startMatch, onDelta } = useRecorder.getState();
      startMatch(init());
      onDelta([{ t: 'handStarted', seed: 1 }], makeState({ seed: 1 }));
      onDelta([drawn], resolved({ seed: 1, scoreboard: { 0: 8, 1: -8, 2: 0, 3: 0 } }));

      useRecorder.getState().saveHand(true, 50);
      startMatch({ ...init(), matchCode: 'BBBB' });
      vi.advanceTimersByTime(0);

      expect(listHeaders()).toEqual([]);
      expect(localStorage.getItem('mj.replay.v1.open')).toBeNull();
    });

    describe('followed by a rematch', () => {
      const rules = { ...emptyState().rules, matchLength: 'east' as const };
      /** The fourth and last dealer of an East match. */
      const lastDeal = { rules, dealer: 3, roundStartDealer: 0 } as const;
      const players = { 0: { displayName: 'Alice', isBot: false }, 1: null, 2: null, 3: null };
      const firstHand = makeState({ rules, seed: 9 });

      const finishMatch = () => {
        useRecorder.getState().startMatch({ ...init(), rules, players });
        const { onDelta } = useRecorder.getState();
        const lastResult: HandResult = {
          kind: 'win',
          winner: 0,
          from: 3,
          tile: SAMPLE_TILE,
          selfDraw: false,
          faan: 3,
          breakdown: [],
        };
        const scoreboard = { 0: 8, 1: 0, 2: 0, 3: -8 };
        onDelta([{ t: 'handStarted', seed: 4 }], makeState({ ...lastDeal, seed: 4 }));
        const { kind: _, winner, ...win } = lastResult;
        onDelta(
          [{ t: 'won', seat: winner, ...win }],
          resolved({ ...lastDeal, seed: 4, lastResult, scoreboard }),
        );
        saveHand();
      };

      it('keeps its own result, and the rematch gets a replay of its own', () => {
        finishMatch();
        const { splitAtRematch, onDelta, finalizeMatch } = useRecorder.getState();
        splitAtRematch(firstHand, true, 50);
        onDelta([{ t: 'handStarted', seed: 9 }], firstHand);
        finalizeMatch(true, 50);

        expect(saved()).toEqual([
          [1, 0],
          [1, 8],
        ]);
        expect(listHeaders().map((h) => winnerOf(h)?.seat)).toEqual([undefined, 0]);
        expect(listHeaders().map((h) => h.players[0]?.displayName)).toEqual(['Alice', 'Alice']);
        const [rematch] = listHeaders();
        expect(loadRecord(rematch!.id)!.frames.map((f) => f.state.phase)).toEqual([
          'waiting',
          'turn',
        ]);
      });

      it('is not continued by the rematch after a reload', () => {
        finishMatch();
        losePage();
        useRecorder.getState().startMatch({ ...init(), state: firstHand });
        expect(useRecorder.getState().draft?.frames).toHaveLength(1);
      });

      it('is still the same match while the result is on the table or the host makes it longer', () => {
        finishMatch();
        const { draft, splitAtRematch, onDelta } = useRecorder.getState();
        const atResult = draft!.frames.at(-1)!.state;
        splitAtRematch({ ...atResult }, true, 50);
        const longer = { ...atResult, rules: { ...rules, matchLength: 'full' as const } };
        splitAtRematch(longer, true, 50);
        onDelta([{ t: 'rulesChanged', rules: longer.rules }], longer);
        splitAtRematch(makeState({ rules: longer.rules, seed: 5 }), true, 50);
        expect(useRecorder.getState().draft!.header.id).toBe(draft!.header.id);
      });
    });
  });

  it('buffers 200+ deltas in O(N) without cloning the buffer and isolates saved snapshots', () => {
    useRecorder.getState().startMatch(init());
    const initialBuffer = useRecorder.getState().draft!.frames;

    let notifications = 0;
    const unsub = useRecorder.subscribe(() => {
      notifications++;
    });

    for (let i = 1; i <= 200; i++) {
      useRecorder.getState().onDelta([], makeState({ turn: (i % 4) as Seat }));
    }
    unsub();

    // Appends in-place into the same buffer with zero per-delta store churn.
    expect(useRecorder.getState().draft!.frames).toBe(initialBuffer);
    expect(useRecorder.getState().draft!.frames).toHaveLength(201);
    expect(useRecorder.getState().draft!.frames[200]!.seq).toBe(200);
    expect(notifications).toBe(0);

    // Saved snapshot must be completely isolated from subsequent deltas/states.
    expect(useRecorder.getState().saveExplicit(50)).toBe(true);
    const id = listHeaders()[0]!.id;
    const savedAt200 = loadRecord(id)!;
    expect(savedAt200.frames).toHaveLength(201);

    useRecorder.getState().onDelta([], makeState({ turn: 1 }));
    useRecorder.getState().onState(makeState({ turn: 2 }));
    expect(savedAt200.frames).toHaveLength(201);
    expect(useRecorder.getState().draft!.frames).toHaveLength(202);
  });
});
