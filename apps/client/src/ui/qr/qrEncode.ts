/**
 * Zero-dependency ISO/IEC 18004 QR Code encoder (Byte mode, Error Correction
 * Level L, Versions 1–6 — up to 134 UTF-8 bytes, covering any LAN join URL).
 *
 * Pure TypeScript with zero browser/native/Node dependencies so it runs
 * identically on Web, iOS, Android, and Vitest.
 */

export interface QrMatrix {
  /** Module grid side length (21..41 for versions 1..6). */
  size: number;
  /** QR version number (1..6). */
  version: number;
  /** Row-major boolean grid (`modules[row][col] === true` means dark module). */
  modules: boolean[][];
}

interface VersionSpec {
  version: number;
  size: number;
  dataCodewords: number;
  ecPerBlock: number;
  blocks: number;
  alignment: readonly number[];
}

// ISO/IEC 18004 Table 9 (EC Level L, Versions 1..6).
const VERSIONS: readonly VersionSpec[] = [
  { version: 1, size: 21, dataCodewords: 19, ecPerBlock: 7, blocks: 1, alignment: [] },
  { version: 2, size: 25, dataCodewords: 34, ecPerBlock: 10, blocks: 1, alignment: [6, 18] },
  { version: 3, size: 29, dataCodewords: 55, ecPerBlock: 15, blocks: 1, alignment: [6, 22] },
  { version: 4, size: 33, dataCodewords: 80, ecPerBlock: 20, blocks: 1, alignment: [6, 26] },
  { version: 5, size: 37, dataCodewords: 108, ecPerBlock: 26, blocks: 1, alignment: [6, 30] },
  { version: 6, size: 41, dataCodewords: 136, ecPerBlock: 18, blocks: 2, alignment: [6, 34] },
];

// GF(256) lookup tables with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11d).
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255]!;
  }
}

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i]!;
    for (let j = 0; j < poly.length; j++) {
      next[j] = next[j]! ^ poly[j]!;
      next[j + 1] = next[j + 1]! ^ gfMul(poly[j]!, root);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i]! ^ rem[0]!;
    rem.copyWithin(0, 1);
    rem[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j++) {
        rem[j] = rem[j]! ^ gfMul(gen[j + 1]!, factor);
      }
    }
  }
  return rem;
}

function encodeUtf8(text: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text);
  }
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const cp = text.charCodeAt(i);
    if (cp < 0x80) bytes.push(cp);
    else if (cp < 0x800) bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
  }
  return new Uint8Array(bytes);
}

function selectVersion(byteLen: number): VersionSpec {
  // Byte mode overhead in Versions 1–9: 4-bit mode + 8-bit length = 12 bits
  // (plus 4-bit terminator fits inside 2 bytes total overhead).
  for (const spec of VERSIONS) {
    if (byteLen <= spec.dataCodewords - 2) return spec;
  }
  throw new Error(`QR payload too long (${byteLen} bytes; max 134 bytes for V1–V6 EC-L)`);
}

function buildCodewords(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >> i) & 1);
    }
  };

  // Mode indicator: Byte mode = 0100.
  pushBits(0b0100, 4);
  // Character count indicator: 8 bits for Versions 1..9.
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);

  const capacityBits = spec.dataCodewords * 8;
  // Terminator (up to 4 zero bits).
  const terminatorLen = Math.min(4, capacityBits - bits.length);
  pushBits(0, terminatorLen);
  // Pad to byte boundary.
  while (bits.length % 8 !== 0) bits.push(0);

  const data = new Uint8Array(spec.dataCodewords);
  let byteIdx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let b = 0; b < 8; b++) v = (v << 1) | bits[i + b]!;
    data[byteIdx++] = v;
  }
  // Alternating pad codewords 0xec, 0x11.
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (byteIdx < spec.dataCodewords) {
    data[byteIdx++] = padBytes[padIdx % 2]!;
    padIdx++;
  }

  // Split into blocks (all blocks equal size for V1–V6 EC-L), compute RS EC, interleave.
  const blockDataLen = spec.dataCodewords / spec.blocks;
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  for (let b = 0; b < spec.blocks; b++) {
    const slice = data.subarray(b * blockDataLen, (b + 1) * blockDataLen);
    dataBlocks.push(slice);
    ecBlocks.push(rsRemainder(slice, spec.ecPerBlock));
  }

  const out = new Uint8Array(spec.dataCodewords + spec.blocks * spec.ecPerBlock);
  let p = 0;
  for (let i = 0; i < blockDataLen; i++) {
    for (let b = 0; b < spec.blocks; b++) out[p++] = dataBlocks[b]![i]!;
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (let b = 0; b < spec.blocks; b++) out[p++] = ecBlocks[b]![i]!;
  }
  return out;
}

function makeGrid(size: number): boolean[][] {
  return Array.from({ length: size }, () => Array<boolean>(size).fill(false));
}

function drawFinder(grid: boolean[][], reserved: boolean[][], top: number, left: number): void {
  const size = grid.length;
  for (let r = -1; r <= 7; r++) {
    for (let c = -1; c <= 7; c++) {
      const rr = top + r;
      const cc = left + c;
      if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
      const inOuter = r >= 0 && r <= 6 && c >= 0 && c <= 6;
      const border = r === 0 || r === 6 || c === 0 || c === 6;
      const center = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      grid[rr]![cc] = inOuter && (border || center);
      reserved[rr]![cc] = true;
    }
  }
}

function drawAlignment(grid: boolean[][], reserved: boolean[][], cr: number, cc: number): void {
  for (let r = -2; r <= 2; r++) {
    for (let c = -2; c <= 2; c++) {
      const dist = Math.max(Math.abs(r), Math.abs(c));
      grid[cr + r]![cc + c] = dist !== 1;
      reserved[cr + r]![cc + c] = true;
    }
  }
}

function buildFunctionGrid(spec: VersionSpec): { grid: boolean[][]; reserved: boolean[][] } {
  const { size } = spec;
  const grid = makeGrid(size);
  const reserved = makeGrid(size);

  // Three finder patterns + separators.
  drawFinder(grid, reserved, 0, 0);
  drawFinder(grid, reserved, 0, size - 7);
  drawFinder(grid, reserved, size - 7, 0);

  // Timing patterns along row 6 and column 6.
  for (let i = 8; i < size - 8; i++) {
    const dark = i % 2 === 0;
    grid[6]![i] = dark;
    reserved[6]![i] = true;
    grid[i]![6] = dark;
    reserved[i]![6] = true;
  }

  // Alignment patterns (V2..V6), skipping overlaps with the 3 finders.
  for (const r of spec.alignment) {
    for (const c of spec.alignment) {
      if (reserved[r]![c]) continue;
      drawAlignment(grid, reserved, r, c);
    }
  }

  // Reserve format info areas + fixed dark module at (4*v + 9, 8).
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      reserved[8]![i] = true;
      reserved[i]![8] = true;
    }
  }
  for (let i = 0; i < 8; i++) {
    reserved[8]![size - 1 - i] = true;
    reserved[size - 1 - i]![8] = true;
  }
  grid[size - 8]![8] = true;
  reserved[size - 8]![8] = true;

  return { grid, reserved };
}

function placeDataBits(grid: boolean[][], reserved: boolean[][], codewords: Uint8Array): void {
  const size = grid.length;
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;

  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol = 5; // skip vertical timing column
    for (let step = 0; step < size; step++) {
      const row = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const col = rightCol - dx;
        if (reserved[row]![col]) continue;
        let bit = false;
        if (bitIdx < totalBits) {
          const cw = codewords[bitIdx >> 3]!;
          bit = ((cw >> (7 - (bitIdx & 7))) & 1) === 1;
          bitIdx++;
        }
        grid[row]![col] = bit;
      }
    }
    upward = !upward;
  }
}

function maskBit(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

/** BCH(15,5) format bits for EC Level L (`01`) + 3-bit mask id, XORed with `0x5412`. */
export function formatInfoBitsForLevelL(mask: number): number {
  const data = (0b01 << 3) | (mask & 0x7);
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function writeFormatInfo(grid: boolean[][], mask: number): void {
  const size = grid.length;
  const bits = formatInfoBitsForLevelL(mask);
  const bit = (idx: number) => ((bits >> idx) & 1) === 1;

  // Copy 1 around top-left finder: MSB (14) -> LSB (0).
  const topLeftCoords: readonly [number, number][] = [
    [8, 0],
    [8, 1],
    [8, 2],
    [8, 3],
    [8, 4],
    [8, 5],
    [8, 7],
    [8, 8],
    [7, 8],
    [5, 8],
    [4, 8],
    [3, 8],
    [2, 8],
    [1, 8],
    [0, 8],
  ];
  for (let i = 0; i < 15; i++) {
    const [r, c] = topLeftCoords[i]!;
    grid[r]![c] = bit(14 - i);
  }

  // Copy 2: bits 14..8 along bottom-left column 8; bits 7..0 along top-right row 8.
  for (let i = 0; i < 7; i++) {
    grid[size - 1 - i]![8] = bit(14 - i);
  }
  for (let i = 0; i < 8; i++) {
    grid[8]![size - 8 + i] = bit(7 - i);
  }
}

function evaluatePenalty(grid: boolean[][]): number {
  const size = grid.length;
  let penalty = 0;

  // Rule 1: adjacent runs of 5+ same-colour modules in rows and columns.
  for (let r = 0; r < size; r++) {
    let runColor = grid[r]![0]!;
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      if (grid[r]![c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = grid[r]![c]!;
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }
  for (let c = 0; c < size; c++) {
    let runColor = grid[0]![c]!;
    let runLen = 1;
    for (let r = 1; r < size; r++) {
      if (grid[r]![c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = grid[r]![c]!;
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }

  // Rule 2: 2×2 blocks of same-colour modules.
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = grid[r]![c]!;
      if (grid[r]![c + 1] === v && grid[r + 1]![c] === v && grid[r + 1]![c + 1] === v) {
        penalty += 3;
      }
    }
  }

  // Rule 4: balance of dark modules vs 50%.
  let dark = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (grid[r]![c]) dark++;
    }
  }
  const pct = (dark * 100) / (size * size);
  const k = Math.floor(Math.abs(pct - 50) / 5);
  penalty += k * 10;

  return penalty;
}

/** Encode a UTF-8 string into a standard ISO/IEC 18004 QR Code matrix (EC Level L). */
export function encodeQrMatrix(text: string): QrMatrix {
  const bytes = encodeUtf8(text);
  const spec = selectVersion(bytes.length);
  const codewords = buildCodewords(bytes, spec);
  const { grid: base, reserved } = buildFunctionGrid(spec);
  placeDataBits(base, reserved, codewords);

  let bestGrid = base;
  let bestPenalty = Number.POSITIVE_INFINITY;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = base.map((row) => row.slice());
    for (let r = 0; r < spec.size; r++) {
      for (let c = 0; c < spec.size; c++) {
        if (!reserved[r]![c] && maskBit(mask, r, c)) {
          candidate[r]![c] = !candidate[r]![c]!;
        }
      }
    }
    writeFormatInfo(candidate, mask);
    const score = evaluatePenalty(candidate);
    if (score < bestPenalty) {
      bestPenalty = score;
      bestGrid = candidate;
    }
  }

  return { size: spec.size, version: spec.version, modules: bestGrid };
}
