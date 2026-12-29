import { type AudioPlayer, createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { Platform } from 'react-native';
import { useGame } from './state/game';

/**
 * Tiny SFX layer over `expo-audio` (with Web Audio API synthesis for the
 * lighter UI cues when an `AudioContext` is available). We expose six
 * cues:
 *
 *   - `playTileClick()`   — `mahjong_tile_*.mp3`, all four in a random
 *     order before any comes again. Fired on every discard and on a
 *     successful chi/peng/gang claim (the wooden "clack" of a tile landing).
 *   - `playDiceRoll()`    — random `roll_two_dice_*.mp3`. Fired when the
 *     opening-rolls dice ceremony surfaces at the start of a hand.
 *   - `startShuffle()`    — random 2 s slice of
 *     `shuffle_the_mahjong_tiles.mp3` with a short fade in + fade out,
 *     for the between-hand shuffle ceremony. Returns a `stop()` that
 *     fades out the slice early (e.g. if the overlay unmounts before
 *     the 2 s elapses).
 *   - `playWinFanfare()`  — Web Audio pentatonic arpeggio, falling back
 *     to bundled `sfx_win_fanfare.wav` via `oneShotPool` when Web Audio
 *     is unavailable (e.g. Android / native).
 *   - `playClaimChime()`  — Web Audio two-note bell alert, falling back
 *     to bundled `sfx_claim_chime.wav` via `oneShotPool`.
 *   - `playTimerTick()`   — Web Audio woodblock countdown tick, falling
 *     back to bundled `sfx_timer_tick.wav` via `oneShotPool`.
 *
 * Every call gates on `useGame.settings.sound` and swallows playback
 * errors — autoplay can block before a user gesture, and unit-test
 * envs (vitest jsdom) don't ship a working web audio path.
 *
 * Players are pooled per source: we `createAudioPlayer(require(...))`
 * once on first cue and reuse the instance for every subsequent play,
 * seeking back to 0 each time. That keeps decoded buffers warm so
 * rapid discards don't pay the decode/network round-trip on every
 * tap.
 */

// `require(...)` returns the Metro asset id (number) for bundled
// audio. Three lists so we can pick a random variant per cue without
// the pools colliding.
const TILE_SOURCES: number[] = [
  require('../assets/sounds/mahjong_tile_1.mp3'),
  require('../assets/sounds/mahjong_tile_2.mp3'),
  require('../assets/sounds/mahjong_tile_3.mp3'),
  require('../assets/sounds/mahjong_tile_4.mp3'),
];

const DICE_SOURCES: number[] = [
  require('../assets/sounds/roll_two_dice_1.mp3'),
  require('../assets/sounds/roll_two_dice_2.mp3'),
  require('../assets/sounds/roll_two_dice_3.mp3'),
];

const SHUFFLE_SOURCE: number = require('../assets/sounds/shuffle_the_mahjong_tiles.mp3');

// Bundled native fallback WAVs for synthesized Web Audio cues (used when
// `getWebAudioContext()` returns null, e.g. Android / native runtimes).
// Named with `sfx_` so `mahjong_tile_1.mp3` stays first in asset listings.
const WIN_FANFARE_SOURCES: number[] = [require('../assets/sounds/sfx_win_fanfare.wav')];
const CLAIM_CHIME_SOURCES: number[] = [require('../assets/sounds/sfx_claim_chime.wav')];
const TIMER_TICK_SOURCES: number[] = [require('../assets/sounds/sfx_timer_tick.wav')];

// Calibrated 5:4:3 to mirror the Web Audio cue gains (0.10 / 0.08 / 0.06)
// while sitting cleanly under tile clicks (1.0) and dice rolls (0.7).
const WIN_FANFARE_VOLUME = 0.5;
const CLAIM_CHIME_VOLUME = 0.4;
const TIMER_TICK_VOLUME = 0.3;

const SHUFFLE_SLICE_MS = 2000;
const SHUFFLE_FADE_MS = 200;
const SHUFFLE_VOLUME = 0.6;

function soundEnabled(): boolean {
  return useGame.getState().settings.sound;
}

function safePause(player: AudioPlayer): void {
  try {
    player.pause();
  } catch {
    /* player removed mid-flight — silent skip */
  }
}

let mixesWithOtherApps = Platform.OS === 'web';

/**
 * By default Android pauses whatever else is playing for as long as a clip
 * lasts, so every tile click would interrupt the player's music or podcast.
 */
function mixWithOtherApps(): void {
  if (mixesWithOtherApps) return;
  mixesWithOtherApps = true;
  setAudioModeAsync({ interruptionMode: 'mixWithOthers', shouldPlayInBackground: false }).catch(
    (err) => {
      mixesWithOtherApps = false;
      console.warn('sound: setAudioModeAsync failed', err);
    },
  );
}

function getOrCreatePlayer(pool: Map<number, AudioPlayer>, source: number): AudioPlayer | null {
  try {
    mixWithOtherApps();
    const existing = pool.get(source);
    if (existing) return existing;
    const player = createAudioPlayer(source);
    pool.set(source, player);
    return player;
  } catch {
    // expo-audio is unavailable (vitest jsdom, or a misconfigured
    // build). Silently skip — callers don't need to branch.
    return null;
  }
}

const oneShotPool = new Map<number, AudioPlayer>();

// Players are created lazily on first unmuted cue so importing `sound.ts`
// on the lobby or while `settings.sound === false` never allocates native
// audio players eagerly.
function playOneShot(sources: number[], volume = 1): void {
  if (!soundEnabled()) return;
  playSource(sources[Math.floor(Math.random() * sources.length)], volume);
}

function playSource(source: number | undefined, volume = 1): void {
  if (source === undefined) return;
  const player = getOrCreatePlayer(oneShotPool, source);
  if (!player) return;
  const startPlayback = () => {
    try {
      player.volume = volume;
      player.play();
    } catch {
      /* autoplay block / disposed player — silent skip */
    }
  };
  try {
    player.volume = volume;
    // Await seekTo(0) before play() so rapid back-to-back cues don't race
    // and start playing from the end of the clip before the seek lands.
    void player.seekTo(0).then(startPlayback, startPlayback);
  } catch {
    /* autoplay block / disposed player — silent skip */
  }
}

/** Which of `TILE_SOURCES` are still to come in this round, and which came last. */
let tilesLeft: number[] = [];
let lastTile = -1;

/** Deals the clacks in shuffled rounds of all four, never the same one twice running. */
function nextTileSource(): number | undefined {
  if (tilesLeft.length === 0) tilesLeft = TILE_SOURCES.map((_, i) => i);
  // Only a new round still holds the last one. It stays in for later.
  const options = tilesLeft.filter((i) => i !== lastTile);
  const pick = options[Math.floor(Math.random() * options.length)];
  if (pick === undefined) return undefined;
  tilesLeft = tilesLeft.filter((i) => i !== pick);
  lastTile = pick;
  return TILE_SOURCES[pick];
}

export function playTileClick(): void {
  if (!soundEnabled()) return;
  playSource(nextTileSource());
}

export function playDiceRoll(): void {
  // Dice clips are noticeably louder than the tile clacks in the
  // packs we shipped; pull them down a notch so the ceremony doesn't
  // peak the output before the cleaner clack lands.
  playOneShot(DICE_SOURCES, 0.7);
}

let shufflePlayer: AudioPlayer | null = null;
// Generation token so a `stop()` closure handed back to an old caller
// can't yank the volume on a fresh slice. Bumped on every
// `startShuffle()`; each ramp / pause timer captures its own
// generation and bails if the global has moved on.
let shuffleGen = 0;

function rampVolume(
  player: AudioPlayer,
  from: number,
  to: number,
  durationMs: number,
  gen: number,
  timers: ReturnType<typeof setTimeout>[],
): void {
  // Manual ramp — `expo-audio` exposes `volume` as a plain setter but
  // doesn't bundle a tween primitive. 8 steps over 200 ms is smooth
  // enough for a fade without flooding the bridge on native.
  const steps = 8;
  const stepMs = Math.max(1, Math.floor(durationMs / steps));
  for (let i = 1; i <= steps; i++) {
    const v = from + ((to - from) * i) / steps;
    const t = setTimeout(() => {
      if (gen !== shuffleGen) return;
      try {
        player.volume = v;
      } catch {
        /* player removed mid-ramp — silent skip */
      }
    }, stepMs * i);
    timers.push(t);
  }
}

/**
 * Begin a faded-in 2 s slice of the shuffle clip starting at a random
 * offset, and return a `stop()` to abort early with a fade-out. Calling
 * `stop()` after the slice has already retired is a no-op. Re-entrant —
 * a second `startShuffle()` cancels the in-flight slice; the prior
 * `stop()` handle becomes inert.
 */
export function startShuffle(): () => void {
  if (!soundEnabled()) return () => {};
  try {
    mixWithOtherApps();
    if (!shufflePlayer) {
      shufflePlayer = createAudioPlayer(SHUFFLE_SOURCE);
    }
  } catch {
    return () => {};
  }
  const player = shufflePlayer;
  const gen = ++shuffleGen;
  const timers: ReturnType<typeof setTimeout>[] = [];
  let stopped = false;

  // The clip is ~10 s in the pack we shipped, but `player.duration`
  // is 0 until the metadata loads. Fall back to a known-safe slice
  // window if we got here before the load completed; the next call
  // will see a real duration and pick a true random offset.
  const duration = Number.isFinite(player.duration) && player.duration > 0 ? player.duration : 8;
  const sliceSec = SHUFFLE_SLICE_MS / 1000;
  const maxOffset = Math.max(0, duration - sliceSec);
  const offset = Math.random() * maxOffset;

  const startPlayback = () => {
    if (gen !== shuffleGen || stopped) return;
    try {
      player.play();
    } catch {
      /* autoplay block / disposed player — silent skip */
    }
  };
  try {
    player.volume = 0;
    // Chain play() after seekTo(offset) resolves so the clip never starts
    // playing from a stale playhead or after stop()/supersede already fired.
    void player.seekTo(offset).then(startPlayback, () => {});
  } catch {
    return () => {};
  }
  rampVolume(player, 0, SHUFFLE_VOLUME, SHUFFLE_FADE_MS, gen, timers);

  const fadeOutAt = SHUFFLE_SLICE_MS - SHUFFLE_FADE_MS;
  timers.push(
    setTimeout(() => {
      if (gen !== shuffleGen || stopped) return;
      rampVolume(player, SHUFFLE_VOLUME, 0, SHUFFLE_FADE_MS, gen, timers);
    }, fadeOutAt),
  );
  timers.push(
    setTimeout(() => {
      if (gen !== shuffleGen || stopped) return;
      stopped = true;
      safePause(player);
    }, SHUFFLE_SLICE_MS),
  );

  return () => {
    if (stopped || gen !== shuffleGen) return;
    stopped = true;
    for (const t of timers) clearTimeout(t);
    rampVolume(player, player.volume, 0, SHUFFLE_FADE_MS, gen, timers);
    timers.push(
      setTimeout(() => {
        if (gen !== shuffleGen) return;
        safePause(player);
      }, SHUFFLE_FADE_MS),
    );
  };
}

// ─── Web Audio API cues (with pooled WAV fallback on native) ────

let webAudioCtx: AudioContext | null = null;
let webAudioUnlockInstalled = false;

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof globalThis === 'undefined') return null;
  const g = globalThis as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return g.AudioContext ?? g.webkitAudioContext ?? null;
}

function resumeWebAudio(ctx: AudioContext): Promise<void> | null {
  if (ctx.state !== 'suspended') return null;
  try {
    return ctx.resume().catch(() => {});
  } catch {
    return null;
  }
}

function installWebAudioUnlock(): void {
  if (webAudioUnlockInstalled || Platform.OS !== 'web') return;
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  if (!getAudioContextCtor()) return;
  webAudioUnlockInstalled = true;
  const onGesture = () => {
    window.removeEventListener('pointerdown', onGesture, true);
    window.removeEventListener('keydown', onGesture, true);
    const ctx = getWebAudioContext();
    if (ctx) void resumeWebAudio(ctx);
  };
  window.addEventListener('pointerdown', onGesture, { capture: true, passive: true });
  window.addEventListener('keydown', onGesture, { capture: true, passive: true });
}

function getWebAudioContext(): AudioContext | null {
  const Ctor = getAudioContextCtor();
  if (!Ctor) return null;
  try {
    installWebAudioUnlock();
    if (!webAudioCtx) webAudioCtx = new Ctor();
    return webAudioCtx;
  } catch {
    return null;
  }
}

installWebAudioUnlock();

function scheduleTone(
  ctx: AudioContext,
  opts: {
    freq: number;
    startOffsetS: number;
    durationS: number;
    gain: number;
    type: OscillatorType;
  },
): void {
  const start = ctx.currentTime + opts.startOffsetS;
  const end = start + opts.durationS;
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.type = opts.type;
  osc.frequency.setValueAtTime(opts.freq, start);
  amp.gain.setValueAtTime(0.0001, start);
  amp.gain.exponentialRampToValueAtTime(Math.max(0.0002, opts.gain), start + 0.012);
  amp.gain.exponentialRampToValueAtTime(0.0001, end);
  osc.connect(amp);
  amp.connect(ctx.destination);
  osc.start(start);
  osc.stop(end + 0.01);
}

/**
 * Warm pentatonic triad arpeggio played when a hand resolves with a win.
 * Respects `settings.sound`, synthesizes via Web Audio when available, and
 * falls back to the bundled WAV via `oneShotPool` on native runtimes.
 */
export function playWinFanfare(): void {
  if (!soundEnabled()) return;
  const ctx = getWebAudioContext();
  if (!ctx) {
    playOneShot(WIN_FANFARE_SOURCES, WIN_FANFARE_VOLUME);
    return;
  }
  const schedule = () => {
    if (!soundEnabled() || ctx.state !== 'running') return;
    try {
      const notes = [523.25, 659.25, 783.99, 1046.5]; // C5, E5, G5, C6
      notes.forEach((freq, i) => {
        scheduleTone(ctx, {
          freq,
          startOffsetS: i * 0.085,
          durationS: i === notes.length - 1 ? 0.32 : 0.16,
          gain: 0.1,
          type: 'triangle',
        });
      });
    } catch {
      /* autoplay / audio graph failure — silent skip */
    }
  };
  if (ctx.state === 'running') {
    schedule();
    return;
  }
  // Do not queue oscillators at frozen ctx.currentTime while suspended; wait
  // for resume() to settle and only schedule if the context is now running.
  const resuming = resumeWebAudio(ctx);
  if (resuming) {
    void resuming.then(schedule);
  }
}

/**
 * Subtle two-note bell chime when a meaningful claim window opens for the
 * local player. Falls back to the bundled WAV via `oneShotPool` when Web Audio
 * is unavailable.
 */
export function playClaimChime(): void {
  if (!soundEnabled()) return;
  const ctx = getWebAudioContext();
  if (!ctx) {
    playOneShot(CLAIM_CHIME_SOURCES, CLAIM_CHIME_VOLUME);
    return;
  }
  if (ctx.state !== 'running') return;
  try {
    scheduleTone(ctx, { freq: 659.25, startOffsetS: 0, durationS: 0.1, gain: 0.08, type: 'sine' });
    scheduleTone(ctx, {
      freq: 880,
      startOffsetS: 0.075,
      durationS: 0.14,
      gain: 0.08,
      type: 'sine',
    });
  } catch {
    /* silent skip */
  }
}

/**
 * Soft woodblock tick during the final 5 seconds of a turn or claim countdown.
 * Falls back to the bundled WAV via `oneShotPool` when Web Audio is unavailable.
 */
export function playTimerTick(): void {
  if (!soundEnabled()) return;
  const ctx = getWebAudioContext();
  if (!ctx) {
    playOneShot(TIMER_TICK_SOURCES, TIMER_TICK_VOLUME);
    return;
  }
  if (ctx.state !== 'running') return;
  try {
    scheduleTone(ctx, {
      freq: 920,
      startOffsetS: 0,
      durationS: 0.045,
      gain: 0.06,
      type: 'triangle',
    });
  } catch {
    /* silent skip */
  }
}
