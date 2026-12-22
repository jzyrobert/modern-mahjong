import type { Texture } from 'three';
import { buildFeltNormalMap, buildFeltShadeMap, buildWoodMap } from '../table/textures';

/**
 * Procedural canvas textures for the settings preview, delegating to
 * `table/textures.ts` at compact preview sizes (≤ 256²) so the preview
 * matches the live 3D table's felt and walnut rail without duplicating
 * procedural noise / grain pipelines. Callers own disposal.
 */

export function buildClothNormal(size = 256): Texture {
  return buildFeltNormalMap(size, 1.0);
}

export function buildFeltVignette(size = 256): Texture {
  return buildFeltShadeMap(size);
}

export function buildWoodGrain(width = 256, height = 128): Texture {
  return buildWoodMap(width, { height, inlay: false, anisotropy: 4 });
}
