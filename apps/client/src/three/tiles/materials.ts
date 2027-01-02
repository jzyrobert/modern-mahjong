import {
  Color,
  MeshDepthMaterial,
  MeshPhysicalMaterial,
  RGBADepthPacking,
  type Texture,
  Vector2,
} from 'three';
import type { FeltSkin, TileBackSkin } from '../../state/game';
import { FELT_SKINS, TILE_BACK_SKINS } from '../../ui/match/skins';
import { TILE_D } from './dimensions';
import { CELL_SCALE } from './faceAtlas';

/**
 * Tile body material — one MeshPhysicalMaterial for the whole
 * InstancedMesh, with `onBeforeCompile` injecting:
 *   - `aFaceCell` (vec2, instanced): atlas cell offset for this tile.
 *   - `aTint` (vec3, instanced): multiplier for dimming / seat tint.
 *   - `aHighlight` (float, instanced): 0..1 gold emissive rim.
 * The +Z face samples the atlas; −Z shows the tile-back skin; the
 * four sides use the bone-ivory body colour. No per-tile materials,
 * no material switching → one draw call for up to 136 tiles.
 */
export interface TileMaterialUniforms {
  uAtlas: { value: Texture };
  uCellScale: { value: Vector2 };
  uBodyColor: { value: Color };
  uBackColor: { value: Color };
  uBackColor2: { value: Color };
  uHighlightColor: { value: Color };
  /**
   * Absolute roughness of the printed back. Defaults to the body
   * roughness until a caller opts in (see `setTileBackFinish`). The back
   * keeps the body's clearcoat and sheen, which the skin colours and
   * preview lights are tuned against.
   */
  uBackRoughness: { value: number };
  /**
   * Second back colour, selected per instance by `aBackVariant` (1):
   * the shade the table marks its dead-wall stacks with — the *only*
   * marker the dead wall carries. Derived from the skin
   * (`deadBackColors`): the same hue a step darker, so the block reads
   * as a shaded segment of the *same* set — round-3 critique: an
   * independent ivory-tan read as mixed tile sets; round-4: a gold
   * inlay band along the stacks' inner edge read as a rendering defect
   * ("extra yellow stripes"), so the shade alone does the job.
   */
  uDeadBack: { value: Color };
  uDeadBack2: { value: Color };
  /**
   * How much of the back skin's top→bottom gradient the −Z face shows:
   * 1 (default) runs the full swatch range; smaller values compress it
   * about the mid-tone so the light end stays a colour. See
   * `setTileBackGradient` — the table sets 0.55 because a wall stack's
   * near-white light end merged with the ivory edge highlight and the
   * stack's top face read as sitting lower than its darker dead-wall
   * neighbours (round-4 #5).
   */
  uBackGradAmount: { value: number };
  /**
   * Carved glyphs. A real tile's face is engraved and the paint sits in
   * the groove, so the ink's edge catches the light on one side and
   * shades on the other. The fragment stage reads the atlas' ink mask
   * as a height map — finite differences `uAtlasTexel × INLAY_STEP`
   * apart — and tilts the shading normal (and the clearcoat's) by
   * `uInlayDepth` × that gradient along the face's tangents, on the
   * ivory side of the edge only (the paint in the groove lies flat and
   * keeps its colour). The step is at least ~0.6 screen px wide and
   * the relief fades out on faces narrower than `INLAY_FADE_PX` device
   * px (`INLAY_FULL_PX` for the full depth), so river tiles do not read
   * edge noise and the 48 px desktop hand keeps its printed rings; up
   * close (the held phone hand, the tile sheet) the strokes read as cut
   * into the face (round-5 ask: "a small 3d inlay effect … as real
   * tiles are carved").
   */
  uAtlasTexel: { value: Vector2 };
  uInlayDepth: { value: number };
  /**
   * Light the cloth throws back onto the tiles standing on it: the felt
   * colour × its strength, in linear space. Black (the default) leaves a
   * scene without a felt at y = 0 alone. See `setTileFeltBounce`.
   */
  uFeltBounce: { value: Color };
}

/**
 * Thickness of the coloured back layer. A real tile is two slabs, a
 * coloured back joined to an ivory face, and the joint shows on all four
 * sides.
 */
export const BACK_LAYER = 0.2;
/** Share of the felt colour a tile's foot picks up. */
export const FELT_BOUNCE = 0.5;

/** Half-width of the ink height-map's finite difference, atlas texels. */
export const INLAY_STEP = 3.0;
/** Normal tilt per unit of ink gradient — see `TileMaterialUniforms.uInlayDepth`. */
export const INLAY_DEPTH = 1.65;
/**
 * Face width (device px) under which the carved relief is off, and from
 * which it runs at full depth. The relief is a finite difference over a
 * ≥ 3-texel / ≥ 0.6 px step of the ink mask, so a glyph feature has to
 * be several device px wide before its edges are a slope rather than a
 * texel flip: at the desktop hand's 48 px (dpr 1) the 5–6 px pin rings
 * came out as speckle inside the ring and a ragged outer edge (round-5
 * critic: ink px 365 → 445 on the same face, the ivory unchanged). The
 * old fade (~32–51 px, derived from atlas texels per pixel) left that
 * face at ~0.7 of the depth; measured in face px it is independent of
 * the atlas scale, off at ≤ 56 px and full from 76 px — the phone's
 * held hand (105 px at dpr 2.625, 80 at dpr 2) keeps the carve, every
 * river (≤ 40 px) stays exactly as it was.
 */
export const INLAY_FADE_PX = 56;
export const INLAY_FULL_PX = 76;

/** Body roughness shared by the tile faces and, by default, the back. */
export const TILE_BODY_ROUGHNESS = 0.52; // see the material note below on the satin finish

export function tileBackColors(skin: TileBackSkin): { top: Color; bottom: Color } {
  const s = TILE_BACK_SKINS[skin];
  return { top: new Color(s.top), bottom: new Color(s.bottom) };
}

/**
 * Dead-wall back shade for a skin: same hue, lightness × 0.52,
 * saturation × 0.9 — unmistakably darker beside the live stacks under
 * the same key light, never a different colour. Round-4: this shade is
 * the dead wall's only marker (the gold inlay band is gone), so it
 * stepped down from × 0.68 / × 0.8 — on the desktop near wall the
 * dead tops measured 0.85 of the live tops' luminance, a step the eye
 * had to hunt for; the deeper shade keeps the hue and the gradient.
 */
export function deadBackColors(skin: TileBackSkin): { top: Color; bottom: Color } {
  const back = tileBackColors(skin);
  const shade = (c: Color) => {
    const hsl = { h: 0, s: 0, l: 0 };
    c.getHSL(hsl);
    return new Color().setHSL(hsl.h, Math.min(1, hsl.s * 0.9), hsl.l * 0.52);
  };
  return { top: shade(back.top), bottom: shade(back.bottom) };
}

export function feltColors(skin: FeltSkin): { top: Color; bottom: Color } {
  const s = FELT_SKINS[skin];
  return { top: new Color(s.top), bottom: new Color(s.bottom) };
}

/** One texel of the face atlas in UV units (the relief's sampling step). */
function atlasTexel(atlas: Texture): Vector2 {
  const img = atlas.image as { width?: number; height?: number } | undefined;
  const w = img?.width && img.width > 0 ? img.width : 256 * 7;
  const h = img?.height && img.height > 0 ? img.height : 352 * 5;
  return new Vector2(1 / w, 1 / h);
}

export function createTileMaterial(
  atlas: Texture,
  backSkin: TileBackSkin,
): MeshPhysicalMaterial & { tileUniforms: TileMaterialUniforms } {
  const back = tileBackColors(backSkin);
  const dead = deadBackColors(backSkin);
  const uniforms: TileMaterialUniforms = {
    uAtlas: { value: atlas },
    uCellScale: { value: new Vector2(CELL_SCALE[0], CELL_SCALE[1]) },
    uBodyColor: { value: new Color('#ede4cf') },
    uBackColor: { value: back.top },
    uBackColor2: { value: back.bottom },
    // A saturated lacquer gold: the cue rim must read *gold* on an
    // ivory face under the bright key + ACES, not a whiter white.
    uHighlightColor: { value: new Color('#f3b74a') },
    uBackRoughness: { value: TILE_BODY_ROUGHNESS },
    uDeadBack: { value: dead.top },
    uDeadBack2: { value: dead.bottom },
    uBackGradAmount: { value: 1 },
    uAtlasTexel: { value: atlasTexel(atlas) },
    uInlayDepth: { value: INLAY_DEPTH },
    uFeltBounce: { value: new Color(0, 0, 0) },
  };
  const mat = new MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: TILE_BODY_ROUGHNESS,
    metalness: 0.0,
    // Satin ivory, matte ink, polished bevels: the fragment shader
    // scales these down on the flat +Z face and removes every reflection
    // over the ink, so the key light can't wash out the held hand.
    clearcoat: 0.45,
    clearcoatRoughness: 0.35,
    sheen: 0.12,
    sheenColor: new Color('#fff6e4'),
  }) as MeshPhysicalMaterial & { tileUniforms: TileMaterialUniforms };
  mat.defines = { ...(mat.defines ?? {}), USE_UV: '' };
  mat.tileUniforms = uniforms;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec2 aFaceCell;
        attribute vec3 aTint;
        attribute float aHighlight;
        attribute float aBackVariant;
        uniform vec2 uCellScale;
        varying vec2 vAtlasUv;
        varying vec3 vTint;
        varying float vHighlight;
        varying float vFace;
        varying float vBack;
        varying float vBackGrad;
        varying float vBackCell;
        varying float vBackVariant;
        varying vec3 vTanV;
        varying vec3 vBitV;
        varying float vSlabZ;
        varying float vFeltY;
        varying float vWorldUp;
        varying float vBevel;`,
      )
      .replace(
        '#include <defaultnormal_vertex>',
        `#include <defaultnormal_vertex>
        // Face tangents (object +X / +Y) in view space, for the carved-
        // glyph relief: the same transform the normal takes.
        #ifdef USE_INSTANCING
          mat3 mjIm = mat3(instanceMatrix);
          vTanV = normalize(normalMatrix * (mjIm * vec3(1.0, 0.0, 0.0)));
          vBitV = normalize(normalMatrix * (mjIm * vec3(0.0, 1.0, 0.0)));
        #else
          vTanV = normalize(normalMatrix * vec3(1.0, 0.0, 0.0));
          vBitV = normalize(normalMatrix * vec3(0.0, 1.0, 0.0));
        #endif`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
        vFace = step(0.92, objectNormal.z);
        vBack = step(0.92, -objectNormal.z);
        vBackGrad = clamp(position.y / 1.36 + 0.5, 0.0, 1.0);
        vSlabZ = position.z;
        // 0 on the six flat sides, 1 along the middle of a rounded edge.
        vec3 mjAbsN = abs(objectNormal);
        vBevel = smoothstep(0.01, 0.26, 1.0 - max(mjAbsN.x, max(mjAbsN.y, mjAbsN.z)));
        // A negative cell offset is the "show the back on +Z" sentinel
        // (TilePool writes it for BACK_CELL poses) — the fragment stage
        // swaps the atlas sample for the skin gradient.
        vBackCell = step(aFaceCell.x, -0.5);
        vAtlasUv = uv * uCellScale + max(aFaceCell, vec2(0.0));
        vTint = aTint;
        vHighlight = aHighlight;
        vBackVariant = aBackVariant;
        // Height above the felt (y = 0) and how far the surface faces up.
        vec4 mjWorld = vec4(position, 1.0);
        vec3 mjWorldN = objectNormal;
        #ifdef USE_INSTANCING
          mjWorld = instanceMatrix * mjWorld;
          mjWorldN = mat3(instanceMatrix) * mjWorldN;
        #endif
        vFeltY = (modelMatrix * mjWorld).y;
        vWorldUp = normalize(mat3(modelMatrix) * mjWorldN + vec3(0.0, 1e-6, 0.0)).y;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uAtlas;
        uniform vec3 uBodyColor;
        uniform vec3 uBackColor;
        uniform vec3 uBackColor2;
        uniform vec3 uHighlightColor;
        uniform float uBackRoughness;
        uniform float uBackGradAmount;
        uniform vec3 uDeadBack;
        uniform vec3 uDeadBack2;
        uniform vec2 uAtlasTexel;
        uniform float uInlayDepth;
        uniform vec2 uCellScale;
        uniform vec3 uFeltBounce;
        varying vec3 vTanV;
        varying vec3 vBitV;
        varying float vSlabZ;
        varying float vFeltY;
        varying float vWorldUp;
        varying float vBevel;
        // Ink coverage at an atlas texel — the carved face's depth map.
        // Sampled a shade blurrier than the face itself (+0.35 LOD) so
        // the gradient is taken across a smoothed edge, never a texel.
        float mjInk(vec2 uv) {
          vec3 c = texture2D(uAtlas, uv, 0.35).rgb;
          return 1.0 - smoothstep(0.3, 0.6, dot(c, vec3(0.299, 0.587, 0.114)));
        }
        varying vec2 vAtlasUv;
        varying vec3 vTint;
        varying float vHighlight;
        varying float vFace;
        varying float vBack;
        varying float vBackGrad;
        varying float vBackCell;
        varying float vBackVariant;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // Slight negative LOD bias: minified river glyphs pick the
        // sharper mip (anisotropic filtering keeps it from shimmering).
        vec4 faceTexel = texture2D(uAtlas, vAtlasUv, -0.35);
        // Every selector below is a per-vertex step / clamp interpolated
        // across the triangle. At a silhouette pixel MSAA shades the
        // fragment at the pixel centre, which can lie *outside* the
        // triangle, so the varyings arrive extrapolated past [0, 1].
        // Unclamped, mix(uBackColor2, uBackColor, grad) overshot along
        // the skin's gradient and painted a 1 px hairline of the wrong
        // hue along the far edge of every wall top (violet on the blue
        // skin, green on plum). Clamp before use.
        float vFaceC = clamp(vFace, 0.0, 1.0);
        float vBackC = clamp(vBack, 0.0, 1.0);
        float backGrad = mix(0.5, clamp(vBackGrad, 0.0, 1.0), uBackGradAmount);
        vec3 backCol = mix(
          mix(uBackColor2, uBackColor, backGrad),
          mix(uDeadBack2, uDeadBack, backGrad),
          vBackVariant
        );
        // Faint inset border on the back so face-down tiles read as
        // separate pieces in a wall / opponent row.
        vec2 edge = abs(vUv - 0.5) * 2.0;
        float rim = smoothstep(0.86, 0.97, max(edge.x, edge.y));
        float backFace = max(vBackC, vFaceC * vBackCell);
        backCol *= 1.0 - 0.26 * rim * backFace;
        // The coloured slab behind the ivory one. On the +Z sentinel the
        // printed back is the +Z side, so the slab is measured from there.
        float slab = mix(vSlabZ, -vSlabZ, vBackCell) - ${(BACK_LAYER - TILE_D / 2).toFixed(4)};
        float slabPx = max(fwidth(vSlabZ), 1e-5);
        float backSlab = 1.0 - smoothstep(-0.5 * slabPx, 0.5 * slabPx, slab);
        // The joint: a hairline that fades out before it turns to noise.
        float seam = (1.0 - smoothstep(0.008, 0.008 + slabPx, abs(slab)))
          * clamp(0.02 / slabPx, 0.0, 1.0);
        // Any printed-back pixel — the true −Z face or the +Z sentinel
        // (a concealed rack seen from the user's seat) — also takes the
        // back finish below, so a blue rack never wears the ivory gloss.
        float showBack = max(backFace, backSlab);
        vec3 body = mix(uBodyColor, backCol, showBack) * (1.0 - 0.3 * seam);
        float showFace = vFaceC * (1.0 - vBackCell);
        diffuseColor.rgb = mix(body, faceTexel.rgb, showFace) * vTint;
        // Cue glow: warm the albedo toward gold as well as adding
        // emissive so blue / plum backs read gold, not washed-out white.
        // On a face the warming is masked by the texel's luminance so
        // only the ivory body takes the gold: printed ink — black
        // numerals, the red 萬, green bamboo — keeps its own colour and
        // a spotlit hand stays legible (glyph contrast ≥ 4.5:1 at the
        // top of the tutorial breath instead of ~1.4:1).
        float faceLuma = dot(faceTexel.rgb, vec3(0.299, 0.587, 0.114));
        float inkMask = mix(1.0, smoothstep(0.3, 0.6, faceLuma), showFace);
        // Glow band along the face's edge — where the emissive gold read
        // comes from on a lit face, instead of a flat wash over the ink.
        float glowRim = smoothstep(0.72, 0.97, max(edge.x, edge.y));
        diffuseColor.rgb = mix(diffuseColor.rgb, uHighlightColor, vHighlight * 0.7 * inkMask);
        // …and the ink itself deepens a little under the light, so the
        // lit face gains contrast (red 萬 ≥ 5:1 against the ivory) the
        // way a printed glyph does under a lamp, rather than flattening.
        diffuseColor.rgb *= 1.0 - 0.4 * vHighlight * (1.0 - inkMask);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        // Carved glyphs: tilt the normal down into the groove along the
        // ink mask's gradient (paint sits below the ivory surface, so
        // the height falls where the ink rises).
        if (showFace > 0.5) {
          // Footprint-aware: difference across at least ~0.6 screen px
          // so a river tile at four texels per pixel does not read
          // sub-pixel edge noise, and fade the relief out on faces
          // narrower than INLAY_FADE_PX device px (the printed face's
          // UV extent is one atlas cell, so the cell's UV size over the
          // per-pixel UV footprint is the face's size on screen —
          // independent of the atlas raster scale).
          vec2 fw = max(fwidth(vAtlasUv), vec2(1e-7));
          vec2 stepUv = max(uAtlasTexel * ${INLAY_STEP.toFixed(3)}, fw * 0.6);
          float facePx = min(uCellScale.x / fw.x, uCellScale.y / fw.y);
          // Only the ivory side of the edge is a groove wall: the paint
          // in the groove lies flat and keeps its colour (round-5 critic:
          // shading the ink side turned green and red ink black-rimmed).
          float relief = uInlayDepth * inkMask
            * smoothstep(${INLAY_FADE_PX.toFixed(1)}, ${INLAY_FULL_PX.toFixed(1)}, facePx);
          // No discard is big enough to show it, so a full table must not
          // pay for the four reads.
          if (relief > 0.0) {
            vec2 du = vec2(stepUv.x, 0.0);
            vec2 dv = vec2(0.0, stepUv.y);
            float gx = mjInk(vAtlasUv + du) - mjInk(vAtlasUv - du);
            float gy = mjInk(vAtlasUv + dv) - mjInk(vAtlasUv - dv);
            normal = normalize(normal + (vTanV * gx + vBitV * gy) * relief);
          }
        }`,
      )
      .replace(
        '#include <clearcoat_normal_fragment_begin>',
        `#ifdef USE_CLEARCOAT
          // The lacquer follows the carving too.
          vec3 clearcoatNormal = normal;
        #endif`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, uBackRoughness, showBack);
        // Polished where fingers hold it. A tile's own place and nothing else
        // decides this: a finish that told tiles apart would mark the backs.
        roughnessFactor -= 0.14 * clamp(vBevel, 0.0, 1.0)
          + 0.07 * (1.0 - smoothstep(0.1, 0.95, length(edge)));`,
      )
      .replace(
        '#include <lights_physical_fragment>',
        `#include <lights_physical_fragment>
        // Chunks are still unexpanded in onBeforeCompile, so scale the
        // material here instead of replacing lines inside the chunk.
        // Printed ink is matte (inkMask 0): any reflection over dark
        // paint reads as haze. Ivory keeps a satin coat, bevels and
        // backs the full one.
        material.specularColor *= inkMask;
        material.specularColorBlended *= inkMask;
        material.specularF90 *= inkMask;
        #ifdef USE_CLEARCOAT
          material.clearcoat *= inkMask * mix(1.0, 0.25, showFace);
        #endif
        #ifdef USE_SHEEN
          material.sheenColor *= inkMask;
        #endif`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        // Backs / sides: flat gold emissive. Faces: a rim glow plus a
        // gentle lift on the ivory body only (masked off the ink).
        float glowAmt = mix(0.55, 0.2 * inkMask + 0.5 * glowRim, showFace);
        totalEmissiveRadiance += uHighlightColor * vHighlight * glowAmt;
        // Ivory lets a little light through where it is thin: a warm glow in
        // the rounded edges and the last of the face beside them.
        float thin = max(clamp(vBevel, 0.0, 1.0), 0.35 * showFace * smoothstep(0.8, 1.0, max(edge.x, edge.y)));
        totalEmissiveRadiance += vec3(0.115, 0.078, 0.042) * thin * inkMask * (1.0 - showBack)
          * vTint * (0.6 + 0.4 * clamp(vWorldUp, -1.0, 1.0));
        // Felt bounce: strongest at the foot and on surfaces that face
        // down or sideways. The printed face keeps its neutral ivory.
        float nearFelt = exp(-max(vFeltY, 0.0) * 2.6);
        float facesFelt = 0.5 - 0.5 * clamp(vWorldUp, -1.0, 1.0);
        totalEmissiveRadiance += uFeltBounce * diffuseColor.rgb
          * nearFelt * facesFelt * (1.0 - showFace);`,
      );
  };
  // Distinct cache key so three doesn't share the program with a stock
  // MeshPhysicalMaterial.
  mat.customProgramCacheKey = () => 'mahjong-tile-v18';
  return mat;
}

export function setTileBackSkin(
  mat: MeshPhysicalMaterial & { tileUniforms: TileMaterialUniforms },
  skin: TileBackSkin,
): void {
  const back = tileBackColors(skin);
  const dead = deadBackColors(skin);
  mat.tileUniforms.uBackColor.value.copy(back.top);
  mat.tileUniforms.uBackColor2.value.copy(back.bottom);
  mat.tileUniforms.uDeadBack.value.copy(dead.top);
  mat.tileUniforms.uDeadBack2.value.copy(dead.bottom);
}

/**
 * Rougher finish for the tile back (−Z face). `roughness` is absolute.
 * A uniform write, no recompile.
 */
export function setTileBackFinish(
  mat: MeshPhysicalMaterial & { tileUniforms: TileMaterialUniforms },
  finish: { roughness: number },
): void {
  mat.tileUniforms.uBackRoughness.value = finish.roughness;
}

/** Light the tiles' feet with the felt they stand on. A uniform write. */
export function setTileFeltBounce(
  mat: MeshPhysicalMaterial & { tileUniforms: TileMaterialUniforms },
  felt: FeltSkin,
): void {
  mat.tileUniforms.uFeltBounce.value.copy(feltColors(felt).top).multiplyScalar(FELT_BOUNCE);
}

/**
 * Compress the back gradient (see `TileMaterialUniforms.uBackGradAmount`).
 * Additive: stock materials keep the full range until a caller opts in.
 */
export function setTileBackGradient(
  mat: MeshPhysicalMaterial & { tileUniforms: TileMaterialUniforms },
  amount: number,
): void {
  mat.tileUniforms.uBackGradAmount.value = Math.min(1, Math.max(0, amount));
}

/**
 * Shadow pass that also leaves the exact depth in the map's colour half,
 * where the felt reads how far off a caster is (`table/feltMaterial.ts`).
 * three's own writes a rough grey there, so every caster over a felt needs
 * this one.
 */
export function createCasterDepthMaterial(): MeshDepthMaterial {
  return new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
}

/**
 * Shadow-pass material for the tile pool, with one instanced switch:
 * `aShadowCast` (float, 1 casts / 0 does not). A tile is dropped from the
 * casters by pushing its vertices outside clip space — the pool is one
 * InstancedMesh, so nothing else can exclude a single instance. The
 * table uses it for tiles sinking through the felt (the portrait river
 * zoom's `vanish` / `rise`): while a caster straddles the receiving
 * plane its top face lies within the shadow bias of the felt and the
 * felt speckles light where the two depths tie (round-5 critic: "faint
 * light speckles where the left wall's stacks cross the felt"), so the
 * table stops the cast once the top is within `SHADOW_CAST_FLOOR` of
 * the felt (`TableScene`). Same depth packing as three's own shadow
 * material, so the program count does not change (the instanced depth
 * variant was a program of its own already).
 */
export function createTileDepthMaterial(): MeshDepthMaterial {
  const mat = createCasterDepthMaterial();
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aShadowCast;`,
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        // Behind the far clip plane on every axis: the triangle is culled.
        if (aShadowCast < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);`,
      );
  };
  mat.customProgramCacheKey = () => 'mahjong-tile-depth-v1';
  return mat;
}
