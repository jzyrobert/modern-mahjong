import type { Event as EngineEvent, GameState, HandResult, Seat, Tile } from '@mahjong/game-logic';
import { emptyState } from '@mahjong/game-logic';
import type { ServerMessage } from '@mahjong/protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { computeVisibleSeqs } from './playback';
import { useRecorder } from './recorder';
import { listHeaders, loadRecord } from './storage';

const SAMPLE_TILE: Tile = { kind: 'suit', suit: 'man', rank: 1, copy: 0 };

function makeState(over: Partial<GameState> = {}): GameState {
  return { ...emptyState(), ...over };
}

function init() {
  return {
    state: makeState(),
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
