import type { Wind } from '@mahjong/game-logic';
import {
  CanvasTexture,
  LinearMipmapLinearFilter,
  NoColorSpace,
  RepeatWrapping,
  SRGBColorSpace,
  type Texture,
} from 'three';
import { tableMarks } from '../../ui/tableMarks';
import { fontDrawsTileInk } from '../../ui/tileInkFont';

/**
 * Procedural canvas textures for the table (asset policy §5: nothing
 * downloaded). All generators are deterministic (seeded LCG) so two
 * mounts render identically and screenshots are stable.
 */
const SERIF = "'Noto Serif TC', 'Noto Serif CJK TC', 'Songti TC', 'WenQuanYi Zen Hei', serif";
const SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

const marks = () => tableMarks(fontDrawsTileInk(SERIF));

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function canvas2d(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2d context unavailable');
  return [c, ctx];
}

/**
 * Tiling cloth normal map — directional wool-baize fibres smoothed
 * along the nap and differentiated into a tangent-space normal.
 * Encodes deep directional cloth fibres without grainy speckle.
 */
export function buildFeltNormalMap(size = 256, strength = 1.0, repeat = 7): Texture {
  const rnd = lcg(7);
  const h = new Float32Array(size * size);
  // Soft low-frequency base (wide horizontal smoothing for nap, no point noise).
  for (let i = 0; i < h.length; i++) h[i] = rnd();
  const tmp = new Float32Array(size * size);
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let acc = 0;
        let wsum = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const w = dx === 0 && dy === 0 ? 2 : 1;
            const xx = (x + dx + size) % size;
            const yy = (y + dy + size) % size;
            acc += h[yy * size + xx]! * w;
            wsum += w;
          }
        }
        tmp[y * size + x] = acc / wsum;
      }
    }
    h.set(tmp);
  }
  // Layered directional cloth fibres (wrapping seamlessly across tile edges),
  // sized so the weave/nap survives low-resolution downsampling.
  for (let i = 0; i < 220; i++) {
    const x0 = rnd() * size;
    const y0 = rnd() * size;
    const len = 22 + rnd() * 34;
    const slope = (rnd() - 0.5) * 0.22;
    const amp = (rnd() > 0.5 ? 1 : -1) * (0.1 + rnd() * 0.12);
    const steps = Math.ceil(len);
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const env = Math.sin(t * Math.PI);
      const px = Math.floor(x0 + s) % size;
      const py = Math.floor(y0 + s * slope + size) % size;
      const py2 = (py + 1) % size;
      h[py * size + px] = h[py * size + px]! + amp * env;
      h[py2 * size + px] = h[py2 * size + px]! + amp * env * 0.6;
    }
  }
  // Faint twill cross-weave + gentle smoothing so fibres read silky at low res.
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const weave = 0.5 + 0.5 * Math.sin(x * 0.42 + y * 0.2) * Math.sin(y * 0.65);
      h[y * size + x] = h[y * size + x]! * 0.85 + weave * 0.15;
    }
  }
  const [c, ctx] = canvas2d(size, size);
  const img = ctx.createImageData(size, size);
  const k = 3.0 * strength;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const l = h[y * size + ((x - 1 + size) % size)]!;
      const r = h[y * size + ((x + 1) % size)]!;
      const u = h[((y - 1 + size) % size) * size + x]!;
      const d = h[((y + 1) % size) * size + x]!;
      let nx = (l - r) * k;
      let ny = (d - u) * k;
      let nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      nz /= len;
      const o = (y * size + x) * 4;
      img.data[o] = Math.round((nx * 0.5 + 0.5) * 255);
      img.data[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      img.data[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new CanvasTexture(c);
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.colorSpace = NoColorSpace;
  tex.minFilter = LinearMipmapLinearFilter;
  return tex;
}

/**
 * Greyscale multiplier for the felt colour: broad ~8% brighter central
 * pool of illumination with subtle edge falloff and fine low-contrast
 * cloth grain visible even at low resolution.
 */
export function buildFeltShadeMap(size = 512): Texture {
  const [c, ctx] = canvas2d(size, size);
  const g = ctx.createRadialGradient(
    size / 2,
    size / 2,
    size * 0.08,
    size / 2,
    size / 2,
    size * 0.72,
  );
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.32, '#f8f8f8');
  g.addColorStop(0.58, '#e8e8e8');
  g.addColorStop(1, '#c2c2c2');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  // Fine low-contrast cloth weave/nap bands visible at low resolution without speckle.
  ctx.lineWidth = 2;
  for (let y = 0; y < size; y += 6) {
    ctx.strokeStyle = y % 12 === 0 ? 'rgba(255,255,255,0.022)' : 'rgba(0,0,0,0.024)';
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
  }
  const rnd = lcg(3);
  ctx.lineWidth = 2.2;
  for (let i = 0; i < 220; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const len = 18 + rnd() * 34;
    const dy = (rnd() - 0.5) * 5;
    ctx.strokeStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.028)' : 'rgba(0,0,0,0.028)';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + len, y + dy);
    ctx.stroke();
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.minFilter = LinearMipmapLinearFilter;
  return tex;
}

export interface WoodMapOptions {
  /** Canvas height in px; defaults to `size / 2`. */
  height?: number;
  /** Draw the flat-top brass inlay aligned to `rail.ts` UVs. Defaults to `true`. */
  inlay?: boolean;
  /** Optional anisotropic filtering level (e.g. `4` for close-up previews). */
  anisotropy?: number;
}

/**
 * Rich dark walnut rail (`#42281D`) with subtle seamless lengthwise
 * grain and an optional fine continuous brass inlay (`#D8AD68`) aligned
 * to the flat top of `rail.ts` (`v ∈ [0.239, 0.615]`).
 */
export function buildWoodMap(size = 512, options: WoodMapOptions = {}): Texture {
  const w = size;
  const h = options.height ?? size / 2;
  const inlay = options.inlay ?? true;
  const [c, ctx] = canvas2d(w, h);
  const base = ctx.createLinearGradient(0, 0, 0, h);
  base.addColorStop(0, '#4a2e22');
  base.addColorStop(0.5, '#3f261c');
  base.addColorStop(1, '#321d15');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);
  const rnd = lcg(11);
  for (let i = 0; i < 120; i++) {
    const y0 = rnd() * h;
    const amp = 0.8 + rnd() * 2.2;
    const cycles = 1 + Math.floor(rnd() * 3);
    const freq = (Math.PI * 2 * cycles) / w;
    const phase = rnd() * Math.PI * 2;
    const dark = rnd() > 0.38;
    ctx.strokeStyle = dark
      ? `rgba(16,8,4,${0.2 + rnd() * 0.22})`
      : `rgba(116,74,52,${0.08 + rnd() * 0.12})`;
    ctx.lineWidth = 0.7 + rnd() * 1.6;
    ctx.beginPath();
    for (let x = 0; x <= w; x += 4) {
      const y = y0 + Math.sin(x * freq + phase) * amp + Math.sin(x * freq * 2 + phase) * amp * 0.25;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  if (inlay) {
    // Single fine continuous brass inlay on the flat top of the rail
    // (rail.ts UVs: flat top runs v = 0.239..0.615; with flipY=true,
    // v = 0.335 maps to canvas y = (1 - 0.335) * h = 0.665 * h).
    const inlayY = h * 0.665;
    ctx.fillStyle = 'rgba(12,6,3,0.65)';
    ctx.fillRect(0, inlayY - 2.3, w, 4.6);
    ctx.fillStyle = '#d8ad68';
    ctx.fillRect(0, inlayY - 1.3, w, 2.6);
    ctx.fillStyle = '#f0d498';
    ctx.fillRect(0, inlayY - 0.7, w, 1.0);
  }

  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.minFilter = LinearMipmapLinearFilter;
  if (options.anisotropy !== undefined) tex.anisotropy = options.anisotropy;
  return tex;
}

export interface PlateInfo {
  prevailingWind: Wind;
  /** Live wall count; `null` between hands (the waiting table shows the wind only). */
  wallCount: number | null;
  /** The dead wall's count in the player's language: "14 dead", 嶺上 14 張. */
  deadText?: string | undefined;
  /** Portrait phone: omit counts so the ivory wind character dominates cleanly. */
  hideCounts?: boolean | undefined;
}

/**
 * Centre plate top: recessed dark jade enamel medallion with brass rim,
 * restrained concentric bevels, prevailing wind glyph and live counts.
 * Redrawn (cheaply) whenever either changes.
 */
export function drawPlate(ctx: CanvasRenderingContext2D, size: number, info: PlateInfo): void {
  const r = size / 2;
  ctx.clearRect(0, 0, size, size);
  // Dark jade enamel disc.
  const g = ctx.createRadialGradient(r, r * 0.85, r * 0.08, r, r, r * 0.96);
  g.addColorStop(0, '#16382b');
  g.addColorStop(0.68, '#0f271e');
  g.addColorStop(1, '#081711');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(r, r, r, 0, Math.PI * 2);
  ctx.fill();
  // Recessed inner shadow just inside the brass rim.
  ctx.strokeStyle = 'rgba(0,0,0,0.45)';
  ctx.lineWidth = size * 0.016;
  ctx.beginPath();
  ctx.arc(r, r, r * 0.935, 0, Math.PI * 2);
  ctx.stroke();
  // Outer brass rim + fine inner bevel highlight.
  ctx.strokeStyle = '#d8ad68';
  ctx.lineWidth = size * 0.022;
  ctx.beginPath();
  ctx.arc(r, r, r * 0.965, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(237,208,148,0.55)';
  ctx.lineWidth = size * 0.004;
  ctx.beginPath();
  ctx.arc(r, r, r * 0.946, 0, Math.PI * 2);
  ctx.stroke();
  // Restrained fine concentric bevels.
  ctx.strokeStyle = 'rgba(0,0,0,0.42)';
  ctx.lineWidth = size * 0.006;
  ctx.beginPath();
  ctx.arc(r, r, r * 0.84, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(216,173,104,0.32)';
  ctx.lineWidth = size * 0.003;
  ctx.beginPath();
  ctx.arc(r, r, r * 0.832, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(216,173,104,0.16)';
  ctx.lineWidth = size * 0.0025;
  ctx.beginPath();
  ctx.arc(r, r, r * 0.78, 0, Math.PI * 2);
  ctx.stroke();
  // Prevailing wind at the centre with crisp porcelain contrast.
  // Portrait phones omit the tiny counts (HUD carries them) so the wind
  // character dominates cleanly; desktop retains the counts below.
  const showCounts = !info.hideCounts && info.wallCount !== null;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = size * 0.015;
  ctx.shadowOffsetY = size * 0.005;
  ctx.fillStyle = '#f5efe0';
  ctx.font = `700 ${size * (showCounts ? 0.34 : 0.42)}px ${SERIF}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(marks().wind[info.prevailingWind], r, r * (showCounts ? 0.94 : 1.02));
  if (showCounts && info.wallCount !== null) {
    ctx.fillStyle = '#efd496';
    ctx.font = `800 ${size * 0.145}px ${SANS}`;
    ctx.fillText(`${info.wallCount}`, r, r * 1.43);
    if (info.deadText) {
      ctx.fillStyle = 'rgba(216,173,104,0.9)';
      ctx.font = `700 ${size * 0.075}px ${SANS}`;
      ctx.fillText(info.deadText.toUpperCase(), r, r * 1.65);
    }
  }
  ctx.restore();
}

export function buildPlateTexture(size = 512): {
  texture: Texture;
  ctx: CanvasRenderingContext2D;
  size: number;
} {
  const [c, ctx] = canvas2d(size, size);
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.minFilter = LinearMipmapLinearFilter;
  return { texture: tex, ctx, size };
}

/**
 * Dealer chip face: lacquered cinnabar seal (`#B63829`) with a brass
 * ring and a porcelain 莊. The corners outside the disc stay plain
 * lacquer — the chip's side geometry samples the top-left corner.
 */
export function buildDealerMarkerTexture(): Texture {
  const size = 256;
  const [c, ctx] = canvas2d(size, size);
  const r = size / 2;
  ctx.fillStyle = '#8e2a1e';
  ctx.fillRect(0, 0, size, size);
  const g = ctx.createRadialGradient(r, r * 0.8, r * 0.1, r, r, r);
  g.addColorStop(0, '#c84332');
  g.addColorStop(0.68, '#b63829');
  g.addColorStop(1, '#8e2a1e');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(r, r, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(216,173,104,0.95)';
  ctx.lineWidth = size * 0.026;
  ctx.beginPath();
  ctx.arc(r, r, r * 0.86, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(245,239,224,0.3)';
  ctx.lineWidth = size * 0.006;
  ctx.beginPath();
  ctx.arc(r, r, r * 0.79, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#f5efe0';
  ctx.font = `700 ${size * 0.52}px ${SERIF}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(marks().dealer, r, r * 1.04);
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.minFilter = LinearMipmapLinearFilter;
  return tex;
}

/** Six die faces side by side (values 1..6 left→right), ivory + ink pips. */
export function buildDiceTexture(): Texture {
  const cell = 128;
  const [c, ctx] = canvas2d(cell * 6, cell);
  const pip = (fx: number, fy: number, i: number, red = false) => {
    ctx.fillStyle = red ? '#b03220' : '#2a2418';
    ctx.beginPath();
    ctx.arc(i * cell + cell * fx, cell * fy, cell * 0.085, 0, Math.PI * 2);
    ctx.fill();
  };
  const layouts: Record<number, [number, number][]> = {
    1: [[0.5, 0.5]],
    2: [
      [0.28, 0.28],
      [0.72, 0.72],
    ],
    3: [
      [0.26, 0.26],
      [0.5, 0.5],
      [0.74, 0.74],
    ],
    4: [
      [0.28, 0.28],
      [0.72, 0.28],
      [0.28, 0.72],
      [0.72, 0.72],
    ],
    5: [
      [0.26, 0.26],
      [0.74, 0.26],
      [0.5, 0.5],
      [0.26, 0.74],
      [0.74, 0.74],
    ],
    6: [
      [0.3, 0.24],
      [0.7, 0.24],
      [0.3, 0.5],
      [0.7, 0.5],
      [0.3, 0.76],
      [0.7, 0.76],
    ],
  };
  for (let v = 1; v <= 6; v++) {
    const i = v - 1;
    const g = ctx.createLinearGradient(i * cell, 0, i * cell, cell);
    g.addColorStop(0, '#f7f1e3');
    g.addColorStop(1, '#e6dcc6');
    ctx.fillStyle = g;
    ctx.fillRect(i * cell, 0, cell, cell);
    for (const [fx, fy] of layouts[v] ?? []) pip(fx, fy, i, v === 1 || v === 4);
  }
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.minFilter = LinearMipmapLinearFilter;
  return tex;
}

/**
 * Soft radial glow for the table's cue halo (`TableScene.cueHalo`): a
 * white disc that fades to transparent by the edge, tinted by the
 * material colour, so one texture serves both the round draw cue and
 * the stretched hand-row band.
 */
export function buildCueHaloTexture(size = 128): Texture {
  const [c, ctx] = canvas2d(size, size);
  const r = size / 2;
  const g = ctx.createRadialGradient(r, r, 0, r, r, r);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.75)');
  g.addColorStop(0.7, 'rgba(255,255,255,0.22)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

/**
 * The cue halo's *band* variant (`TableScene.cueHalo` under the user's
 * hand row): a soft across-falloff (gaussian, σ = `CUE_BAND_SIGMA` of
 * the depth) under a plateau that runs the row's full width, with ends
 * feathered over 7 % (≈ 1.1 units — the pad past the end tiles), so the
 * glow pools briefly beyond the row instead of pinching to an ellipse
 * the way the stretched radial disc did. σ 0.24 left the 0.9-unit band
 * at 11 % at its edges: from the 44° desktop camera the standing tiles
 * hide the band's bright centre line and what showed was the two end
 * pools and a faint line under the lip (round-5 / round-6 critics). At
 * 0.32 the edges hold 30 % — the sliver between the lip and the rail
 * and the gaps between tiles carry the light along the whole row — and
 * the quad's extent is unchanged, so nothing reaches the felt behind
 * the tiles' back edge.
 */
export const CUE_BAND_SIGMA = 0.32;
export function buildCueBandTexture(w = 256, h = 64): Texture {
  const [c, ctx] = canvas2d(w, h);
  const img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h - 0.5;
    const across = Math.exp(-(v * v) / (2 * CUE_BAND_SIGMA * CUE_BAND_SIGMA));
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const edge = Math.min(u, 1 - u) / 0.07;
      const along = edge >= 1 ? 1 : edge * edge * (3 - 2 * edge);
      const i = (y * w + x) * 4;
      img.data[i] = 255;
      img.data[i + 1] = 255;
      img.data[i + 2] = 255;
      img.data[i + 3] = Math.round(255 * across * along);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

/**
 * The discard-hint frame (`TableScene.hintFrame`): a thin rounded-rect
 * stroke that hugs the hinted tile's printed face, with a soft glow
 * bleeding outward into the `pad` margin. White on transparent — the
 * material colour tints it. Dimensions are world units so the stroke
 * lands exactly `bleed` past the face edge once the quad is scaled to
 * `(faceW + 2·pad) × (faceH + 2·pad)`; `ppu` pixels per unit keeps the
 * stroke crisp at DPR 2.6 (≥ 256 px across the face), and the canvas
 * texture mipmaps for the minified wide-preset view.
 */
export function buildHintFrameTexture(
  faceW: number,
  faceH: number,
  pad: number,
  bleed: number,
  radius: number,
  ppu = 256,
): Texture {
  const w = Math.round((faceW + 2 * pad) * ppu);
  const h = Math.round((faceH + 2 * pad) * ppu);
  const [c, ctx] = canvas2d(w, h);
  const fw = faceW * (1 + 2 * bleed) * ppu;
  const fh = faceH * (1 + 2 * bleed) * ppu;
  const stroke = 0.04 * ppu;
  const r = (radius + faceW * bleed) * ppu;
  const path = (inset: number) => {
    ctx.beginPath();
    ctx.roundRect(
      (w - fw) / 2 + inset,
      (h - fh) / 2 + inset,
      fw - 2 * inset,
      fh - 2 * inset,
      Math.max(1, r - inset),
    );
  };
  // Outer glow: a few widening strokes at falling alpha, clipped to the
  // outside of the frame so the face itself stays clean.
  ctx.save();
  path(0);
  ctx.rect(0, 0, w, h);
  ctx.clip('evenodd');
  for (let i = 1; i <= 5; i++) {
    ctx.lineWidth = stroke * (1 + i * 1.6);
    ctx.strokeStyle = `rgba(255,255,255,${(0.22 * (1 - i / 6)).toFixed(3)})`;
    path(0);
    ctx.stroke();
  }
  ctx.restore();
  // The frame: a solid stroke whose outer edge is the bleed line.
  ctx.lineWidth = stroke;
  ctx.strokeStyle = 'rgba(255,255,255,1)';
  path(stroke / 2);
  ctx.stroke();
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.minFilter = LinearMipmapLinearFilter;
  return tex;
}
