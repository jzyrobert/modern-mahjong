import type { BufferGeometry } from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { TILE_D, TILE_H, TILE_RADIUS, TILE_SEGMENTS, TILE_W } from './dimensions';

export { TILE_D, TILE_H, TILE_RADIUS, TILE_SEGMENTS, TILE_W };

let cached: BufferGeometry | null = null;

export function tileGeometry(): BufferGeometry {
  if (cached) return cached;
  cached = new RoundedBoxGeometry(TILE_W, TILE_H, TILE_D, TILE_SEGMENTS, TILE_RADIUS);
  cached.computeBoundingSphere();
  return cached;
}
