import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface FakePlayer {
  source: unknown;
  volume: number;
  duration: number;
  play: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
  seekTo: ReturnType<typeof vi.fn>;
}

const createdPlayers: FakePlayer[] = [];
const createAudioPlayerMock = vi.fn((source: unknown) => {
  const player: FakePlayer = {
    source,
    volume: 1,
    duration: 10,
    play: vi.fn(),
    pause: vi.fn(),
    seekTo: vi.fn().mockResolvedValue(undefined),
  };
  createdPlayers.push(player);
  return player;
});

const setAudioModeMock = vi.fn().mockResolvedValue(undefined);
const platform = vi.hoisted(() => ({ OS: 'web' }));

vi.mock('expo-audio', () => ({
  createAudioPlayer: createAudioPlayerMock,
  setAudioModeAsync: setAudioModeMock,
}));
vi.mock('react-native', () => ({ Platform: platform }));

function makeFakeAudioContext(initialState: AudioContextState = 'running') {
  const oscillators: Array<{
    type: OscillatorType;
    frequency: { setValueAtTime: ReturnType<typeof vi.fn> };
    connect: ReturnType<typeof vi.fn>;
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
  }> = [];
  const gains: Array<{
    gain: {
      setValueAtTime: ReturnType<typeof vi.fn>;
      exponentialRampToValueAtTime: ReturnType<typeof vi.fn>;
    };
    connect: ReturnType<typeof vi.fn>;
  }> = [];
  const resume = vi.fn().mockResolvedValue(undefined);
  const ctx = {
    currentTime: 1,
    state: initialState,
    destination: {},
    resume,
    createOscillator: vi.fn(() => {
      const osc = {
        type: 'sine' as OscillatorType,
        frequency: { setValueAtTime: vi.fn() },
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      };
      oscillators.push(osc);
      return osc;
    }),
    createGain: vi.fn(() => {
      const gain = {
        gain: {
          setValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
      };
      gains.push(gain);
      return gain;
    }),
  };
  return { ctx, oscillators, gains, resume };
}

describe('sound SFX layer', () => {
  const origAudioContext = globalThis.AudioContext;

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    createdPlayers.length = 0;
    vi.spyOn(Math, 'random').mockReturnValue(0);
    (globalThis as { AudioContext?: unknown }).AudioContext = undefined;
  });

  async function loadSound(enabled = true) {
    const [{ useGame }, sound] = await Promise.all([import('./state/game'), import('./sound')]);
    useGame.getState().setSettings({ sound: enabled });
    return { useGame, sound };
  }

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    (globalThis as { AudioContext?: unknown }).AudioContext = origAudioContext;
  });

  it('allocates no players eagerly on import or while muted', async () => {
    const { sound } = await loadSound(false);

    expect(createAudioPlayerMock).not.toHaveBeenCalled();
    sound.playTileClick();
    sound.playDiceRoll();
    const stop = sound.startShuffle();
    stop();
    sound.playWinFanfare();
    sound.playClaimChime();
    sound.playTimerTick();

    expect(createAudioPlayerMock).not.toHaveBeenCalled();
  });

  it('plays over other apps on native, and leaves the audio mode alone until a cue plays', async () => {
    platform.OS = 'android';
    try {
      const { useGame, sound } = await loadSound(false);
      sound.playTileClick();
      expect(setAudioModeMock).not.toHaveBeenCalled();

      useGame.getState().setSettings({ sound: true });
      sound.startShuffle()();
      sound.playTileClick();
      expect(setAudioModeMock).toHaveBeenCalledOnce();
      expect(setAudioModeMock).toHaveBeenCalledWith(
        expect.objectContaining({ interruptionMode: 'mixWithOthers' }),
      );
    } finally {
      platform.OS = 'web';
    }
  });

  it('lazily pools one-shot players and awaits seekTo(0) before play()', async () => {
    const { sound } = await loadSound(true);

    sound.playTileClick();
    expect(createAudioPlayerMock).toHaveBeenCalledTimes(1);
    const first = createdPlayers[0]!;
    expect(first.seekTo).toHaveBeenCalledWith(0);
    await Promise.resolve();
    expect(first.play).toHaveBeenCalledTimes(1);
    expect(first.volume).toBe(1);

    // Second call with same source reuses the pooled player instead of re-creating.
    sound.playTileClick();
    expect(createAudioPlayerMock).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(first.play).toHaveBeenCalledTimes(2);

    // Dice roll scales volume to 0.7 and uses a separate source entry.
    sound.playDiceRoll();
    expect(createAudioPlayerMock).toHaveBeenCalledTimes(2);
    const dice = createdPlayers[1]!;
    await Promise.resolve();
    expect(dice.volume).toBe(0.7);
    expect(dice.play).toHaveBeenCalledTimes(1);
  });

  it('swallows expo-audio creation and playback errors without throwing', async () => {
    createAudioPlayerMock.mockImplementationOnce(() => {
      throw new Error('native audio unavailable');
    });
    const { sound } = await loadSound(true);

    expect(() => sound.playTileClick()).not.toThrow();
    expect(() => sound.startShuffle()()).not.toThrow();
  });

  it('ramps shuffle volume, supports early stop, and ignores stale stop handles', async () => {
    vi.useFakeTimers();
    const { sound } = await loadSound(true);

    const stopFirst = sound.startShuffle();
    expect(createAudioPlayerMock).toHaveBeenCalledTimes(1);
    const player = createdPlayers[0]!;
    expect(player.play).toHaveBeenCalledTimes(1);

    // Advance partway through the fade-in.
    vi.advanceTimersByTime(100);
    expect(player.volume).toBeGreaterThan(0);

    // A second startShuffle bumps the generation token so stopFirst becomes inert.
    const stopSecond = sound.startShuffle();
    expect(createAudioPlayerMock).toHaveBeenCalledTimes(1);
    stopFirst();
    vi.advanceTimersByTime(250);
    expect(player.pause).not.toHaveBeenCalled();

    // Calling stopSecond fades out and pauses after 200 ms.
    stopSecond();
    vi.advanceTimersByTime(250);
    expect(player.pause).toHaveBeenCalledTimes(1);
    expect(player.volume).toBe(0);
  });

  it('synthesizes Web Audio cues safely, resumes suspended context, and no-ops when missing', async () => {
    const { useGame, sound } = await loadSound(true);

    // Missing AudioContext in jsdom must not throw.
    expect(() => sound.playWinFanfare()).not.toThrow();
    expect(() => sound.playClaimChime()).not.toThrow();
    expect(() => sound.playTimerTick()).not.toThrow();

    // Wire a fake suspended AudioContext and verify cues schedule oscillators cleanly.
    const fake = makeFakeAudioContext('suspended');
    const FakeAudioContext = vi.fn(() => fake.ctx);
    (globalThis as { AudioContext?: unknown }).AudioContext = FakeAudioContext;

    sound.playWinFanfare();
    expect(fake.resume).toHaveBeenCalledTimes(1);
    expect(fake.oscillators).toHaveLength(4);
    expect(fake.oscillators.every((o) => o.type === 'triangle')).toBe(true);

    sound.playClaimChime();
    expect(fake.oscillators).toHaveLength(6);

    sound.playTimerTick();
    expect(fake.oscillators).toHaveLength(7);

    // Muting stops further Web Audio cues immediately.
    useGame.getState().setSettings({ sound: false });
    sound.playWinFanfare();
    sound.playClaimChime();
    sound.playTimerTick();
    expect(fake.oscillators).toHaveLength(7);
  });
});
