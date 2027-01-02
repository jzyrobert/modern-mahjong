import {
  Color,
  DirectionalLight,
  MeshStandardMaterial,
  RGBADepthPacking,
  ShaderLib,
  Texture,
  Vector2,
  Vector3,
  type WebGLProgramParametersWithUniforms,
  type WebGLRenderer,
} from 'three';
import { describe, expect, test } from 'vitest';
import { createCasterDepthMaterial, createTileDepthMaterial } from '../tiles/materials';
import {
  aimFeltShadow,
  createFeltMaterial,
  planeDepthSlope,
  setFeltShadow,
  setFeltSheen,
} from './feltMaterial';

function keyLight(): DirectionalLight {
  const light = new DirectionalLight();
  light.position.set(6, 21, 8);
  const cam = light.shadow.camera;
  cam.left = cam.bottom = -14.5;
  cam.right = cam.top = 14.5;
  cam.near = 4;
  cam.far = 50;
  cam.updateProjectionMatrix();
  light.updateMatrixWorld();
  light.target.updateMatrixWorld();
  light.shadow.updateMatrices(light);
  return light;
}

const felt = () => createFeltMaterial({ shade: new Texture(), weave: new Texture() });

describe('felt material', () => {
  test('foretells the shadow depth of any other spot on the felt', () => {
    const { matrix } = keyLight().shadow;
    const slope = planeDepthSlope(matrix, new Vector2());
    const a = new Vector3(0, 0, 0).applyMatrix4(matrix);
    for (const [x, z] of [
      [3, 0],
      [0, -7],
      [-9, 11],
    ] as const) {
      const b = new Vector3(x, 0, z).applyMatrix4(matrix);
      const guess = a.z + slope.x * (b.x - a.x) + slope.y * (b.y - a.y);
      expect(guess).toBeCloseTo(b.z, 6);
    }
  });

  test('measures shadows in world units and follows a new shadow map', () => {
    const light = keyLight();
    const mat = felt();
    aimFeltShadow(mat, light);
    expect(mat.feltUniforms.uCasterDepth.value).toBeNull();
    expect(mat.feltUniforms.uShadowSpan.value.toArray()).toEqual([29, 46]);
    const texture = new Texture();
    light.shadow.map = { texture } as never;
    aimFeltShadow(mat, light);
    expect(mat.feltUniforms.uCasterDepth.value).toBe(texture);
  });

  test('widens shadows on the high tier alone, without a recompile', () => {
    const mat = felt();
    const { version } = mat;
    setFeltShadow(mat, 'high');
    expect(mat.feltUniforms.uSoftShadow.value).toBe(1);
    for (const tier of ['mid', 'low'] as const) {
      setFeltShadow(mat, tier);
      expect(mat.feltUniforms.uSoftShadow.value).toBe(0);
    }
    setFeltSheen(mat, new Color('#1d5c49'));
    expect(mat.version).toBe(version);
  });

  test('finds every place it hooks into in this version of three', () => {
    const shader = {
      uniforms: {},
      fragmentShader: ShaderLib.physical.fragmentShader,
    } as unknown as WebGLProgramParametersWithUniforms;
    felt().onBeforeCompile(shader, {} as WebGLRenderer);
    for (const part of [
      'uniform sampler2D uCasterDepth',
      '#define getShadow(',
      'uSheen * directLight.color',
    ]) {
      expect(shader.fragmentShader).toContain(part);
    }
    expect(felt()).toBeInstanceOf(MeshStandardMaterial);
  });

  test('every caster leaves its exact depth for the felt to read', () => {
    for (const mat of [createCasterDepthMaterial(), createTileDepthMaterial()]) {
      expect(mat.depthPacking).toBe(RGBADepthPacking);
    }
  });
});
