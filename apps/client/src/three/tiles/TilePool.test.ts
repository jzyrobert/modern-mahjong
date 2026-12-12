import { type InstancedBufferAttribute, Texture } from 'three';
import { describe, expect, test, vi } from 'vitest';
import { TilePool } from './TilePool';

vi.mock('./faceAtlas', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./faceAtlas')>();
  return {
    ...actual,
    buildFaceAtlas: () => ({ texture: new Texture() }),
  };
});

function attrVersion(pool: TilePool, name: string): number {
  return (pool.mesh.geometry.getAttribute(name) as InstancedBufferAttribute).version;
}

function bufferVersions(pool: TilePool) {
  return {
    matrix: pool.mesh.instanceMatrix.version,
    faceCell: attrVersion(pool, 'aFaceCell'),
    tint: attrVersion(pool, 'aTint'),
    highlight: attrVersion(pool, 'aHighlight'),
    backVariant: attrVersion(pool, 'aBackVariant'),
  };
}

describe('TilePool.commit', () => {
  test('skips all GPU buffer dirtying when idle or when poses are unchanged', () => {
    const pool = new TilePool('cream');
    const before = bufferVersions(pool);

    expect(pool.commit()).toBe(false);
    expect(bufferVersions(pool)).toEqual(before);

    pool.markDirty();
    expect(pool.commit()).toBe(false);
    expect(bufferVersions(pool)).toEqual(before);
  });

  test('only dirties the instance attributes that actually changed', () => {
    const pool = new TilePool('cream');
    const v0 = bufferVersions(pool);

    pool.pose(0).highlight = 0.5;
    pool.markDirty();
    expect(pool.commit()).toBe(true);
    const v1 = bufferVersions(pool);
    expect(v1).toEqual({
      ...v0,
      highlight: v0.highlight + 1,
    });

    pool.pose(0).visible = true;
    pool.pose(0).position.set(1, 2, 3);
    pool.markDirty();
    expect(pool.commit()).toBe(true);
    const v2 = bufferVersions(pool);
    expect(v2).toEqual({
      ...v1,
      matrix: v1.matrix + 1,
    });
  });
});
