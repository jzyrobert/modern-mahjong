import {
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  PlaneGeometry,
  type Quaternion,
  ShaderMaterial,
  Vector3,
} from 'three';
import { TILE_D, TILE_H, TILE_W } from '../tiles/dimensions';

/**
 * Soft dark patches on the felt under the tiles that rest on it. The
 * key light's shadow map only darkens the side away from the light; the
 * lit side met the felt with no shading at all, so tiles looked as if
 * they floated. One instanced quad per tile, all in one draw call, with
 * the falloff computed in the shader (no texture).
 */

/** How far the shading reaches past a tile's foot, world units. */
export const CONTACT_REACH = 0.34;
/** Opacity at the tile's edge. */
export const CONTACT_STRENGTH = 0.62;
/** A tile raised this far off the felt casts no contact shade. */
export const CONTACT_LIFT = 0.45;
/** Above the felt plane, under the cue glow. */
const CONTACT_Y = 0.006;

export interface ContactPatch {
  /** Centre of the foot on the felt. */
  x: number;
  z: number;
  /** Unit direction of the foot's first side on the felt. */
  ux: number;
  uz: number;
  /** Half sizes along that side and across it. */
  halfU: number;
  halfV: number;
  /** 0..1, before `CONTACT_STRENGTH`. */
  strength: number;
}

const HALF = [TILE_W / 2, TILE_H / 2, TILE_D / 2] as const;
const _axes = [new Vector3(), new Vector3(), new Vector3()] as const;

/** Foot of a tile box on the felt plane (y = 0) and how firmly it touches. */
export function contactPatch(
  position: Vector3,
  quaternion: Quaternion,
  scale: number,
  out: ContactPatch,
): ContactPatch {
  _axes[0].set(1, 0, 0).applyQuaternion(quaternion);
  _axes[1].set(0, 1, 0).applyQuaternion(quaternion);
  _axes[2].set(0, 0, 1).applyQuaternion(quaternion);
  // The box stands on the face whose normal is nearest to vertical.
  let n = 0;
  let reach = 0;
  for (let i = 0; i < 3; i++) {
    const y = Math.abs(_axes[i]!.y);
    if (y > Math.abs(_axes[n]!.y)) n = i;
    reach += y * HALF[i]! * scale;
  }
  const up = _axes[n]!;
  const down = (up.y < 0 ? 1 : -1) * HALF[n]! * scale;
  const ui = n === 0 ? 1 : 0;
  const vi = n === 2 ? 1 : 2;
  const u = _axes[ui]!;
  const v = _axes[vi]!;
  const uLen = Math.hypot(u.x, u.z);
  const vLen = Math.hypot(v.x, v.z);
  out.x = position.x + up.x * down;
  out.z = position.z + up.z * down;
  out.ux = u.x / uLen;
  out.uz = u.z / uLen;
  out.halfU = HALF[ui]! * scale * uLen;
  out.halfV = HALF[vi]! * scale * vLen;
  const bottom = position.y - reach;
  const top = position.y + reach;
  // Fades as the tile lifts off, and as it sinks through the felt.
  const raised = 1 - Math.min(1, Math.max(0, bottom) / CONTACT_LIFT);
  const sunk = Math.min(1, Math.max(0, top / (2 * reach)));
  out.strength = raised * raised * sunk;
  return out;
}

const _m = new Matrix4();
const _next = new Float64Array(7);
const _patch: ContactPatch = { x: 0, z: 0, ux: 1, uz: 0, halfU: 0, halfV: 0, strength: 0 };

export class ContactShadows {
  readonly mesh: InstancedMesh;
  private readonly shape: InstancedBufferAttribute;
  private readonly prev: Float64Array;
  private changed = true;

  constructor(count: number) {
    const geo = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.shape = new InstancedBufferAttribute(new Float32Array(count * 3), 3);
    this.shape.setUsage(DynamicDrawUsage);
    geo.setAttribute('aContact', this.shape);
    const material = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
      vertexShader: `
        attribute vec3 aContact;
        varying vec2 vPos;
        varying vec3 vContact;
        void main() {
          vContact = aContact;
          vPos = position.xz * 2.0 * (aContact.xy + ${CONTACT_REACH.toFixed(3)});
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        varying vec2 vPos;
        varying vec3 vContact;
        void main() {
          float d = length(max(abs(vPos) - vContact.xy, 0.0));
          float k = clamp(1.0 - d / ${CONTACT_REACH.toFixed(3)}, 0.0, 1.0);
          gl_FragColor = vec4(0.0, 0.0, 0.0, k * k * vContact.z);
        }`,
    });
    this.mesh = new InstancedMesh(geo, material, count);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.mesh.name = 'contact-shadows';
    this.prev = new Float64Array(count * 7).fill(Number.NaN);
    for (let i = 0; i < count; i++) this.hide(i);
    this.commit();
  }

  hide(i: number): void {
    _patch.halfU = 0;
    _patch.halfV = 0;
    _patch.strength = 0;
    this.write(i, _patch);
  }

  set(i: number, position: Vector3, quaternion: Quaternion, scale: number): void {
    contactPatch(position, quaternion, scale, _patch);
    if (_patch.strength <= 0.004) this.hide(i);
    else this.write(i, _patch);
  }

  /** Upload what changed since the last call. */
  commit(): void {
    if (!this.changed) return;
    this.changed = false;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.shape.needsUpdate = true;
  }

  private write(i: number, p: ContactPatch): void {
    const on = p.strength > 0;
    _next.fill(0);
    if (on) {
      _next[0] = p.x;
      _next[1] = p.z;
      _next[2] = p.ux;
      _next[3] = p.uz;
      _next[4] = p.halfU;
      _next[5] = p.halfV;
      _next[6] = p.strength;
    }
    const at = i * 7;
    if (_next.every((v, k) => this.prev[at + k] === v)) return;
    this.prev.set(_next, at);
    this.changed = true;
    // A hidden patch collapses to a point: no fill.
    const su = on ? 2 * (p.halfU + CONTACT_REACH) : 0;
    const sv = on ? 2 * (p.halfV + CONTACT_REACH) : 0;
    _m.set(
      p.ux * su,
      0,
      -p.uz * sv,
      on ? p.x : 0,
      0,
      1,
      0,
      CONTACT_Y,
      p.uz * su,
      0,
      p.ux * sv,
      on ? p.z : 0,
      0,
      0,
      0,
      1,
    );
    this.mesh.setMatrixAt(i, _m);
    this.shape.setXYZ(i, p.halfU, p.halfV, p.strength * CONTACT_STRENGTH);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as ShaderMaterial).dispose();
    this.mesh.dispose();
  }
}
