import { describe, expect, test } from 'vitest';
import {
  getClaimTile,
  getRiverInterior,
  getSoftKeepOuts,
  publishClaimTile,
  publishRiverInterior,
  publishSoftKeepOuts,
  riverInteriorVersion,
  softKeepOutsVersion,
  subscribeClaimTile,
  subscribeRiverInterior,
  subscribeSoftKeepOuts,
} from './sceneRects';

describe('sceneRects: river interior', () => {
  test('publishes a copy, bumps the version and notifies once per accepted write', () => {
    let calls = 0;
    const off = subscribeRiverInterior(() => calls++);
    const v0 = riverInteriorVersion();
    const b = { left: 10, top: 20, right: 300, bottom: 400 };
    publishRiverInterior(b);
    expect(getRiverInterior()).toEqual(b);
    expect(getRiverInterior()).not.toBe(b);
    expect(riverInteriorVersion()).toBe(v0 + 1);
    expect(calls).toBe(1);
    // Sub-half-pixel jitter from the camera settling is a no-op.
    publishRiverInterior({ left: 10.2, top: 20.1, right: 299.8, bottom: 400.3 });
    expect(riverInteriorVersion()).toBe(v0 + 1);
    expect(calls).toBe(1);
    publishRiverInterior({ left: 10, top: 20, right: 300, bottom: 420 });
    expect(riverInteriorVersion()).toBe(v0 + 2);
    expect(calls).toBe(2);
    publishRiverInterior(null);
    expect(getRiverInterior()).toBeNull();
    expect(calls).toBe(3);
    publishRiverInterior(null);
    expect(calls).toBe(3);
    off();
    publishRiverInterior(b);
    expect(calls).toBe(3);
    publishRiverInterior(null);
  });

  test('publishes the claimed tile until its claim window closes', () => {
    let calls = 0;
    const off = subscribeClaimTile(() => calls++);
    const tile = { left: 376, top: 135, right: 411, bottom: 157 };
    publishClaimTile(tile);
    const held = getClaimTile();
    expect(held).toEqual(tile);
    publishClaimTile({ ...tile, left: 376.2 });
    expect(getClaimTile()).toBe(held);
    expect(calls).toBe(1);
    publishClaimTile(null);
    expect(getClaimTile()).toBeNull();
    expect(calls).toBe(2);
    off();
  });

  test('publishes desktop soft keep-outs with stable snapshot reference and sub-pixel dedup', () => {
    let calls = 0;
    const off = subscribeSoftKeepOuts(() => calls++);
    const v0 = softKeepOutsVersion();
    const rects = [
      { left: 320, top: 560, right: 640, bottom: 610 },
      { left: 450, top: 520, right: 486, bottom: 556 },
    ];
    publishSoftKeepOuts(rects);
    const snap1 = getSoftKeepOuts();
    expect(snap1).toEqual(rects);
    expect(softKeepOutsVersion()).toBe(v0 + 1);
    expect(calls).toBe(1);

    // Sub-half-pixel jitter is a no-op and preserves array identity for useSyncExternalStore.
    publishSoftKeepOuts([
      { left: 320.2, top: 560.1, right: 639.9, bottom: 610.2 },
      { left: 450.1, top: 520.2, right: 486.1, bottom: 556.0 },
    ]);
    expect(getSoftKeepOuts()).toBe(snap1);
    expect(calls).toBe(1);

    publishSoftKeepOuts([]);
    expect(getSoftKeepOuts()).toEqual([]);
    expect(calls).toBe(2);
    off();
  });
});
