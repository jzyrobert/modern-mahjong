import { useEffect, useRef, useState } from 'react';
import { ACESFilmicToneMapping, PCFShadowMap, Scene, SRGBColorSpace, WebGLRenderer } from 'three';
import { useI18n } from '../../i18n';
import { useGame } from '../../state/game';
import { type CameraPreset, CameraRig } from './camera';
import { Loop } from './loop';
import { PerfMonitor } from './perf';
import {
  DOWNGRADE_P95_MS,
  DOWNGRADE_WINDOW_MS,
  downgrade,
  isSoftwareRenderer,
  QUALITY_PROFILES,
  type QualityProfile,
  readDeviceHints,
  resolveQuality,
} from './quality';
import { ResolutionGovernor } from './resolution';
import { publishCameraLive } from './sceneRects';
import { applyHostSize, fullDpr, type SizeOutcome } from './sizing';

/**
 * The one React ↔ three bridge. Owns the `<canvas>`, the renderer, the
 * loop, the camera rig, quality resolution and context-loss recovery.
 * Subsystems pass a `build` callback that receives a `SceneContext`
 * and returns a `SceneHandle`; everything inside is imperative three.
 *
 * Web-only (DOM canvas). `src/three/entry.tsx` guards the import so
 * native never reaches this file.
 */
export interface SceneContext {
  renderer: WebGLRenderer;
  scene: Scene;
  rig: CameraRig;
  loop: Loop;
  quality: QualityProfile;
  reducedMotion: boolean;
  canvas: HTMLCanvasElement;
  /** CSS-pixel size. */
  size: { width: number; height: number };
  /**
   * True when this runtime lives in the `poolKey` pool: it outlives the
   * host that mounted it, so a subsystem may *park* its scene objects
   * on `dispose()` (leaving them in `scene`) for the next host with the
   * same key to pick up already compiled and uploaded. Anything parked
   * must register its final disposer in `onDestroy`, which runs when
   * the pooled runtime is eventually torn down, or when its context comes
   * back from a loss and the scene has to be built from nothing.
   */
  pooled: boolean;
  onDestroy: Set<() => void>;
}

export interface SceneHandle {
  /** Return true while animating (keeps the loop rendering), or 'calm' (`core/loop.ts`). */
  update?: (dt: number, now: number) => boolean | 'calm';
  resize?: (width: number, height: number) => void;
  /** Another screen has covered this one: the loop has stopped, and the next frame drawn is the poses left here. */
  covered?: () => void;
  /** Called on quality downgrade / restore; rebuild shadow maps etc. */
  setQuality?: (q: QualityProfile) => void;
  dispose: () => void;
}

export interface SceneHostProps {
  build: (ctx: SceneContext) => SceneHandle;
  initialCamera: CameraPreset;
  /** Fill colour behind the scene (also painted as CSS background). */
  clearColor?: number;
  /** `alpha: true` renders over the page background. */
  transparent?: boolean;
  className?: string;
  style?: React.CSSProperties;
  /** Fires once the first frame has rendered. */
  onReady?: () => void;
  /** Fires when WebGL can't start, or its context is lost for the third time — caller falls back to classic. */
  onFatal?: (reason: string) => void;
  /** Stable key — bumping it rebuilds the scene (e.g. skin change). */
  rebuildKey?: string;
  testID?: string;
  /**
   * Override the quality tier's device-pixel-ratio clamp. The tier cap
   * protects a full-screen table; a small canvas (the settings preview
   * is ~400 CSS px wide and a few thousand triangles) can afford full
   * sharpness on every tier so face glyphs stay crisp.
   */
  maxDpr?: number;
  /**
   * Floor for the device-pixel-ratio — supersampling for a small canvas
   * on a dpr-1 display (the settings preview at 1440×900 showed stair-
   * step tile edges; `antialias: true` is not honoured everywhere).
   * Applied after `maxDpr`, so `minDpr: 2, maxDpr: 2` pins 2×.
   */
  minDpr?: number;
  /**
   * Share one renderer (canvas, WebGL context, compiled programs, loop,
   * camera rig) between successive hosts that pass the same key. On
   * unmount the runtime is *parked* instead of destroyed — the canvas
   * leaves the DOM, the loop stops — and the next host with the key
   * re-attaches it, so the scene it builds (see `SceneContext.pooled`)
   * starts with every shader compiled and every texture uploaded. A
   * parked runtime that nobody claims within `POOL_PARK_MS` is torn
   * down. Used by the pre-game lobby → match hand-off: the match's
   * first frame is a camera move onto the lobby's table, not a
   * multi-second compile stall under the opening rolls.
   */
  poolKey?: string;
}

const MAX_CONTEXT_LOSSES = 2;
/** How long a parked pooled runtime waits for its next host. */
export const POOL_PARK_MS = 20_000;

/**
 * Everything one WebGL context owns. Per-mount state (`host`, `handle`,
 * `maxDpr`, callbacks) is (re)assigned on attach so the loop's
 * closures read the *current* mount through this object.
 */
interface Runtime {
  renderer: WebGLRenderer;
  scene: Scene;
  rig: CameraRig;
  loop: Loop;
  perf: PerfMonitor;
  quality: QualityProfile;
  resolution: ResolutionGovernor;
  reducedMotion: boolean;
  canvas: HTMLCanvasElement;
  size: { width: number; height: number };
  ctx: SceneContext;
  /** Renderer-level props the runtime was created with. */
  signature: string;
  losses: number;
  // ── per-mount ──
  host: HTMLElement | null;
  handle: SceneHandle | null;
  build: ((ctx: SceneContext) => SceneHandle) | null;
  maxDpr: number | undefined;
  minDpr: number | undefined;
  awaitingFirstFrame: boolean;
  onReady: (() => void) | null;
  onFatal: ((reason: string) => void) | null;
  setVeil: ((v: 'loading' | 'restoring' | null) => void) | null;
  sizedOnce: boolean;
  parkTimer: ReturnType<typeof setTimeout> | null;
  destroyed: boolean;
}

const POOL = new Map<string, Runtime>();
let poolVisibilityInstalled = false;

function syncQualityDataset(tier: QualityProfile['tier']): void {
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.dataset.qualityTier = tier;
  }
}

function isPageHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

function pruneParkedOnHide(): void {
  if (!isPageHidden()) return;
  for (const rt of Array.from(POOL.values())) {
    if (rt.host === null && !rt.destroyed) destroyRuntime(rt);
  }
}

function ensurePoolLifecycleListeners(): void {
  if (poolVisibilityInstalled || typeof document === 'undefined') return;
  poolVisibilityInstalled = true;
  document.addEventListener('visibilitychange', pruneParkedOnHide);
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', () => {
      for (const rt of Array.from(POOL.values())) {
        if (rt.host === null && !rt.destroyed) destroyRuntime(rt);
      }
    });
  }
}

function createRuntime(
  signature: string,
  o: {
    transparent: boolean;
    clearColor: number;
    qualitySetting: Parameters<typeof resolveQuality>[0];
    animations: boolean;
    initialCamera: CameraPreset;
    pooled: boolean;
  },
): Runtime {
  const canvas = document.createElement('canvas');
  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.touchAction = 'none';
  const renderer = new WebGLRenderer({
    canvas,
    antialias: true,
    alpha: o.transparent,
    powerPreference: 'high-performance',
    stencil: false,
  });
  const gl = renderer.getContext();
  const hints = readDeviceHints(gl);
  const quality = resolveQuality(o.qualitySetting, hints);
  syncQualityDataset(quality.tier);
  const reducedMotion =
    !o.animations ||
    (typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true);

  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = quality.shadowMapSize > 0;
  // r185 deprecates PCFSoftShadowMap (and falls back to this anyway).
  renderer.shadowMap.type = PCFShadowMap;
  if (!o.transparent) renderer.setClearColor(o.clearColor, 1);
  else renderer.setClearColor(0x000000, 0);

  const scene = new Scene();
  const size = { width: 1, height: 1 };
  const rig = new CameraRig(o.initialCamera, 1);
  rig.parallaxEnabled = quality.parallax && !reducedMotion;
  // Reduced motion: preset changes settle in ≈ 120 ms like every
  // other tween (scenes may tighten this further, never loosen it).
  if (reducedMotion) rig.halfLife = 0.04;
  const perf = new PerfMonitor(renderer);
  perf.quality = quality.tier;

  const rt: Runtime = {
    renderer,
    scene,
    rig,
    loop: null as unknown as Loop,
    perf,
    quality,
    resolution: new ResolutionGovernor(),
    reducedMotion,
    canvas,
    size,
    ctx: null as unknown as SceneContext,
    signature,
    losses: 0,
    host: null,
    handle: null,
    build: null,
    maxDpr: undefined,
    minDpr: undefined,
    awaitingFirstFrame: true,
    onReady: null,
    onFatal: null,
    setVeil: null,
    sizedOnce: false,
    parkTimer: null,
    destroyed: false,
  };

  const loop = new Loop({
    renderer,
    perf,
    render: () => {
      renderer.render(scene, rig.camera);
      if (rt.awaitingFirstFrame) {
        rt.awaitingFirstFrame = false;
        // Drivers compile pipelines asynchronously on the first draw;
        // without this the stall lands on the *next* frame's first GL
        // call and shows up in the perf ring as a multi-second frame.
        // Block here instead, inside the veiled warm-up frame that the
        // perf monitor already keeps out of p50 / p95.
        renderer.getContext().finish();
        rt.setVeil?.(null);
        rt.onReady?.();
        perf.maybePublish(performance.now(), true);
      }
    },
    overBudgetMs: DOWNGRADE_P95_MS,
    overBudgetWindowMs: DOWNGRADE_WINDOW_MS,
    onOverBudget: () => {
      if (rt.quality.tier === 'low') return;
      // The reflections stay: taking them away would compile every material
      // again, a stall of its own in the middle of a hand.
      rt.quality = {
        ...QUALITY_PROFILES[downgrade(rt.quality.tier)],
        envReflections: rt.quality.envReflections,
      };
      rt.ctx.quality = rt.quality;
      perf.quality = rt.quality.tier;
      syncQualityDataset(rt.quality.tier);
      renderer.shadowMap.enabled = rt.quality.shadowMapSize > 0;
      rig.parallaxEnabled = rt.quality.parallax && !reducedMotion;
      rt.handle?.setQuality?.(rt.quality);
      applySize(rt);
    },
    onInterval: isSoftwareRenderer(hints.glRenderer ?? '')
      ? undefined
      : (ms) => {
          // A canvas with a floor of its own is small, and wants every pixel.
          if (rt.minDpr !== undefined || !rt.host) return;
          const full = fullDpr(rt, window.devicePixelRatio);
          if (rt.resolution.frame(ms, full)) applySize(rt);
        },
  });
  rt.loop = loop;
  rig.onWake = () => loop.requestRender();
  rt.ctx = {
    renderer,
    scene,
    rig,
    loop,
    quality,
    reducedMotion,
    canvas,
    size,
    pooled: o.pooled,
    onDestroy: new Set(),
  };
  loop.add((dt, now) => {
    const live = rig.update(dt, now);
    // Additive (tutorial): the overlay gates its first card on a settled
    // preset — parallax excluded, so a moving pointer never holds it.
    publishCameraLive(!rig.presetSettled(), now);
    return live;
  });
  loop.add((dt, now) => rt.handle?.update?.(dt, now) ?? false);

  canvas.addEventListener('webglcontextlost', (e: Event) => {
    e.preventDefault();
    rt.loop.stop();
    if (!rt.host) {
      // Nobody is looking at a parked table: the next host builds its own.
      if (rt.parkTimer !== null) destroyRuntime(rt);
      return;
    }
    rt.losses++;
    if (rt.losses > MAX_CONTEXT_LOSSES) {
      rt.onFatal?.('WebGL context lost repeatedly');
      return;
    }
    rt.setVeil?.('restoring');
  });
  canvas.addEventListener('webglcontextrestored', () => {
    if (!rt.host || !rt.build) {
      // The browser revived the context of a runtime that is gone.
      releaseContext(rt);
      return;
    }
    disposeScene(rt);
    expectFirstFrame(rt);
    rt.sizedOnce = false;
    presize(rt);
    try {
      rt.handle = rt.build(rt.ctx);
    } catch (e) {
      const onFatal = rt.onFatal;
      rt.host = null;
      rt.build = null;
      rt.onReady = null;
      rt.onFatal = null;
      rt.setVeil = null;
      destroyRuntime(rt);
      onFatal?.(`Scene build failed: ${String(e)}`);
      return;
    }
    applySize(rt);
    rt.loop.start();
    rt.loop.requestRender();
  });
  return rt;
}

/** The next frame is a scene's first: it lifts the veil, and its warm-up
 *  stays out of the frame times that lower the quality. */
function expectFirstFrame(rt: Runtime): void {
  rt.perf.reset();
  rt.awaitingFirstFrame = true;
}

/** Give `ctx.size` and the rig's aspect the attached host's size ahead
 *  of the build (see the mount effect); `applySize` does the rest. A host
 *  that is not displayed measures 0 and keeps the last size. */
function presize(rt: Runtime): void {
  const host = rt.host;
  if (!host) return;
  const w = host.clientWidth || rt.size.width;
  const h = host.clientHeight || rt.size.height;
  rt.size.width = w;
  rt.size.height = h;
  rt.rig.setAspect(w / h);
}

/** Size the renderer to the attached host (no-op when nothing changed);
 *  the contract — including the synchronous redraw after a real resize —
 *  is `applyHostSize` (core/sizing.ts). */
function applySize(rt: Runtime): SizeOutcome | null {
  const host = rt.host;
  if (!host || rt.renderer.getContext().isContextLost()) return null;
  return applyHostSize(
    rt,
    host.clientWidth || rt.size.width,
    host.clientHeight || rt.size.height,
    window.devicePixelRatio || 1,
  );
}

/** Dispose the attached scene and whatever a subsystem parked in the runtime. */
function disposeScene(rt: Runtime): void {
  rt.handle?.dispose();
  rt.handle = null;
  for (const fn of rt.ctx.onDestroy) fn();
  rt.ctx.onDestroy.clear();
  rt.scene.clear();
}

/**
 * Give the context's graphics memory back. Garbage collection never does: the
 * face atlas outlives every renderer, and three's dispose listener on it holds
 * on to the context.
 */
function releaseContext(rt: Runtime): void {
  rt.renderer.getContext().getExtension('WEBGL_lose_context')?.loseContext();
}

function destroyRuntime(rt: Runtime): void {
  if (rt.destroyed) return;
  rt.destroyed = true;
  for (const [key, pooled] of POOL) if (pooled === rt) POOL.delete(key);
  if (rt.parkTimer !== null) clearTimeout(rt.parkTimer);
  rt.parkTimer = null;
  rt.loop.stop();
  disposeScene(rt);
  rt.perf.dispose();
  rt.renderer.dispose();
  releaseContext(rt);
  rt.canvas.remove();
}

export function SceneHost({
  build,
  initialCamera,
  clearColor = 0x0d1411,
  transparent = false,
  style,
  onReady,
  onFatal,
  rebuildKey,
  testID,
  maxDpr,
  minDpr,
  poolKey,
}: SceneHostProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const runtimeRef = useRef<Runtime | null>(null);
  const buildRef = useRef(build);
  buildRef.current = build;
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const onFatalRef = useRef(onFatal);
  onFatalRef.current = onFatal;
  const maxDprRef = useRef(maxDpr);
  maxDprRef.current = maxDpr;
  const minDprRef = useRef(minDpr);
  minDprRef.current = minDpr;
  const [veil, setVeil] = useState<'loading' | 'restoring' | null>('loading');
  const { m } = useI18n();
  const qualitySetting = useGame((s) => s.settings.quality);
  const animations = useGame((s) => s.settings.animations);

  // `build` / `onReady` / `onFatal` are read through refs so parents can
  // pass inline lambdas; `rebuildKey` is the explicit "tear down and
  // rebuild" signal (skin change etc.).
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const signature = `${qualitySetting}|${animations}|${transparent}|${clearColor}`;

    // Claim a parked runtime with this key (same renderer-level props,
    // not attached elsewhere); otherwise create one.
    let rt: Runtime | undefined;
    let key = poolKey;
    if (key) {
      const parked = POOL.get(key);
      if (parked) {
        if (parked.host !== null) {
          // Another host holds it — this mount runs unpooled.
          key = undefined;
        } else if (parked.signature !== signature) {
          destroyRuntime(parked);
        } else {
          rt = parked;
          if (rt.parkTimer !== null) clearTimeout(rt.parkTimer);
          rt.parkTimer = null;
          expectFirstFrame(rt);
          rt.sizedOnce = false;
        }
      }
    }
    if (!rt) {
      try {
        rt = createRuntime(signature, {
          transparent,
          clearColor,
          qualitySetting,
          animations,
          initialCamera,
          pooled: key !== undefined,
        });
      } catch (e) {
        onFatalRef.current?.(`WebGLRenderer failed: ${String(e)}`);
        return;
      }
      if (key) POOL.set(key, rt);
    }
    const runtime = rt;
    let disposed = false;

    runtimeRef.current = runtime;
    runtime.host = host;
    runtime.maxDpr = maxDprRef.current;
    runtime.minDpr = minDprRef.current;
    runtime.build = (ctx) => buildRef.current(ctx);
    runtime.onReady = () => {
      if (!disposed) onReadyRef.current?.();
    };
    runtime.onFatal = (reason) => {
      if (!disposed) onFatalRef.current?.(reason);
    };
    runtime.setVeil = (v) => {
      if (!disposed) setVeil(v);
    };
    // The canvas sits under the veil (React's only child of the host).
    host.prepend(runtime.canvas);

    // Size the runtime before the subsystem builds: a scene snaps its
    // camera to a preset derived from `ctx.size` at build, and a fresh
    // runtime (1 × 1) or a parked one (the previous host's size) would
    // otherwise snap to the wrong framing, then ease to the right one
    // when the first `applySize` lands — the table's opening dolly. The
    // full `applySize` below still runs (renderer size, dpr, `resize`).
    presize(runtime);
    try {
      runtime.handle = runtime.build(runtime.ctx);
    } catch (e) {
      if (runtimeRef.current === runtime) runtimeRef.current = null;
      runtime.host = null;
      runtime.build = null;
      runtime.onReady = null;
      runtime.onFatal = null;
      runtime.setVeil = null;
      destroyRuntime(runtime);
      onFatalRef.current?.(`Scene build failed: ${String(e)}`);
      return;
    }
    applySize(runtime);
    runtime.loop.requestRender();
    runtime.loop.start();
    ensurePoolLifecycleListeners();

    let pendingHiddenResize = false;
    // Set while another screen covers this one (`display: none` measures 0 × 0).
    // The scene keeps its size and pose, and nothing ticks or renders.
    let covered = false;
    const onResize = () => {
      if (isPageHidden()) {
        pendingHiddenResize = true;
        return;
      }
      pendingHiddenResize = false;
      if (host.clientWidth === 0 || host.clientHeight === 0) {
        runtime.loop.stop();
        if (!covered) runtime.handle?.covered?.();
        covered = true;
        return;
      }
      const outcome = applySize(runtime);
      // A lost context starts the loop itself once it is restored.
      if (!covered || outcome === null) return;
      covered = false;
      if (outcome === 'unchanged' && !runtime.awaitingFirstFrame) runtime.loop.renderNow();
      runtime.loop.start();
      runtime.loop.requestRender();
    };
    const onVisibilityChange = () => {
      if (!isPageHidden() && pendingHiddenResize) onResize();
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(host);
    window.addEventListener('resize', onResize);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }

    return () => {
      disposed = true;
      if (runtimeRef.current === runtime) runtimeRef.current = null;
      ro.disconnect();
      window.removeEventListener('resize', onResize);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      runtime.loop.stop();
      runtime.handle?.dispose();
      runtime.handle = null;
      runtime.host = null;
      runtime.build = null;
      runtime.onReady = null;
      runtime.onFatal = null;
      runtime.setVeil = null;
      if (
        key &&
        !isPageHidden() &&
        !runtime.destroyed &&
        !runtime.renderer.getContext().isContextLost()
      ) {
        // Park: keep the context, programs and whatever the subsystem
        // left in the scene; drop the stale perf snapshot so nothing
        // reads the previous host's numbers while nothing renders.
        runtime.canvas.remove();
        runtime.perf.dispose();
        if (runtime.parkTimer !== null) clearTimeout(runtime.parkTimer);
        runtime.parkTimer = setTimeout(() => destroyRuntime(runtime), POOL_PARK_MS);
      } else {
        destroyRuntime(runtime);
      }
    };
  }, [rebuildKey, qualitySetting, animations, transparent, clearColor, poolKey]);

  // Update DPR clamps in place when viewport orientation changes so rotating
  // a phone adjusts pixel ratio without tearing down and re-dealing the scene.
  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime || runtime.destroyed) return;
    if (runtime.maxDpr === maxDpr && runtime.minDpr === minDpr) return;
    runtime.maxDpr = maxDpr;
    runtime.minDpr = minDpr;
    // A covered host picks the new clamps up when it is shown again.
    if (runtime.host?.clientWidth) applySize(runtime);
  }, [maxDpr, minDpr]);

  return (
    <div
      ref={hostRef}
      data-testid={testID}
      style={{
        position: 'absolute',
        inset: 0,
        overflow: 'hidden',
        background: transparent ? 'transparent' : `#${clearColor.toString(16).padStart(6, '0')}`,
        ...style,
      }}
    >
      {veil ? (
        <div
          data-testid="scene-veil"
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'rgba(255,255,255,0.7)',
            fontFamily: 'system-ui, sans-serif',
            fontSize: 13,
            letterSpacing: 2,
            textTransform: 'uppercase',
            pointerEvents: 'none',
          }}
        >
          {veil === 'restoring' ? m.restoringTable : ''}
        </div>
      ) : null}
    </div>
  );
}
