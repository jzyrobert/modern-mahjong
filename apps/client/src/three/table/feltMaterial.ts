import {
  Color,
  type DirectionalLight,
  type Matrix4,
  MeshStandardMaterial,
  type Texture,
  Vector2,
} from 'three';
import type { QualityTier } from '../core/quality';

/**
 * The table's cloth: a standard material with two things of its own.
 *
 * - **Shadows that widen with distance** (Fernando's percentage-closer soft
 *   shadows). A tile's shadow is crisp at its foot and soft at its far end.
 *   The search for what casts it needs the depth itself, which the shadow
 *   map only compares; the colour half of the same target holds it, as long
 *   as every caster packs it there (`packedDepth`).
 * - **Sheen**: fibres standing on the cloth catch light at a low angle
 *   (Estevez and Kulla's "Charlie" lobe, for the key light alone).
 *
 * Both are driven by uniforms, so a change of quality compiles nothing.
 */

/** Width of a shadow's edge for each unit between the caster and the felt. */
export const PENUMBRA_PER_UNIT = 0.24;
/** Narrowest and widest edge (half width, world units). */
export const PENUMBRA_MIN = 0.045;
export const PENUMBRA_MAX = 0.42;
/**
 * A caster's foot lies in the felt's own plane. Counting this much below it
 * (world units along the light) keeps light from leaking in under the tile.
 * The felt casts nothing, so it can't shade itself.
 */
const FOOT_SLACK = 0.06;
/** Strength of the sheen. Much more and the felt turns pale. */
const SHEEN = 0.45;
const WHITE = new Color(1, 1, 1);

export interface FeltUniforms {
  /** Depth of the nearest caster, packed: the shadow map's colour texture. */
  uCasterDepth: { value: Texture | null };
  /** 1 for the widening shadow, 0 for the plain one. */
  uSoftShadow: { value: number };
  /** Change of shadow depth across the felt, per unit of shadow uv. */
  uPlaneSlope: { value: Vector2 };
  /** World units per unit of shadow uv, and per unit of shadow depth. */
  uShadowSpan: { value: Vector2 };
  uSheen: { value: Color };
}

export type FeltMaterial = MeshStandardMaterial & { feltUniforms: FeltUniforms };

/** How shadow depth changes across the plane y = 0, per unit of shadow uv. */
export function planeDepthSlope(shadowMatrix: Matrix4, out: Vector2): Vector2 {
  const e = shadowMatrix.elements;
  // uv and depth for a step along world x and along world z.
  const ux = e[0]!;
  const vx = e[1]!;
  const dx = e[2]!;
  const uz = e[8]!;
  const vz = e[9]!;
  const dz = e[10]!;
  const det = ux * vz - uz * vx;
  // The light is level with the felt: nothing sensible to say.
  if (Math.abs(det) < 1e-12) return out.set(0, 0);
  return out.set((dx * vz - dz * vx) / det, (dz * ux - dx * uz) / det);
}

/** Point the felt at the light's shadow map. Call before each draw. */
export function aimFeltShadow(mat: FeltMaterial, light: DirectionalLight): void {
  const u = mat.feltUniforms;
  const { shadow } = light;
  u.uCasterDepth.value = shadow.map?.texture ?? null;
  const cam = shadow.camera;
  u.uShadowSpan.value.set(cam.right - cam.left, cam.far - cam.near);
  planeDepthSlope(shadow.matrix, u.uPlaneSlope.value);
}

export function createFeltMaterial(maps: { shade: Texture; weave: Texture }): FeltMaterial {
  const uniforms: FeltUniforms = {
    uCasterDepth: { value: null },
    uSoftShadow: { value: 0 },
    uPlaneSlope: { value: new Vector2() },
    uShadowSpan: { value: new Vector2(1, 1) },
    uSheen: { value: new Color(0, 0, 0) },
  };
  const mat = new MeshStandardMaterial({
    roughness: 0.94,
    metalness: 0,
    map: maps.shade,
    normalMap: maps.weave,
  }) as FeltMaterial;
  mat.normalScale.set(0.55, 0.55);
  mat.feltUniforms = uniforms;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        #include <packing>
        uniform sampler2D uCasterDepth;
        uniform float uSoftShadow;
        uniform vec2 uPlaneSlope;
        uniform vec2 uShadowSpan;
        uniform vec3 uSheen;`,
      )
      .replace(
        '#include <shadowmap_pars_fragment>',
        `#include <shadowmap_pars_fragment>
        #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0 && defined(SHADOWMAP_TYPE_PCF)
          const int MJ_SEARCH = 6;
          const int MJ_FILTER = 8;
          float mjFeltShadow(
            sampler2DShadow map, vec2 size, float intensity, float bias, float radius, vec4 coord
          ) {
            if (uSoftShadow < 0.5) return getShadow(map, size, intensity, bias, radius, coord);
            vec3 at = coord.xyz / coord.w;
            if (any(lessThan(at.xy, vec2(0.0))) || any(greaterThan(at.xy, vec2(1.0)))) return 1.0;
            float phi = interleavedGradientNoise(gl_FragCoord.xy) * PI2;
            float slack = ${FOOT_SLACK.toFixed(3)} / uShadowSpan.y;
            // How far off is what shades this spot? Each read is compared with
            // the felt's own depth there, not with the depth here.
            float reach = ${PENUMBRA_MAX.toFixed(3)} / uShadowSpan.x;
            float found = 0.0;
            float gap = 0.0;
            for (int i = 0; i < MJ_SEARCH; i++) {
              vec2 off = vogelDiskSample(i, MJ_SEARCH, phi) * reach;
              ivec2 texel = ivec2(clamp(at.xy + off, 0.0, 0.9999) * size);
              float d = unpackRGBAToDepth(texelFetch(uCasterDepth, texel, 0));
              float behind = at.z + dot(uPlaneSlope, off) - d;
              if (behind > -slack) {
                found += 1.0;
                gap += max(behind, 0.0);
              }
            }
            // Most of the cloth has nothing near it and is done here.
            if (found < 0.5) return 1.0;
            float wide = clamp(
              gap / found * uShadowSpan.y * ${PENUMBRA_PER_UNIT.toFixed(3)},
              ${PENUMBRA_MIN.toFixed(3)},
              ${PENUMBRA_MAX.toFixed(3)}
            ) / uShadowSpan.x;
            float lit = 0.0;
            for (int i = 0; i < MJ_FILTER; i++) {
              vec2 off = vogelDiskSample(i, MJ_FILTER, phi) * wide;
              lit += texture(map, vec3(at.xy + off, at.z + dot(uPlaneSlope, off) + slack));
            }
            return mix(1.0, lit / float(MJ_FILTER), intensity);
          }
          #define getShadow(m, s, i, b, r, c) mjFeltShadow(m, s, i, b, r, c)
        #endif`,
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        #if NUM_DIR_LIGHTS == 1
        {
          // directLight still holds the key light, already in shadow where it is.
          vec3 h = normalize(directLight.direction + geometryViewDir);
          float nl = saturate(dot(geometryNormal, directLight.direction));
          float nv = clamp(dot(geometryNormal, geometryViewDir), 0.05, 1.0);
          // The pile is softer than the weave under it.
          float nh = saturate(dot(normalize(geometryNormal + nonPerturbedNormal), h));
          // Charlie with a roughness of 0.5: sin(theta) squared.
          float lobe = 4.0 * (1.0 - nh * nh) * RECIPROCAL_PI * 0.5;
          float seen = 1.0 / (4.0 * (nl + nv - nl * nv));
          reflectedLight.directSpecular += uSheen * directLight.color * (lobe * seen * nl);
          // The room's light grazes the fibres from everywhere.
          float graze = 1.0 - nv;
          reflectedLight.indirectDiffuse += uSheen * irradiance * (RECIPROCAL_PI * graze * graze * graze);
        }
        #endif`,
      );
  };
  mat.customProgramCacheKey = () => 'mahjong-felt-v1';
  return mat;
}

/** Colour of the sheen: the felt's own, paler, because the fibre tips are. */
export function setFeltSheen(mat: FeltMaterial, felt: Color): void {
  mat.feltUniforms.uSheen.value.copy(felt).lerp(WHITE, 0.06).multiplyScalar(SHEEN);
}

/**
 * Widening shadows cost a desktop chip about a twentieth of a frame. A phone
 * would pay the same for an edge too small to see. A uniform write, no
 * recompile.
 */
export function setFeltShadow(mat: FeltMaterial, tier: QualityTier): void {
  mat.feltUniforms.uSoftShadow.value = tier === 'high' ? 1 : 0;
}
