import { Scene, Texture, type WebGLRenderTarget, type WebGLRenderer } from 'three';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { SceneContext } from '../core/SceneHost';
import { CameraRig } from '../core/camera';
import type { Loop } from '../core/loop';
import { QUALITY_PROFILES } from '../core/quality';
import { PreviewScene } from './PreviewScene';
import { PREVIEW_CAMERA } from './previewConfig';

const createdTargets: WebGLRenderTarget[] = [];

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  return {
    ...actual,
    PMREMGenerator: class {
      fromEquirectangular(): WebGLRenderTarget {
        const target = new actual.WebGLRenderTarget(16, 16);
        vi.spyOn(target, 'dispose');
        createdTargets.push(target);
        return target;
      }
      dispose(): void {}
    },
  };
});

vi.mock('../tiles/faceAtlas', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../tiles/faceAtlas')>();
  return {
    ...actual,
    buildFaceAtlas: () => ({ texture: new Texture() }),
  };
});

vi.mock('./textures', () => ({
  buildClothNormal: () => new Texture(),
  buildFeltVignette: () => new Texture(),
  buildWoodGrain: () => new Texture(),
}));

function stubCanvas2d(): void {
  const gradient = { addColorStop: vi.fn() };
  const ctx2d = {
    createLinearGradient: vi.fn(() => gradient),
    fillStyle: '',
    fillRect: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    fill: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx2d);
}

function makeContext(tier: 'low' | 'high'): SceneContext {
  const canvas = document.createElement('canvas');
  return {
    renderer: {} as unknown as WebGLRenderer,
    scene: new Scene(),
    rig: new CameraRig(PREVIEW_CAMERA, 1),
    loop: {
      requestRender: vi.fn(),
      renderNow: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
      add: vi.fn(() => () => {}),
    } as unknown as Loop,
    quality: QUALITY_PROFILES[tier],
    reducedMotion: true,
    canvas,
    size: { width: 400, height: 300 },
    pooled: false,
    onDestroy: new Set(),
  };
}

beforeEach(() => {
  createdTargets.length = 0;
  stubCanvas2d();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('PreviewScene PMREM disposal', () => {
  test('low tier disposes its own PMREM WebGLRenderTarget on PreviewScene.dispose()', () => {
    const ctx = makeContext('low');
    const preview = new PreviewScene(ctx, { felt: 'sage', tileBack: 'cream' });
    expect(createdTargets).toHaveLength(1);
    const target = createdTargets[0]!;
    expect(ctx.scene.environment).toBe(target.texture);
    expect(target.dispose).not.toHaveBeenCalled();

    preview.dispose();
    expect(target.dispose).toHaveBeenCalledTimes(1);
    expect(ctx.scene.environment).toBeNull();
  });

  test('high tier disposes the light rig PMREM WebGLRenderTarget on PreviewScene.dispose()', () => {
    const ctx = makeContext('high');
    const preview = new PreviewScene(ctx, { felt: 'jade', tileBack: 'blue' });
    expect(createdTargets).toHaveLength(1);
    const target = createdTargets[0]!;
    expect(ctx.scene.environment).toBe(target.texture);

    preview.dispose();
    expect(target.dispose).toHaveBeenCalledTimes(1);
    expect(ctx.scene.environment).toBeNull();
  });
});
