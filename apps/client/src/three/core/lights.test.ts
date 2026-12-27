import { Scene, type WebGLRenderTarget, type WebGLRenderer } from 'three';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { buildLights, buildStudioEnv } from './lights';
import { QUALITY_PROFILES } from './quality';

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

const fakeRenderer = {} as unknown as WebGLRenderer;

beforeEach(() => {
  createdTargets.length = 0;
  stubCanvas2d();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('PMREM WebGLRenderTarget disposal', () => {
  test('buildStudioEnv().dispose() disposes the PMREM WebGLRenderTarget once', () => {
    const studioEnv = buildStudioEnv(fakeRenderer);
    expect(createdTargets).toHaveLength(1);
    const target = createdTargets[0]!;
    expect(studioEnv.texture).toBe(target.texture);
    expect(target.dispose).not.toHaveBeenCalled();

    studioEnv.dispose();
    studioEnv.dispose();
    expect(target.dispose).toHaveBeenCalledTimes(1);
  });

  test('buildLights().dispose() disposes the PMREM WebGLRenderTarget and clears scene.environment', () => {
    const scene = new Scene();
    const rig = buildLights(scene, fakeRenderer, QUALITY_PROFILES.high);
    expect(createdTargets).toHaveLength(1);
    const target = createdTargets[0]!;
    expect(rig.env).toBe(target.texture);
    expect(scene.environment).toBe(target.texture);

    rig.dispose();
    expect(target.dispose).toHaveBeenCalledTimes(1);
    expect(scene.environment).toBeNull();
  });

  test('buildLights() on low tier skips PMREM allocation and disposes cleanly', () => {
    const scene = new Scene();
    const rig = buildLights(scene, fakeRenderer, QUALITY_PROFILES.low);
    expect(createdTargets).toHaveLength(0);
    expect(rig.env).toBeNull();
    expect(scene.environment).toBeNull();

    rig.dispose();
    expect(scene.environment).toBeNull();
  });
});
