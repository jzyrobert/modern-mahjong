import { Quaternion, Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import { TILE_D, TILE_H, TILE_W } from '../tiles/dimensions';
import { CONTACT_LIFT, type ContactPatch, ContactShadows, contactPatch } from './contactShadows';

const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const patch = (pos: Vector3, q = new Quaternion(), scale = 1): ContactPatch =>
  contactPatch(pos, q, scale, { x: 0, z: 0, ux: 0, uz: 0, halfU: 0, halfV: 0, strength: 0 });

describe('contactPatch', () => {
  test('a standing tile has a width by depth foot', () => {
    const p = patch(new Vector3(2, TILE_H / 2, 3));
    expect([p.x, p.z]).toEqual([2, 3]);
    expect(p.halfU).toBeCloseTo(TILE_W / 2);
    expect(p.halfV).toBeCloseTo(TILE_D / 2);
    expect(p.strength).toBeCloseTo(1);
  });

  test('a lying tile has a width by height foot, turned with the tile', () => {
    const q = new Quaternion()
      .setFromAxisAngle(Y, Math.PI / 2)
      .multiply(new Quaternion().setFromAxisAngle(X, -Math.PI / 2));
    const p = patch(new Vector3(0, TILE_D / 2, 0), q);
    expect(p.halfU).toBeCloseTo(TILE_W / 2);
    expect(p.halfV).toBeCloseTo(TILE_H / 2);
    expect(Math.abs(p.uz)).toBeCloseTo(1);
    expect(p.strength).toBeCloseTo(1);
  });

  test('a leaning tile keeps the patch under its foot', () => {
    const q = new Quaternion().setFromAxisAngle(X, -0.4);
    const p = patch(new Vector3(0, TILE_H / 2, 0), q);
    // The top leans away from the camera, so the foot is nearer than the centre.
    expect(p.z).toBeGreaterThan(0.2);
  });

  test('fades out as a tile lifts off or sinks through the felt', () => {
    const at = (y: number) => patch(new Vector3(0, y, 0)).strength;
    expect(at(TILE_H / 2 + CONTACT_LIFT / 2)).toBeCloseTo(0.25);
    expect(at(TILE_H / 2 + CONTACT_LIFT)).toBe(0);
    expect(at(0)).toBeCloseTo(0.5);
    expect(at(-TILE_H)).toBe(0);
  });
});

describe('ContactShadows', () => {
  test('uploads only when a patch changed', () => {
    const shadows = new ContactShadows(2);
    const version = () => shadows.mesh.instanceMatrix.version;
    const start = version();
    shadows.commit();
    expect(version()).toBe(start);
    const pos = new Vector3(1, TILE_H / 2, 1);
    shadows.set(0, pos, new Quaternion(), 1);
    shadows.commit();
    expect(version()).toBe(start + 1);
    shadows.set(0, pos, new Quaternion(), 1);
    shadows.hide(1);
    shadows.commit();
    expect(version()).toBe(start + 1);
  });
});
