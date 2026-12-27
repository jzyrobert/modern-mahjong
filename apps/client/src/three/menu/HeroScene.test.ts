import { InstancedMesh, Scene, Texture, type WebGLRenderer } from 'three';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { SceneContext } from '../core/SceneHost';
import { CameraRig } from '../core/camera';
import type { Loop } from '../core/loop';
import { QUALITY_PROFILES } from '../core/quality';
import { buildHeroScene } from './HeroScene';

vi.mock('../tiles/faceAtlas', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../tiles/faceAtlas')>();
  return {
    ...actual,
    buildFaceAtlas: () => ({ texture: new Texture() }),
  };
});

function stubCanvas2d(): void {
  const gradient = { addColorStop: vi.fn() };
  const ctx2d = {
    createLinearGradient: vi.fn(() => gradient),
    createRadialGradient: vi.fn(() => gradient),
    fillStyle: '',
    fillRect: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx2d);
}

beforeEach(() => {
  stubCanvas2d();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('HeroScene disposal', () => {
  test('calls InstancedMesh.dispose() on dice during HeroScene.dispose()', () => {
    const canvas = document.createElement('canvas');
    const scene = new Scene();
    const renderer = { shadowMap: { type: 0 } } as unknown as WebGLRenderer;
    const ctx: SceneContext = {
      renderer,
      scene,
      rig: new CameraRig({ position: [0, 5, 10], target: [0, 0, 0], fov: 35 }, 16 / 9),
      loop: {
        requestRender: vi.fn(),
        renderNow: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
        add: vi.fn(() => () => {}),
      } as unknown as Loop,
      quality: QUALITY_PROFILES.low,
      reducedMotion: true,
      canvas,
      size: { width: 800, height: 320 },
      pooled: false,
      onDestroy: new Set(),
    };

    const handle = buildHeroScene(ctx, { tileBack: 'cream' });
    const dice = scene.children.find((obj) => obj.name === 'dice');
    expect(dice).toBeInstanceOf(InstancedMesh);

    const disposeSpy = vi.spyOn(dice as InstancedMesh, 'dispose');
    handle.dispose();

    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(scene.children).not.toContain(dice);
  });
});
