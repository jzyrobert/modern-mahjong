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

  it('retries setAudioModeAsync on native after a transient rejection even with pooled players', async () => {
    platform.OS = 'android';
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      setAudioModeMock
        .mockRejectedValueOnce(new Error('audio focus denied'))
        .mockResolvedValueOnce(undefined);
      const { sound } = await loadSound(true);

      // Dice: with `Math.random` pinned they repeat one source, which a tile never does.
      sound.playDiceRoll();
      await Promise.resolve();
      await Promise.resolve();
      expect(setAudioModeMock).toHaveBeenCalledTimes(1);
      expect(createAudioPlayerMock).toHaveBeenCalledTimes(1);
      expect(warnSpy).toHaveBeenCalledTimes(1);

      // Reusing the pooled player retries setAudioModeAsync because the failure reset the latch.
      sound.playDiceRoll();
      await Promise.resolve();
      expect(setAudioModeMock).toHaveBeenCalledTimes(2);
      expect(createAudioPlayerMock).toHaveBeenCalledTimes(1);

      // Once it succeeds, subsequent cues do not re-call setAudioModeAsync.
      sound.playDiceRoll();
      await Promise.resolve();
      expect(setAudioModeMock).toHaveBeenCalledTimes(2);
    } finally {
      warnSpy.mockRestore();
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

    // The other three clacks get a player each. The next round reuses all four.
    for (let i = 0; i < 3; i++) sound.playTileClick();
    expect(createAudioPlayerMock).toHaveBeenCalledTimes(4);
    for (let i = 0; i < 4; i++) sound.playTileClick();
    expect(createAudioPlayerMock).toHaveBeenCalledTimes(4);
    await Promise.resolve();
    for (const tile of createdPlayers) {
      expect(tile.play).toHaveBeenCalledTimes(2);
      expect(tile.seekTo.mock.calls).toEqual([[0], [0]]);
      expect(tile.volume).toBe(1);
    }

    // Dice roll scales volume to 0.7 and uses a separate source entry.
    sound.playDiceRoll();
    expect(createAudioPlayerMock).toHaveBeenCalledTimes(5);
    const dice = createdPlayers[4]!;
    await Promise.resolve();
    expect(dice.volume).toBe(0.7);
    expect(dice.play).toHaveBeenCalledTimes(1);
  });

  describe('the order of the tile clacks', () => {
    /** The source that `play` sounds. Every cue rewinds its player once. */
    function heard(play: () => void): unknown {
      const rewinds = () => createdPlayers.map((player) => player.seekTo.mock.calls.length);
      const before = rewinds();
      play();
      const played = createdPlayers.filter(
        (player, i) => player.seekTo.mock.calls.length > (before[i] ?? 0),
      );
      expect(played).toHaveLength(1);
      return played[0]!.source;
    }

    it.each([
      ['always the first', () => 0],
      ['always the middle', () => 0.5],
      ['always the last', () => 0.999999],
      ['varied', (i: number) => (i * 0.618034) % 1],
    ])('plays all four in each round and none twice running: %s', async (_name, random) => {
      const { sound } = await loadSound(true);
      let draws = 0;
      vi.mocked(Math.random).mockImplementation(() => random(draws++));
      const order = Array.from({ length: 40 }, () => heard(sound.playTileClick));

      expect(draws).toBe(40);
      expect(new Set(order).size).toBe(4);
      for (let i = 0; i < order.length; i += 4) {
        expect(new Set(order.slice(i, i + 4)).size, `round ${i / 4}`).toBe(4);
      }
      for (let i = 1; i < order.length; i++) expect(order[i], `clack ${i}`).not.toBe(order[i - 1]);
    });

    it('can start a round with any clack but the last one heard', async () => {
      const { sound } = await loadSound(true);
      const round = Array.from({ length: 4 }, () => heard(sound.playTileClick));
      const last = round[3];
      const starts = new Set<unknown>();
      // Three choices are open at the start of a round. Each next round ends on `last` again.
      for (const choice of [0, 0.4, 0.8]) {
        vi.mocked(Math.random).mockReturnValueOnce(choice);
        const next = Array.from({ length: 4 }, () => heard(sound.playTileClick));
        starts.add(next[0]);
        expect(next[3]).toBe(last);
      }
      expect(starts).toEqual(new Set(round.slice(0, 3)));
    });

    it('is not moved on by muted clacks or by other cues', async () => {
      const clacks = async (between: (loaded: Awaited<ReturnType<typeof loadSound>>) => void) => {
        vi.resetModules();
        createdPlayers.length = 0;
        const loaded = await loadSound(true);
        return Array.from({ length: 9 }, () => {
          const source = heard(loaded.sound.playTileClick);
          between(loaded);
          return source;
        });
      };
      const plain = await clacks(() => {});
      const muted = await clacks(({ useGame, sound }) => {
        useGame.getState().setSettings({ sound: false });
        const players = createdPlayers.length;
        vi.mocked(Math.random).mockClear();
        for (let i = 0; i < 3; i++) sound.playTileClick();
        expect(Math.random).not.toHaveBeenCalled();
        expect(createdPlayers).toHaveLength(players);
        useGame.getState().setSettings({ sound: true });
      });
      const mixed = await clacks(({ sound }) => {
        sound.playDiceRoll();
        sound.playClaimChime();
        sound.playTimerTick();
      });
      expect(muted).toEqual(plain);
      expect(mixed).toEqual(plain);
    });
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
    expect(player.play).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(player.play).toHaveBeenCalledTimes(1);

    // Advance partway through the fade-in.
    vi.advanceTimersByTime(100);
    expect(player.volume).toBeGreaterThan(0);

    // A second startShuffle bumps the generation token so stopFirst becomes inert.
    const stopSecond = sound.startShuffle();
    expect(createAudioPlayerMock).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(player.play).toHaveBeenCalledTimes(2);
    stopFirst();
    vi.advanceTimersByTime(250);
    expect(player.pause).not.toHaveBeenCalled();

    // Calling stopSecond fades out and pauses after 200 ms.
    stopSecond();
    vi.advanceTimersByTime(250);
    expect(player.pause).toHaveBeenCalledTimes(1);
    expect(player.volume).toBe(0);
  });

  it('chains shuffle play() after seekTo resolves, guards stale/stopped slices, and makes post-expiry stop() idempotent', async () => {
    vi.useFakeTimers();
    const pending: Array<{ resolve: () => void; reject: (err: Error) => void }> = [];
    createAudioPlayerMock.mockImplementationOnce((source) => {
      const player = makeFakePlayer(source);
      player.seekTo = vi.fn(
        () =>
          new Promise<void>((resolve, reject) => {
            pending.push({ resolve, reject });
          }),
      );
      return player;
    });
    const { sound } = await loadSound(true);

    // Stopping before seekTo resolves prevents play() from firing later.
    const stopAborted = sound.startShuffle();
    const player = createdPlayers[0]!;
    expect(player.play).not.toHaveBeenCalled();
    stopAborted();
    pending[0]!.resolve();
    await Promise.resolve();
    expect(player.play).not.toHaveBeenCalled();
    vi.advanceTimersByTime(250);
    player.pause.mockClear();

    // Superseding a slice before seekTo resolves prevents the stale slice from playing.
    sound.startShuffle();
    const stopActive = sound.startShuffle();
    pending[1]!.resolve();
    await Promise.resolve();
    expect(player.play).not.toHaveBeenCalled();

    pending[2]!.resolve();
    await Promise.resolve();
    expect(player.play).toHaveBeenCalledTimes(1);

    // Let the 2 s natural end timer retire the active slice.
    vi.advanceTimersByTime(2000);
    expect(player.pause).toHaveBeenCalledTimes(1);

    // Calling stop() after natural expiry must be an idempotent no-op.
    player.volume = 0.5;
    stopActive();
    vi.advanceTimersByTime(300);
    expect(player.pause).toHaveBeenCalledTimes(1);
    expect(player.volume).toBe(0.5);

    // A rejected seekTo skips play() without emitting an unhandled rejection.
    sound.startShuffle();
    pending[3]!.reject(new Error('seek failed'));
    await Promise.resolve();
    await Promise.resolve();
    expect(player.play).toHaveBeenCalledTimes(1);
  });

  it('synthesizes Web Audio cues when AudioContext is running without allocating native players', async () => {
    const { useGame, sound } = await loadSound(true);

    const fake = makeFakeAudioContext('running');
    const FakeAudioContext = vi.fn(() => fake.ctx);
    (globalThis as { AudioContext?: unknown }).AudioContext = FakeAudioContext;

    sound.playWinFanfare();
    expect(fake.resume).not.toHaveBeenCalled();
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

    // Fire a gesture to remove the unlock listener installed by getWebAudioContext().
    window.dispatchEvent(new Event('pointerdown'));
  });

  it('skips transient Web Audio cues while suspended and gates playWinFanfare on running state', async () => {
    const { useGame, sound } = await loadSound(true);

    const fake = makeFakeAudioContext('suspended');
    let resolveResume!: () => void;
    fake.resume.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveResume = resolve;
        }),
    );
    (globalThis as { AudioContext?: unknown }).AudioContext = vi.fn(() => fake.ctx);

    // Transient cues skip immediately while suspended without queuing oscillators or spamming resume().
    sound.playTimerTick();
    sound.playClaimChime();
    expect(fake.oscillators).toHaveLength(0);
    expect(fake.resume).not.toHaveBeenCalled();

    // playWinFanfare triggers resume() and queues nothing while still suspended.
    sound.playWinFanfare();
    expect(fake.resume).toHaveBeenCalledTimes(1);
    expect(fake.oscillators).toHaveLength(0);

    // If resume settles while still suspended, nothing schedules.
    resolveResume();
    await Promise.resolve();
    await Promise.resolve();
    expect(fake.oscillators).toHaveLength(0);

    // When resume transitions the context to running, playWinFanfare schedules all 4 notes afterward.
    sound.playWinFanfare();
    expect(fake.oscillators).toHaveLength(0);
    fake.ctx.state = 'running';
    resolveResume();
    await Promise.resolve();
    await Promise.resolve();
    expect(fake.oscillators).toHaveLength(4);

    // If muted before resume settles, playWinFanfare does not schedule even once running.
    fake.ctx.state = 'suspended';
    sound.playWinFanfare();
    useGame.getState().setSettings({ sound: false });
    fake.ctx.state = 'running';
    resolveResume();
    await Promise.resolve();
    await Promise.resolve();
    expect(fake.oscillators).toHaveLength(4);

    window.dispatchEvent(new Event('pointerdown'));
  });

  it('unlocks Web AudioContext once on the first pointerdown or keydown gesture on web', async () => {
    const fake1 = makeFakeAudioContext('suspended');
    (globalThis as { AudioContext?: unknown }).AudioContext = vi.fn(() => fake1.ctx);
    await loadSound(true);

    window.dispatchEvent(new Event('pointerdown'));
    expect(fake1.resume).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('keydown'));
    window.dispatchEvent(new Event('pointerdown'));
    expect(fake1.resume).toHaveBeenCalledTimes(1);

    // Vice versa: keydown also unlocks once and removes the pointerdown listener.
    vi.resetModules();
    const fake2 = makeFakeAudioContext('suspended');
    (globalThis as { AudioContext?: unknown }).AudioContext = vi.fn(() => fake2.ctx);
    await loadSound(true);

    window.dispatchEvent(new Event('keydown'));
    expect(fake2.resume).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('pointerdown'));
    expect(fake2.resume).toHaveBeenCalledTimes(1);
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
