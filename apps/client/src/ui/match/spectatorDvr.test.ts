import { type GameState, emptyState } from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import {
  SPECTATOR_DVR_MAX_FRAMES,
  activeDvrFrame,
  createSpectatorDvr,
  extractRecentFramesFromMessage,
  jumpToLive,
  pushLiveFrame,
  stepBackward,
  stepForward,
} from './spectatorDvr';

function makePlayingState(over: Partial<GameState> = {}): GameState {
  return {
    ...emptyState(),
    phase: 'turn',
    seed: 100,
    dealer: 0,
    prevailingWind: 'E',
    ...over,
  };
}

describe('spectatorDvr', () => {
  it('seeds from server recentFrames, rewinds/forwards, and jumps back to live', () => {
    const s1 = makePlayingState({ turn: 0 });
    const s2 = makePlayingState({ turn: 1 });
    const s3 = makePlayingState({ turn: 2 });

    let dvr = createSpectatorDvr(s3, [
      { seq: 1, state: s1 },
      { seq: 2, state: s2 },
    ]);
    expect(activeDvrFrame(dvr)).toMatchObject({
      state: s3,
      isLive: true,
      turnsBehind: 0,
      canStepBack: true,
      canStepForward: false,
      totalFrames: 3,
    });

    dvr = stepBackward(dvr);
    expect(activeDvrFrame(dvr)).toMatchObject({
      state: s2,
      isLive: false,
      turnsBehind: 1,
      canStepBack: true,
      canStepForward: true,
    });

    dvr = stepBackward(dvr);
    expect(activeDvrFrame(dvr)).toMatchObject({
      state: s1,
      isLive: false,
      turnsBehind: 2,
      canStepBack: false,
      canStepForward: true,
    });

    // Stepping forward once moves to s2; stepping again returns to LIVE.
    dvr = stepForward(dvr);
    expect(activeDvrFrame(dvr).state).toBe(s2);
    dvr = stepForward(dvr);
    expect(activeDvrFrame(dvr).isLive).toBe(true);
    expect(activeDvrFrame(dvr).state).toBe(s3);

    // Rewind + jumpToLive snaps immediately back to live.
    dvr = stepBackward(stepBackward(dvr));
    expect(activeDvrFrame(dvr).turnsBehind).toBe(2);
    dvr = jumpToLive(dvr);
    expect(activeDvrFrame(dvr).isLive).toBe(true);
  });

  it('caps ring buffer at SPECTATOR_DVR_MAX_FRAMES and keeps cursor pinned while live advances', () => {
    const s0 = makePlayingState({ turn: 0 });
    let dvr = createSpectatorDvr(s0);
    const states: GameState[] = [s0];
    for (let i = 1; i <= SPECTATOR_DVR_MAX_FRAMES + 5; i++) {
      const next = makePlayingState({ turn: (i % 4) as 0 | 1 | 2 | 3 });
      states.push(next);
      dvr = pushLiveFrame(dvr, next);
    }
    expect(dvr.frames).toHaveLength(SPECTATOR_DVR_MAX_FRAMES);

    // Rewind 2 turns, then push 1 more live frame -> user stays on the same frame (now 3 behind).
    dvr = stepBackward(stepBackward(dvr));
    const pinnedState = activeDvrFrame(dvr).state;
    expect(activeDvrFrame(dvr).turnsBehind).toBe(2);

    const extra = makePlayingState({ turn: 3 });
    dvr = pushLiveFrame(dvr, extra);
    expect(dvr.frames).toHaveLength(SPECTATOR_DVR_MAX_FRAMES);
    expect(activeDvrFrame(dvr).state).toBe(pinnedState);
    expect(activeDvrFrame(dvr).turnsBehind).toBe(3);
  });

  it('resets the DVR buffer cleanly when a new hand starts or phase returns to waiting', () => {
    let dvr = createSpectatorDvr(makePlayingState({ seed: 10 }));
    dvr = pushLiveFrame(dvr, makePlayingState({ seed: 10, turn: 1 }));
    dvr = stepBackward(dvr);
    expect(activeDvrFrame(dvr).isLive).toBe(false);

    // New seed -> new hand resets buffer and returns to LIVE.
    dvr = pushLiveFrame(dvr, makePlayingState({ seed: 11, turn: 0 }));
    expect(activeDvrFrame(dvr)).toMatchObject({
      isLive: true,
      totalFrames: 1,
      turnsBehind: 0,
    });

    // Waiting phase resets buffer cleanly.
    dvr = pushLiveFrame(dvr, makePlayingState({ seed: 11, phase: 'waiting' }));
    expect(activeDvrFrame(dvr).totalFrames).toBe(1);
  });

  it('safely extracts optional recentFrames from inbound state messages', () => {
    const s = makePlayingState();
    expect(extractRecentFramesFromMessage(null)).toBeNull();
    expect(extractRecentFramesFromMessage({ t: 'state', state: s })).toBeNull();
    expect(
      extractRecentFramesFromMessage({
        t: 'state',
        state: s,
        recentFrames: [{ seq: 1, state: s }, { bad: true }],
      }),
    ).toEqual([{ seq: 1, state: s }]);
  });
});
