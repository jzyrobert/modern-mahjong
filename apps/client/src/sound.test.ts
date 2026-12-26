import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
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
function makeFakePlayer(source: unknown): FakePlayer {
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
}
const createAudioPlayerMock = vi.fn(makeFakePlayer);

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
    // `vi.restoreAllMocks()` in `afterEach` clears `.mockResolvedValue(...)` on
    // standalone `vi.fn()` mocks, so re-arm both mocks before every test.
    createAudioPlayerMock.mockImplementation(makeFakePlayer);
    setAudioModeMock.mockResolvedValue(undefined);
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

  it('synthesizes Web Audio cues when AudioContext is available without allocating native players', async () => {
    const { useGame, sound } = await loadSound(true);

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
    expect(createAudioPlayerMock).not.toHaveBeenCalled();

    // Muting stops further Web Audio cues immediately.
    useGame.getState().setSettings({ sound: false });
    sound.playWinFanfare();
    sound.playClaimChime();
    sound.playTimerTick();
    expect(fake.oscillators).toHaveLength(7);
    expect(createAudioPlayerMock).not.toHaveBeenCalled();
  });

  it('falls back to pooled expo-audio WAV players when Web Audio is unavailable', async () => {
    platform.OS = 'android';
    try {
      const { useGame, sound } = await loadSound(false);

      // Muted calls allocate no players and leave audio mode untouched.
      sound.playWinFanfare();
      sound.playClaimChime();
      sound.playTimerTick();
      expect(setAudioModeMock).not.toHaveBeenCalled();
      expect(createAudioPlayerMock).not.toHaveBeenCalled();

      useGame.getState().setSettings({ sound: true });
      sound.playWinFanfare();
      sound.playClaimChime();
      sound.playTimerTick();

      expect(setAudioModeMock).toHaveBeenCalledOnce();
      expect(setAudioModeMock).toHaveBeenCalledWith(
        expect.objectContaining({ interruptionMode: 'mixWithOthers' }),
      );
      expect(createAudioPlayerMock).toHaveBeenCalledTimes(3);

      const [winPlayer, claimPlayer, tickPlayer] = createdPlayers;
      expect(winPlayer).toBeDefined();
      expect(claimPlayer).toBeDefined();
      expect(tickPlayer).toBeDefined();
      expect(new Set([winPlayer!.source, claimPlayer!.source, tickPlayer!.source]).size).toBe(3);

      // Each cue awaits seekTo(0) before calling play() with its calibrated volume.
      expect(winPlayer!.play).not.toHaveBeenCalled();
      expect(claimPlayer!.play).not.toHaveBeenCalled();
      expect(tickPlayer!.play).not.toHaveBeenCalled();
      expect(winPlayer!.seekTo).toHaveBeenCalledWith(0);
      expect(claimPlayer!.seekTo).toHaveBeenCalledWith(0);
      expect(tickPlayer!.seekTo).toHaveBeenCalledWith(0);

      await Promise.resolve();
      expect(winPlayer!.volume).toBe(0.5);
      expect(claimPlayer!.volume).toBe(0.4);
      expect(tickPlayer!.volume).toBe(0.3);
      expect(winPlayer!.play).toHaveBeenCalledTimes(1);
      expect(claimPlayer!.play).toHaveBeenCalledTimes(1);
      expect(tickPlayer!.play).toHaveBeenCalledTimes(1);

      // Subsequent calls reuse pooled players instead of allocating new ones.
      sound.playWinFanfare();
      sound.playClaimChime();
      sound.playTimerTick();
      await Promise.resolve();
      expect(createAudioPlayerMock).toHaveBeenCalledTimes(3);
      expect(winPlayer!.play).toHaveBeenCalledTimes(2);
      expect(claimPlayer!.play).toHaveBeenCalledTimes(2);
      expect(tickPlayer!.play).toHaveBeenCalledTimes(2);

      // Muting stops further native fallback cues immediately.
      useGame.getState().setSettings({ sound: false });
      sound.playWinFanfare();
      sound.playClaimChime();
      sound.playTimerTick();
      await Promise.resolve();
      expect(winPlayer!.play).toHaveBeenCalledTimes(2);
      expect(claimPlayer!.play).toHaveBeenCalledTimes(2);
      expect(tickPlayer!.play).toHaveBeenCalledTimes(2);
    } finally {
      platform.OS = 'web';
    }
  });

  it('swallows expo-audio errors on native fallback cues without throwing', async () => {
    createAudioPlayerMock.mockImplementation(() => {
      throw new Error('native audio unavailable');
    });
    const { sound } = await loadSound(true);

    expect(() => sound.playWinFanfare()).not.toThrow();
    expect(() => sound.playClaimChime()).not.toThrow();
    expect(() => sound.playTimerTick()).not.toThrow();
  });

  it('ships valid, compact, click-free 16-bit PCM WAV assets for native cues', () => {
    const soundsDir = resolve(dirname(fileURLToPath(import.meta.url)), '../assets/sounds');
    const cueFiles = ['sfx_win_fanfare.wav', 'sfx_claim_chime.wav', 'sfx_timer_tick.wav'];

    for (const file of cueFiles) {
      const buf = readFileSync(resolve(soundsDir, file));
      expect(buf.length, `${file} must have header + PCM data`).toBeGreaterThan(44);
      expect(buf.length, `${file} must stay under 10 KB`).toBeLessThan(10 * 1024);

      expect(buf.toString('ascii', 0, 4)).toBe('RIFF');
      expect(buf.readUInt32LE(4)).toBe(buf.length - 8);
      expect(buf.toString('ascii', 8, 12)).toBe('WAVE');
      expect(buf.toString('ascii', 12, 16)).toBe('fmt ');
      expect(buf.readUInt32LE(16)).toBe(16); // PCM fmt chunk size
      expect(buf.readUInt16LE(20)).toBe(1); // uncompressed PCM
      expect(buf.readUInt16LE(22)).toBe(1); // mono
      const sampleRate = buf.readUInt32LE(24);
      expect([8000, 16000]).toContain(sampleRate);
      expect(buf.readUInt32LE(28)).toBe(sampleRate * 2); // byte rate
      expect(buf.readUInt16LE(32)).toBe(2); // block align
      expect(buf.readUInt16LE(34)).toBe(16); // bits per sample
      expect(buf.toString('ascii', 36, 40)).toBe('data');
      const dataBytes = buf.readUInt32LE(40);
      expect(dataBytes).toBe(buf.length - 44);

      const sampleCount = dataBytes / 2;
      expect(buf.readInt16LE(44), `${file} must start at zero`).toBe(0);
      expect(buf.readInt16LE(44 + (sampleCount - 1) * 2), `${file} must end at zero`).toBe(0);

      let peak = 0;
      for (let i = 0; i < sampleCount; i++) {
        const s = Math.abs(buf.readInt16LE(44 + i * 2));
        if (s > peak) peak = s;
      }
      expect(peak, `${file} must be audible`).toBeGreaterThan(16_000);
      expect(peak, `${file} must not clip`).toBeLessThan(32_767);
    }
  });
});
