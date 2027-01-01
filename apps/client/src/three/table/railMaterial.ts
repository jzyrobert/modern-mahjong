import { MeshPhysicalMaterial, type Texture } from 'three';
import { railProfile } from './rail';

/**
 * The rail's wood. Everything is read from the one grain picture it already
 * had: dark grain lines lie lower and shine less than the lacquered wood
 * between them, the brass inlay is metal, and the two edges that sleeves and
 * hands rub are worn a little lighter and smoother.
 */

/** Where the two chamfered edges lie across the rail, in the texture's v. */
export function railEdges(): { inner: number; outer: number; half: number } {
  const profile = railProfile();
  const at = [0];
  for (let i = 1; i < profile.length; i++) {
    const a = profile[i - 1]!;
    const b = profile[i]!;
    at.push(at[i - 1]! + Math.hypot(b.d - a.d, b.y - a.y));
  }
  const total = at.at(-1)!;
  const mid = (i: number) => (at[i]! + at[i + 1]!) / 2 / total;
  return { inner: mid(1), outer: mid(3), half: (at[2]! - at[1]!) / 2 / total };
}

export function createRailMaterial(wood: Texture): MeshPhysicalMaterial {
  const mat = new MeshPhysicalMaterial({
    map: wood,
    roughness: 0.42,
    metalness: 0,
    clearcoat: 0.35,
    clearcoatRoughness: 0.3,
  });
  const { inner, outer, half } = railEdges();
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float woodLuma = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
        float brass = smoothstep(0.16, 0.34, woodLuma);
        // 0 in a grain line, 1 on the wood between.
        float grain = smoothstep(0.008, 0.045, woodLuma) * (1.0 - brass);
        // Wear comes and goes along the edge. Sines of the side's own
        // length, so it takes no second texture.
        float edgeAt = min(abs(vMapUv.y - ${inner.toFixed(4)}), abs(vMapUv.y - ${outer.toFixed(4)}));
        float along = vMapUv.x * 6.2831853;
        float patchy = 0.55 + 0.25 * sin(along * 1.3 + 0.7) + 0.2 * sin(along * 3.1 + 2.0);
        float wear = (1.0 - smoothstep(${(half * 0.6).toFixed(4)}, ${(half * 1.9).toFixed(4)}, edgeAt))
          * patchy;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.235, 0.115, 0.06), 0.42 * wear * (1.0 - brass));`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(0.58, 0.36, grain);
        roughnessFactor = mix(roughnessFactor, 0.3, max(brass, 0.6 * wear));`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
        metalnessFactor = 0.45 * brass;`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          // The grain picture as a height map (Mikkelsen's surface gradient,
          // as in three's own bump map, from values already at hand).
          vec2 dh = vec2(dFdx(grain), dFdy(grain)) * 0.16;
          vec3 sx = normalize(dFdx(-vViewPosition));
          vec3 sy = normalize(dFdy(-vViewPosition));
          vec3 r1 = cross(sy, normal);
          vec3 r2 = cross(normal, sx);
          float det = dot(sx, r1);
          normal = normalize(abs(det) * normal - sign(det) * (dh.x * r1 + dh.y * r2));
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'mahjong-rail-v1';
  return mat;
}
