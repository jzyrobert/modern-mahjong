import type { Meld, MeldKind } from './hand.js';
import {
  type Claim,
  type ClaimRound,
  type DiePair,
  type FaanBreakdown,
  type GameState,
  type HandResult,
  type OpeningRolls,
  type Phase,
  type RuleConfig,
  SEATS,
  type Seat,
  type Wind,
} from './state.js';
import {
  HONORS,
  SUITS,
  type SuitRank,
  TOTAL_TILES,
  type Tile,
  faceKey,
  tileFromId,
  tileId,
} from './tiles.js';

/**
 * Compact tile code:
 *  - `0..135`: canonical `tileId(t)` (exact suit/rank/honor + copy `0..3`).
 *  - `-1..-34`: synthetic copy-less tile (`-(faceKey(t) + 1)`), preserving
 *    lossless round-trip for synthetic/test tiles without a `copy` property.
 */
export type CompactTileCode = number;

export type TileListPatch =
  | CompactTileCode[]
  | { pop: number }
  | { push: CompactTileCode[] }
  | { del: number };

export type DiscardOrderEntryCode = [CompactTileCode, Seat];

export type DiscardOrderPatch =
  | DiscardOrderEntryCode[]
  | { pop: number }
  | { push: DiscardOrderEntryCode[] };

export interface CompactMeld {
  k: MeldKind;
  t: CompactTileCode[];
  f?: Seat;
}

export type CompactClaim = 'p' | 'g' | 'k' | 'h' | ['c', CompactTileCode, CompactTileCode];

export interface CompactClaimRound {
  d: DiscardOrderEntryCode;
  dl: number;
  se?: number;
  hd?: number;
  s: Partial<Record<Seat, CompactClaim>>;
}

export interface CompactPromotedGang {
  s: Seat;
  t: CompactTileCode;
  m: number;
}

export interface CompactFaanBreakdown {
  n: string;
  e: string;
  f: number;
  t: CompactTileCode[];
}

export type CompactHandResult =
  | { k: 'draw'; r: 'wall-empty' }
  | {
      k: 'win';
      w: Seat;
      f: Seat;
      t: CompactTileCode;
      sd: boolean;
      fn: number;
      b: CompactFaanBreakdown[];
    };

export interface CompactOpeningRolls {
  d: Partial<Record<Seat, DiePair>>;
  bp: number;
  fr: boolean;
}

export type SeatTuple<T> = [T, T, T, T];

export interface CompactBaseState {
  p: Phase;
  r: RuleConfig;
  sd: number;
  pw: Wind;
  dl: Seat;
  rsd?: Seat;
  tu: Seat;
  hd: boolean;
  dt: boolean;
  w: CompactTileCode[];
  dw: CompactTileCode[];
  h: SeatTuple<CompactTileCode[]>;
  m: SeatTuple<CompactMeld[]>;
  d: SeatTuple<CompactTileCode[]>;
  do: DiscardOrderEntryCode[];
  ld?: DiscardOrderEntryCode;
  pc?: CompactClaimRound;
  ppg?: CompactPromotedGang;
  td?: number;
  sb: SeatTuple<number>;
  lr?: CompactHandResult;
  or?: CompactOpeningRolls;
  grc: number;
}

export interface CompactFrameDelta {
  p?: Phase;
  r?: RuleConfig;
  sd?: number;
  pw?: Wind;
  dl?: Seat;
  rsd?: Seat | null;
  tu?: Seat;
  hd?: boolean;
  dt?: boolean;
  w?: TileListPatch;
  dw?: TileListPatch;
  h?: Partial<Record<Seat, TileListPatch>>;
  m?: Partial<Record<Seat, CompactMeld[]>>;
  d?: Partial<Record<Seat, TileListPatch>>;
  do?: DiscardOrderPatch;
  ld?: DiscardOrderEntryCode | null;
  pc?: CompactClaimRound | null;
  ppg?: CompactPromotedGang | null;
  td?: number | null;
  sb?: SeatTuple<number>;
  lr?: CompactHandResult | null;
  or?: CompactOpeningRolls | null;
  grc?: number;
}

export interface CompactFrameStream {
  v: 1;
  base: CompactBaseState | null;
  deltas: CompactFrameDelta[];
}

export type CompactFrameStreamValidationResult =
  | { ok: true; stream: CompactFrameStream }
  | { ok: false; error: string };

export type CompactFrameStreamDecodeResult =
  | { ok: true; states: GameState[] }
  | { ok: false; error: string };

export const MAX_COMPACT_STREAM_FRAMES = 5_000;

/** A seat holds at most four melds, and a kong is the largest of them. */
const MAX_MELDS_PER_SEAT = 4;
const MAX_TILES_PER_MELD = 4;
/** Comfortably above the number of patterns one hand can score. */
const MAX_BREAKDOWN_ENTRIES = 64;

const DANGEROUS_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);
const VALID_FAAN_MINS: ReadonlySet<number> = new Set([0, 1, 3, 5]);
const VALID_PAYOUT_MODES: ReadonlySet<string> = new Set(['linear', 'hk-exponential']);
const VALID_MATCH_LENGTHS: ReadonlySet<string> = new Set(['endless', 'east', 'full']);

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function hasDangerousKeys(value: unknown, depth = 0): boolean {
  if (depth > 16 || value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      if (hasDangerousKeys(value[i], depth + 1)) return true;
    }
    return false;
  }
  const rec = value as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    if (DANGEROUS_KEYS.has(key)) return true;
    if (hasDangerousKeys(rec[key], depth + 1)) return true;
  }
  return false;
}

function validateRuleConfig(raw: unknown): RuleConfig {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('decodeFrameDeltas: invalid rules object');
  }
  const r = raw as Partial<RuleConfig>;
  if (typeof r.faanMin !== 'number' || !VALID_FAAN_MINS.has(r.faanMin)) {
    throw new Error(`decodeFrameDeltas: invalid rules.faanMin (${String(r.faanMin)})`);
  }
  if (r.faanMax !== undefined && (!isFiniteNumber(r.faanMax) || r.faanMax < 0)) {
    throw new Error(`decodeFrameDeltas: invalid rules.faanMax (${String(r.faanMax)})`);
  }
  if (typeof r.allowSevenPairs !== 'boolean' || typeof r.allowThirteenOrphans !== 'boolean') {
    throw new Error('decodeFrameDeltas: invalid special-shape rule flags');
  }
  if (r.extendedYaku !== undefined && typeof r.extendedYaku !== 'boolean') {
    throw new Error('decodeFrameDeltas: invalid rules.extendedYaku');
  }
  if (
    r.payoutMode !== undefined &&
    (typeof r.payoutMode !== 'string' || !VALID_PAYOUT_MODES.has(r.payoutMode))
  ) {
    throw new Error(`decodeFrameDeltas: invalid rules.payoutMode (${String(r.payoutMode)})`);
  }
  if (r.discarderPaysAll !== undefined && typeof r.discarderPaysAll !== 'boolean') {
    throw new Error('decodeFrameDeltas: invalid rules.discarderPaysAll');
  }
  if (
    r.matchLength !== undefined &&
    (typeof r.matchLength !== 'string' || !VALID_MATCH_LENGTHS.has(r.matchLength))
  ) {
    throw new Error(`decodeFrameDeltas: invalid rules.matchLength (${String(r.matchLength)})`);
  }
  if (!isFiniteNumber(r.turnTimeoutMs) || !isFiniteNumber(r.claimWindowMs)) {
    throw new Error('decodeFrameDeltas: invalid timing rules');
  }
  if (r.claimSoftWindowMs !== undefined && !isFiniteNumber(r.claimSoftWindowMs)) {
    throw new Error('decodeFrameDeltas: invalid rules.claimSoftWindowMs');
  }
  if (r.claimHardWindowMs !== undefined && !isFiniteNumber(r.claimHardWindowMs)) {
    throw new Error('decodeFrameDeltas: invalid rules.claimHardWindowMs');
  }
  return cloneRuleConfig(r as RuleConfig);
}

const VALID_PHASES: ReadonlySet<string> = new Set([
  'waiting',
  'dealing',
  'turn',
  'awaitingClaims',
  'resolved',
]);
const VALID_WINDS: ReadonlySet<string> = new Set(['E', 'S', 'W', 'N']);
const VALID_MELD_KINDS: ReadonlySet<string> = new Set([
  'chi',
  'peng',
  'gang-exposed',
  'gang-concealed',
  'gang-promoted',
]);

function isValidSeat(v: unknown): v is Seat {
  return v === 0 || v === 1 || v === 2 || v === 3;
}

/** No tile list can outgrow the physical set, so a longer one is corrupt or hostile. */
function assertTileCount(count: number): void {
  if (count > TOTAL_TILES) {
    throw new Error(`decodeFrameDeltas: tile list exceeds ${TOTAL_TILES} tiles (${count})`);
  }
}

function encodeTileCode(tile: Tile): CompactTileCode {
  if (tile.copy === 0 || tile.copy === 1 || tile.copy === 2 || tile.copy === 3) {
    return tileId(tile);
  }
  return -(faceKey(tile) + 1);
}

/** The one object that stands for each tile code. */
const decodedTiles = new Map<unknown, Tile>();

/**
 * Frames share their tiles: a long match names the same 136 tiles over and over,
 * and a small hostile stream could otherwise unpack into gigabytes.
 */
function decodeTileCode(code: unknown): Tile {
  let tile = decodedTiles.get(code);
  if (!tile) {
    tile = tileFromCode(code);
    decodedTiles.set(code, tile);
  }
  return tile;
}

function tileFromCode(code: unknown): Tile {
  if (typeof code !== 'number' || !Number.isInteger(code)) {
    throw new Error(`decodeFrameDeltas: invalid tile code (${String(code)})`);
  }
  if (code >= 0 && code < TOTAL_TILES) {
    return tileFromId(code);
  }
  if (code <= -1 && code >= -34) {
    const face = -code - 1;
    if (face < 27) {
      const suit = SUITS[Math.floor(face / 9)]!;
      const rank = ((face % 9) + 1) as SuitRank;
      return { kind: 'suit', suit, rank } as unknown as Tile;
    }
    const honor = HONORS[face - 27]!;
    return { kind: 'honor', honor } as unknown as Tile;
  }
  throw new Error(`decodeFrameDeltas: tile code out of range (${code})`);
}

function encodeTileList(tiles: readonly Tile[]): CompactTileCode[] {
  const out = new Array<CompactTileCode>(tiles.length);
  for (let i = 0; i < tiles.length; i++) {
    out[i] = encodeTileCode(tiles[i]!);
  }
  return out;
}

function decodeTileList(codes: unknown): Tile[] {
  if (!Array.isArray(codes)) {
    throw new Error('decodeFrameDeltas: expected tile code array');
  }
  assertTileCount(codes.length);
  const out = new Array<Tile>(codes.length);
  for (let i = 0; i < codes.length; i++) {
    out[i] = decodeTileCode(codes[i]);
  }
  return out;
}

function codeListsEqual(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function diffTileCodeList(
  prev: readonly CompactTileCode[],
  curr: readonly CompactTileCode[],
): TileListPatch | undefined {
  if (codeListsEqual(prev, curr)) return undefined;
  if (curr.length === 0) return [];

  // Tail shrink (`pop`), e.g. wall/deadWall draw or discard pop.
  if (curr.length < prev.length) {
    let prefixMatch = true;
    for (let i = 0; i < curr.length; i++) {
      if (prev[i] !== curr[i]) {
        prefixMatch = false;
        break;
      }
    }
    if (prefixMatch) {
      return { pop: prev.length - curr.length };
    }
  }

  // Tail append (`push`), e.g. draw into hand or discard into river.
  if (curr.length > prev.length) {
    let prefixMatch = true;
    for (let i = 0; i < prev.length; i++) {
      if (prev[i] !== curr[i]) {
        prefixMatch = false;
        break;
      }
    }
    if (prefixMatch) {
      return { push: curr.slice(prev.length) };
    }
  }

  // Single-element removal (`del`), e.g. discarding a tile from mid-hand.
  if (curr.length === prev.length - 1) {
    let idx = 0;
    while (idx < curr.length && prev[idx] === curr[idx]) idx++;
    let suffixMatch = true;
    for (let j = idx; j < curr.length; j++) {
      if (prev[j + 1] !== curr[j]) {
        suffixMatch = false;
        break;
      }
    }
    if (suffixMatch) {
      return { del: idx };
    }
  }

  return [...curr];
}

function applyTileCodePatch(
  prev: readonly CompactTileCode[],
  patch: TileListPatch,
): CompactTileCode[] {
  if (Array.isArray(patch)) {
    assertTileCount(patch.length);
    const out = new Array<CompactTileCode>(patch.length);
    for (let i = 0; i < patch.length; i++) {
      // Validate each tile code eagerly so corrupt patches throw immediately.
      decodeTileCode(patch[i]);
      out[i] = patch[i]!;
    }
    return out;
  }
  if (typeof patch !== 'object' || patch === null) {
    throw new Error('decodeFrameDeltas: invalid tile list patch');
  }
  if ('pop' in patch) {
    const n = patch.pop;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > prev.length) {
      throw new Error(`decodeFrameDeltas: invalid pop count (${String(n)})`);
    }
    return prev.slice(0, prev.length - n);
  }
  if ('push' in patch) {
    if (!Array.isArray(patch.push)) {
      throw new Error('decodeFrameDeltas: invalid push payload');
    }
    assertTileCount(prev.length + patch.push.length);
    for (const c of patch.push) decodeTileCode(c);
    return [...prev, ...patch.push];
  }
  if ('del' in patch) {
    const idx = patch.del;
    if (typeof idx !== 'number' || !Number.isInteger(idx) || idx < 0 || idx >= prev.length) {
      throw new Error(`decodeFrameDeltas: invalid del index (${String(idx)})`);
    }
    const out = prev.slice();
    out.splice(idx, 1);
    return out;
  }
  throw new Error('decodeFrameDeltas: unrecognized tile list patch');
}

function encodeDiscardOrder(
  entries: readonly { tile: Tile; from: Seat }[],
): DiscardOrderEntryCode[] {
  const out = new Array<DiscardOrderEntryCode>(entries.length);
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]!;
    out[i] = [encodeTileCode(e.tile), e.from];
  }
  return out;
}

function discardOrderEqual(
  a: readonly DiscardOrderEntryCode[],
  b: readonly DiscardOrderEntryCode[],
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i]![0] !== b[i]![0] || a[i]![1] !== b[i]![1]) return false;
  }
  return true;
}

function diffDiscardOrder(
  prev: readonly DiscardOrderEntryCode[],
  curr: readonly DiscardOrderEntryCode[],
): DiscardOrderPatch | undefined {
  if (discardOrderEqual(prev, curr)) return undefined;
  if (curr.length === 0) return [];
  if (curr.length > prev.length) {
    let prefixMatch = true;
    for (let i = 0; i < prev.length; i++) {
      if (prev[i]![0] !== curr[i]![0] || prev[i]![1] !== curr[i]![1]) {
        prefixMatch = false;
        break;
      }
    }
    if (prefixMatch) {
      return { push: curr.slice(prev.length) };
    }
  }
  if (curr.length < prev.length) {
    let prefixMatch = true;
    for (let i = 0; i < curr.length; i++) {
      if (prev[i]![0] !== curr[i]![0] || prev[i]![1] !== curr[i]![1]) {
        prefixMatch = false;
        break;
      }
    }
    if (prefixMatch) {
      return { pop: prev.length - curr.length };
    }
  }
  return curr.map(([t, s]) => [t, s]);
}

function validateDiscardOrderEntry(entry: unknown): DiscardOrderEntryCode {
  if (!Array.isArray(entry) || entry.length !== 2) {
    throw new Error('decodeFrameDeltas: invalid discardOrder entry');
  }
  decodeTileCode(entry[0]);
  if (!isValidSeat(entry[1])) {
    throw new Error(`decodeFrameDeltas: invalid seat in discardOrder (${String(entry[1])})`);
  }
  return [entry[0] as number, entry[1]];
}

function applyDiscardOrderPatch(
  prev: readonly DiscardOrderEntryCode[],
  patch: DiscardOrderPatch,
): DiscardOrderEntryCode[] {
  if (Array.isArray(patch)) {
    assertTileCount(patch.length);
    return patch.map(validateDiscardOrderEntry);
  }
  if (typeof patch !== 'object' || patch === null) {
    throw new Error('decodeFrameDeltas: invalid discardOrder patch');
  }
  if ('pop' in patch) {
    const n = patch.pop;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > prev.length) {
      throw new Error(`decodeFrameDeltas: invalid discardOrder pop (${String(n)})`);
    }
    return prev.slice(0, prev.length - n);
  }
  if ('push' in patch) {
    if (!Array.isArray(patch.push)) {
      throw new Error('decodeFrameDeltas: invalid discardOrder push');
    }
    assertTileCount(prev.length + patch.push.length);
    return [...prev, ...patch.push.map(validateDiscardOrderEntry)];
  }
  throw new Error('decodeFrameDeltas: unrecognized discardOrder patch');
}

function decodeDiscardOrder(codes: readonly DiscardOrderEntryCode[]): GameState['discardOrder'] {
  assertTileCount(codes.length);
  return codes.map((entry) => {
    const [tc, from] = validateDiscardOrderEntry(entry);
    return { tile: decodeTileCode(tc), from };
  });
}

function encodeMeld(m: Meld): CompactMeld {
  return {
    k: m.kind,
    t: encodeTileList(m.tiles),
    ...(m.from !== undefined ? { f: m.from } : {}),
  };
}

function decodeMeld(raw: unknown): Meld {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('decodeFrameDeltas: invalid meld object');
  }
  const m = raw as CompactMeld;
  if (typeof m.k !== 'string' || !VALID_MELD_KINDS.has(m.k)) {
    throw new Error(`decodeFrameDeltas: invalid meld kind (${String(m.k)})`);
  }
  if (m.f !== undefined && !isValidSeat(m.f)) {
    throw new Error(`decodeFrameDeltas: invalid meld seat (${String(m.f)})`);
  }
  if (Array.isArray(m.t) && m.t.length > MAX_TILES_PER_MELD) {
    throw new Error(`decodeFrameDeltas: meld exceeds ${MAX_TILES_PER_MELD} tiles (${m.t.length})`);
  }
  return {
    kind: m.k,
    tiles: decodeTileList(m.t),
    ...(m.f !== undefined ? { from: m.f } : {}),
  };
}

function decodeMelds(raw: readonly CompactMeld[]): Meld[] {
  if (raw.length > MAX_MELDS_PER_SEAT) {
    throw new Error(`decodeFrameDeltas: seat exceeds ${MAX_MELDS_PER_SEAT} melds (${raw.length})`);
  }
  return raw.map(decodeMeld);
}

function encodeClaim(c: Claim): CompactClaim {
  switch (c.kind) {
    case 'pass':
      return 'p';
    case 'peng':
      return 'g';
    case 'gang':
      return 'k';
    case 'hu':
      return 'h';
    case 'chi':
      return ['c', encodeTileCode(c.with[0]), encodeTileCode(c.with[1])];
  }
}

function decodeClaim(raw: unknown): Claim {
  if (raw === 'p') return { kind: 'pass' };
  if (raw === 'g') return { kind: 'peng' };
  if (raw === 'k') return { kind: 'gang' };
  if (raw === 'h') return { kind: 'hu' };
  if (Array.isArray(raw) && raw.length === 3 && raw[0] === 'c') {
    return { kind: 'chi', with: [decodeTileCode(raw[1]), decodeTileCode(raw[2])] };
  }
  throw new Error('decodeFrameDeltas: invalid compact claim');
}

function encodeClaimRound(pc: ClaimRound): CompactClaimRound {
  const submitted: Partial<Record<Seat, CompactClaim>> = {};
  for (const seat of SEATS) {
    const c = pc.submitted[seat];
    if (c !== undefined) submitted[seat] = encodeClaim(c);
  }
  return {
    d: [encodeTileCode(pc.discard.tile), pc.discard.from],
    dl: pc.deadlineMs,
    ...(pc.softExpiryMs !== undefined ? { se: pc.softExpiryMs } : {}),
    ...(pc.hardDeadlineMs !== undefined ? { hd: pc.hardDeadlineMs } : {}),
    s: submitted,
  };
}

function decodeClaimRound(raw: unknown): ClaimRound {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('decodeFrameDeltas: invalid pendingClaims');
  }
  const pc = raw as CompactClaimRound;
  const [tileCode, fromSeat] = validateDiscardOrderEntry(pc.d);
  if (!isFiniteNumber(pc.dl)) {
    throw new Error('decodeFrameDeltas: invalid pendingClaims deadlineMs');
  }
  if (pc.se !== undefined && !isFiniteNumber(pc.se)) {
    throw new Error('decodeFrameDeltas: invalid pendingClaims softExpiryMs');
  }
  if (pc.hd !== undefined && !isFiniteNumber(pc.hd)) {
    throw new Error('decodeFrameDeltas: invalid pendingClaims hardDeadlineMs');
  }
  if (typeof pc.s !== 'object' || pc.s === null) {
    throw new Error('decodeFrameDeltas: invalid pendingClaims submitted map');
  }
  const submitted: Partial<Record<Seat, Claim>> = {};
  for (const seat of SEATS) {
    const c = pc.s[seat];
    if (c !== undefined) submitted[seat] = decodeClaim(c);
  }
  return {
    discard: { tile: decodeTileCode(tileCode), from: fromSeat },
    deadlineMs: pc.dl,
    ...(pc.se !== undefined ? { softExpiryMs: pc.se } : {}),
    ...(pc.hd !== undefined ? { hardDeadlineMs: pc.hd } : {}),
    submitted,
  };
}

function encodeHandResult(r: HandResult): CompactHandResult {
  if (r.kind === 'draw') {
    return { k: 'draw', r: r.reason };
  }
  return {
    k: 'win',
    w: r.winner,
    f: r.from,
    t: encodeTileCode(r.tile),
    sd: r.selfDraw,
    fn: r.faan,
    b: r.breakdown.map((entry) => ({
      n: entry.name,
      e: entry.english,
      f: entry.faan,
      t: encodeTileList(entry.tiles),
    })),
  };
}

function decodeHandResult(raw: unknown): HandResult {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('decodeFrameDeltas: invalid lastResult');
  }
  const r = raw as CompactHandResult;
  if (r.k === 'draw') {
    if (r.r !== 'wall-empty') {
      throw new Error(`decodeFrameDeltas: invalid draw reason (${String(r.r)})`);
    }
    return { kind: 'draw', reason: 'wall-empty' };
  }
  if (r.k === 'win') {
    if (!isValidSeat(r.w) || !isValidSeat(r.f)) {
      throw new Error('decodeFrameDeltas: invalid win seats');
    }
    if (!Array.isArray(r.b)) {
      throw new Error('decodeFrameDeltas: invalid win breakdown');
    }
    if (r.b.length > MAX_BREAKDOWN_ENTRIES) {
      throw new Error(
        `decodeFrameDeltas: win breakdown exceeds ${MAX_BREAKDOWN_ENTRIES} entries (${r.b.length})`,
      );
    }
    if (!isFiniteNumber(r.fn)) {
      throw new Error('decodeFrameDeltas: invalid win faan');
    }
    const breakdown: FaanBreakdown[] = r.b.map((entry) => {
      if (
        typeof entry !== 'object' ||
        entry === null ||
        typeof entry.n !== 'string' ||
        typeof entry.e !== 'string' ||
        !isFiniteNumber(entry.f)
      ) {
        throw new Error('decodeFrameDeltas: invalid win breakdown entry');
      }
      return {
        name: entry.n,
        english: entry.e,
        faan: entry.f,
        tiles: decodeTileList(entry.t),
      };
    });
    return {
      kind: 'win',
      winner: r.w,
      from: r.f,
      tile: decodeTileCode(r.t),
      selfDraw: Boolean(r.sd),
      faan: r.fn,
      breakdown,
    };
  }
  throw new Error('decodeFrameDeltas: unrecognized lastResult kind');
}

function encodeOpeningRolls(or: OpeningRolls): CompactOpeningRolls {
  const dice: Partial<Record<Seat, DiePair>> = {};
  for (const seat of SEATS) {
    const pair = or.dice[seat];
    if (pair !== undefined) dice[seat] = [pair[0], pair[1]];
  }
  return { d: dice, bp: or.breakPosition, fr: or.fullRoll };
}

function decodeOpeningRolls(raw: unknown): OpeningRolls {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('decodeFrameDeltas: invalid openingRolls');
  }
  const or = raw as CompactOpeningRolls;
  if (typeof or.d !== 'object' || or.d === null) {
    throw new Error('decodeFrameDeltas: invalid openingRolls dice');
  }
  const dice: Partial<Record<Seat, DiePair>> = {};
  for (const seat of SEATS) {
    const pair = or.d[seat];
    if (pair !== undefined) {
      if (
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        !isFiniteNumber(pair[0]) ||
        !isFiniteNumber(pair[1])
      ) {
        throw new Error('decodeFrameDeltas: invalid die pair');
      }
      dice[seat] = [pair[0], pair[1]];
    }
  }
  if (!isFiniteNumber(or.bp)) {
    throw new Error('decodeFrameDeltas: invalid openingRolls breakPosition');
  }
  return { dice, breakPosition: or.bp, fullRoll: Boolean(or.fr) };
}

function cloneRuleConfig(rules: RuleConfig): RuleConfig {
  return {
    faanMin: rules.faanMin,
    ...(rules.faanMax !== undefined ? { faanMax: rules.faanMax } : {}),
    allowSevenPairs: rules.allowSevenPairs,
    allowThirteenOrphans: rules.allowThirteenOrphans,
    ...(rules.extendedYaku !== undefined ? { extendedYaku: rules.extendedYaku } : {}),
    ...(rules.payoutMode !== undefined ? { payoutMode: rules.payoutMode } : {}),
    ...(rules.discarderPaysAll !== undefined ? { discarderPaysAll: rules.discarderPaysAll } : {}),
    ...(rules.matchLength !== undefined ? { matchLength: rules.matchLength } : {}),
    turnTimeoutMs: rules.turnTimeoutMs,
    claimWindowMs: rules.claimWindowMs,
    ...(rules.claimSoftWindowMs !== undefined
      ? { claimSoftWindowMs: rules.claimSoftWindowMs }
      : {}),
    ...(rules.claimHardWindowMs !== undefined
      ? { claimHardWindowMs: rules.claimHardWindowMs }
      : {}),
  };
}

function deepJsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

function encodeBaseState(s: GameState): CompactBaseState {
  return {
    p: s.phase,
    r: cloneRuleConfig(s.rules),
    sd: s.seed,
    pw: s.prevailingWind,
    dl: s.dealer,
    ...(s.roundStartDealer !== undefined ? { rsd: s.roundStartDealer } : {}),
    tu: s.turn,
    hd: s.hasDrawn,
    dt: s.drewThisTurn,
    w: encodeTileList(s.wall),
    dw: encodeTileList(s.deadWall),
    h: [
      encodeTileList(s.hands[0]),
      encodeTileList(s.hands[1]),
      encodeTileList(s.hands[2]),
      encodeTileList(s.hands[3]),
    ],
    m: [
      s.melds[0].map(encodeMeld),
      s.melds[1].map(encodeMeld),
      s.melds[2].map(encodeMeld),
      s.melds[3].map(encodeMeld),
    ],
    d: [
      encodeTileList(s.discards[0]),
      encodeTileList(s.discards[1]),
      encodeTileList(s.discards[2]),
      encodeTileList(s.discards[3]),
    ],
    do: encodeDiscardOrder(s.discardOrder),
    ...(s.lastDiscard !== undefined
      ? { ld: [encodeTileCode(s.lastDiscard.tile), s.lastDiscard.from] as DiscardOrderEntryCode }
      : {}),
    ...(s.pendingClaims !== undefined ? { pc: encodeClaimRound(s.pendingClaims) } : {}),
    ...(s.pendingPromotedGang !== undefined
      ? {
          ppg: {
            s: s.pendingPromotedGang.seat,
            t: encodeTileCode(s.pendingPromotedGang.tile),
            m: s.pendingPromotedGang.meldIdx,
          },
        }
      : {}),
    ...(s.turnDeadlineMs !== undefined ? { td: s.turnDeadlineMs } : {}),
    sb: [s.scoreboard[0], s.scoreboard[1], s.scoreboard[2], s.scoreboard[3]],
    ...(s.lastResult !== undefined ? { lr: encodeHandResult(s.lastResult) } : {}),
    ...(s.openingRolls !== undefined ? { or: encodeOpeningRolls(s.openingRolls) } : {}),
    grc: s.gangReplacementCount,
  };
}

/**
 * Decode one frame. Whatever `base` still shares with the previous frame is
 * reused rather than rebuilt, so a frame costs what its delta changed: an empty
 * delta is free, not another 136-tile wall.
 */
function decodeBaseState(
  base: CompactBaseState,
  prev?: { base: CompactBaseState; state: GameState },
): GameState {
  if (typeof base !== 'object' || base === null) {
    throw new Error('decodeFrameDeltas: invalid base state');
  }
  if (typeof base.p !== 'string' || !VALID_PHASES.has(base.p)) {
    throw new Error(`decodeFrameDeltas: invalid phase (${String(base.p)})`);
  }
  if (typeof base.pw !== 'string' || !VALID_WINDS.has(base.pw)) {
    throw new Error(`decodeFrameDeltas: invalid prevailingWind (${String(base.pw)})`);
  }
  if (!isValidSeat(base.dl) || !isValidSeat(base.tu)) {
    throw new Error('decodeFrameDeltas: invalid dealer or turn seat');
  }
  if (base.rsd !== undefined && !isValidSeat(base.rsd)) {
    throw new Error('decodeFrameDeltas: invalid roundStartDealer');
  }
  if (!Array.isArray(base.h) || base.h.length !== 4) {
    throw new Error('decodeFrameDeltas: invalid hands tuple');
  }
  if (!Array.isArray(base.m) || base.m.length !== 4) {
    throw new Error('decodeFrameDeltas: invalid melds tuple');
  }
  if (!Array.isArray(base.d) || base.d.length !== 4) {
    throw new Error('decodeFrameDeltas: invalid discards tuple');
  }
  if (!Array.isArray(base.sb) || base.sb.length !== 4 || !base.sb.every(isFiniteNumber)) {
    throw new Error('decodeFrameDeltas: invalid scoreboard tuple');
  }
  if (!Array.isArray(base.do)) {
    throw new Error('decodeFrameDeltas: invalid discardOrder');
  }
  if (!isFiniteNumber(base.sd) || !isFiniteNumber(base.grc)) {
    throw new Error('decodeFrameDeltas: invalid seed or gangReplacementCount');
  }
  if (base.td !== undefined && !isFiniteNumber(base.td)) {
    throw new Error('decodeFrameDeltas: invalid turnDeadlineMs');
  }
  if (typeof base.hd !== 'boolean' || typeof base.dt !== 'boolean') {
    throw new Error('decodeFrameDeltas: invalid draw flags');
  }

  let lastDiscard: { tile: Tile; from: Seat } | undefined;
  if (base.ld !== undefined) {
    const [tc, from] = validateDiscardOrderEntry(base.ld);
    lastDiscard = { tile: decodeTileCode(tc), from };
  }

  let pendingPromotedGang: { seat: Seat; tile: Tile; meldIdx: number } | undefined;
  if (base.ppg !== undefined) {
    if (
      typeof base.ppg !== 'object' ||
      base.ppg === null ||
      !isValidSeat(base.ppg.s) ||
      !isFiniteNumber(base.ppg.m)
    ) {
      throw new Error('decodeFrameDeltas: invalid pendingPromotedGang');
    }
    pendingPromotedGang = {
      seat: base.ppg.s,
      tile: decodeTileCode(base.ppg.t),
      meldIdx: base.ppg.m,
    };
  }

  const reuse = <C, D>(
    code: (b: CompactBaseState) => C,
    decoded: (s: GameState) => D,
    decode: (c: C) => D,
  ): D =>
    prev !== undefined && code(prev.base) === code(base) ? decoded(prev.state) : decode(code(base));
  const hand = (seat: Seat) =>
    reuse(
      (b) => b.h[seat],
      (s) => s.hands[seat],
      decodeTileList,
    );
  const melds = (seat: Seat) =>
    reuse(
      (b) => b.m[seat],
      (s) => s.melds[seat],
      decodeMelds,
    );
  const river = (seat: Seat) =>
    reuse(
      (b) => b.d[seat],
      (s) => s.discards[seat],
      decodeTileList,
    );

  return {
    phase: base.p,
    rules: reuse(
      (b) => b.r,
      (s) => s.rules,
      validateRuleConfig,
    ),
    seed: base.sd,
    prevailingWind: base.pw,
    dealer: base.dl,
    ...(base.rsd !== undefined ? { roundStartDealer: base.rsd } : {}),
    turn: base.tu,
    hasDrawn: Boolean(base.hd),
    drewThisTurn: Boolean(base.dt),
    wall: reuse(
      (b) => b.w,
      (s) => s.wall,
      decodeTileList,
    ),
    deadWall: reuse(
      (b) => b.dw,
      (s) => s.deadWall,
      decodeTileList,
    ),
    hands: { 0: hand(0), 1: hand(1), 2: hand(2), 3: hand(3) },
    melds: { 0: melds(0), 1: melds(1), 2: melds(2), 3: melds(3) },
    discards: { 0: river(0), 1: river(1), 2: river(2), 3: river(3) },
    discardOrder: reuse(
      (b) => b.do,
      (s) => s.discardOrder,
      decodeDiscardOrder,
    ),
    ...(lastDiscard !== undefined ? { lastDiscard } : {}),
    ...(base.pc !== undefined ? { pendingClaims: decodeClaimRound(base.pc) } : {}),
    ...(pendingPromotedGang !== undefined ? { pendingPromotedGang } : {}),
    ...(base.td !== undefined ? { turnDeadlineMs: base.td } : {}),
    scoreboard: {
      0: base.sb[0],
      1: base.sb[1],
      2: base.sb[2],
      3: base.sb[3],
    },
    ...(base.lr !== undefined
      ? {
          lastResult: reuse(
            (b) => b.lr,
            (s) => s.lastResult,
            decodeHandResult,
          ),
        }
      : {}),
    ...(base.or !== undefined ? { openingRolls: decodeOpeningRolls(base.or) } : {}),
    gangReplacementCount: base.grc,
  };
}

/**
 * Losslessly delta-encode a sequence of `GameState` replay frames into a
 * compact JSON-serializable `CompactFrameStream`. Preserves exact tile copies
 * (including synthetic copy-less tiles), melds, claims, rules, and all optional
 * fields while achieving >= 5× (typically 15×–50×) JSON byte reduction.
 */
export function encodeFrameDeltas(states: readonly GameState[]): CompactFrameStream {
  if (states.length === 0) {
    return { v: 1, base: null, deltas: [] };
  }

  let prev = encodeBaseState(states[0]!);
  const base = prev;
  const deltas: CompactFrameDelta[] = [];

  for (let i = 1; i < states.length; i++) {
    const curr = encodeBaseState(states[i]!);
    const delta: CompactFrameDelta = {};

    if (curr.p !== prev.p) delta.p = curr.p;
    if (!deepJsonEqual(curr.r, prev.r)) delta.r = curr.r;
    if (curr.sd !== prev.sd) delta.sd = curr.sd;
    if (curr.pw !== prev.pw) delta.pw = curr.pw;
    if (curr.dl !== prev.dl) delta.dl = curr.dl;
    if (curr.rsd !== prev.rsd) delta.rsd = curr.rsd ?? null;
    if (curr.tu !== prev.tu) delta.tu = curr.tu;
    if (curr.hd !== prev.hd) delta.hd = curr.hd;
    if (curr.dt !== prev.dt) delta.dt = curr.dt;

    const wallPatch = diffTileCodeList(prev.w, curr.w);
    if (wallPatch !== undefined) delta.w = wallPatch;

    const deadWallPatch = diffTileCodeList(prev.dw, curr.dw);
    if (deadWallPatch !== undefined) delta.dw = deadWallPatch;

    let handsPatch: Partial<Record<Seat, TileListPatch>> | undefined;
    for (const seat of SEATS) {
      const p = diffTileCodeList(prev.h[seat], curr.h[seat]);
      if (p !== undefined) {
        if (!handsPatch) handsPatch = {};
        handsPatch[seat] = p;
      }
    }
    if (handsPatch !== undefined) delta.h = handsPatch;

    let meldsPatch: Partial<Record<Seat, CompactMeld[]>> | undefined;
    for (const seat of SEATS) {
      if (!deepJsonEqual(prev.m[seat], curr.m[seat])) {
        if (!meldsPatch) meldsPatch = {};
        meldsPatch[seat] = curr.m[seat];
      }
    }
    if (meldsPatch !== undefined) delta.m = meldsPatch;

    let discardsPatch: Partial<Record<Seat, TileListPatch>> | undefined;
    for (const seat of SEATS) {
      const p = diffTileCodeList(prev.d[seat], curr.d[seat]);
      if (p !== undefined) {
        if (!discardsPatch) discardsPatch = {};
        discardsPatch[seat] = p;
      }
    }
    if (discardsPatch !== undefined) delta.d = discardsPatch;

    const orderPatch = diffDiscardOrder(prev.do, curr.do);
    if (orderPatch !== undefined) delta.do = orderPatch;

    if (!deepJsonEqual(curr.ld, prev.ld)) delta.ld = curr.ld ?? null;
    if (!deepJsonEqual(curr.pc, prev.pc)) delta.pc = curr.pc ?? null;
    if (!deepJsonEqual(curr.ppg, prev.ppg)) delta.ppg = curr.ppg ?? null;
    if (curr.td !== prev.td) delta.td = curr.td ?? null;
    if (!codeListsEqual(curr.sb, prev.sb)) delta.sb = curr.sb;
    if (!deepJsonEqual(curr.lr, prev.lr)) delta.lr = curr.lr ?? null;
    if (!deepJsonEqual(curr.or, prev.or)) delta.or = curr.or ?? null;
    if (curr.grc !== prev.grc) delta.grc = curr.grc;

    deltas.push(delta);
    prev = curr;
  }

  return { v: 1, base, deltas };
}

/**
 * Decode a `CompactFrameStream` back into the exact original array of
 * `GameState` snapshots. Throws an `Error` on malformed headers, unknown
 * versions, invalid tile codes, or out-of-bounds delta patches. Treat the
 * frames as immutable: like consecutive reducer states, neighbours share
 * whatever did not change between them.
 */
export function decodeFrameDeltas(stream: CompactFrameStream): GameState[] {
  return [...iterateFrames(stream)];
}

/** Lazily decode a stream frame by frame, so validation never holds a whole match. */
function* iterateFrames(stream: CompactFrameStream): Generator<GameState, void> {
  if (typeof stream !== 'object' || stream === null) {
    throw new Error('decodeFrameDeltas: stream must be an object');
  }
  if (stream.v !== 1) {
    throw new Error(`decodeFrameDeltas: unsupported codec version (${String(stream.v)})`);
  }
  if (!Array.isArray(stream.deltas)) {
    throw new Error('decodeFrameDeltas: deltas must be an array');
  }
  if (stream.base === null) {
    if (stream.deltas.length > 0) {
      throw new Error('decodeFrameDeltas: non-empty deltas require a base frame');
    }
    return;
  }
  if (typeof stream.base !== 'object' || Array.isArray(stream.base)) {
    throw new Error('decodeFrameDeltas: invalid base state');
  }
  if (
    !Array.isArray(stream.base.w) ||
    !Array.isArray(stream.base.dw) ||
    !Array.isArray(stream.base.h) ||
    stream.base.h.length !== 4 ||
    !stream.base.h.every(Array.isArray) ||
    !Array.isArray(stream.base.m) ||
    stream.base.m.length !== 4 ||
    !stream.base.m.every(Array.isArray) ||
    !Array.isArray(stream.base.d) ||
    stream.base.d.length !== 4 ||
    !stream.base.d.every(Array.isArray) ||
    !Array.isArray(stream.base.do) ||
    !Array.isArray(stream.base.sb) ||
    stream.base.sb.length !== 4
  ) {
    throw new Error('decodeFrameDeltas: malformed base state arrays');
  }

  let cur: CompactBaseState = {
    ...stream.base,
    w: [...stream.base.w],
    dw: [...stream.base.dw],
    h: [[...stream.base.h[0]], [...stream.base.h[1]], [...stream.base.h[2]], [...stream.base.h[3]]],
    m: [[...stream.base.m[0]], [...stream.base.m[1]], [...stream.base.m[2]], [...stream.base.m[3]]],
    d: [[...stream.base.d[0]], [...stream.base.d[1]], [...stream.base.d[2]], [...stream.base.d[3]]],
    do: stream.base.do.map((e) => validateDiscardOrderEntry(e)),
    sb: [stream.base.sb[0], stream.base.sb[1], stream.base.sb[2], stream.base.sb[3]],
  };
  let state = decodeBaseState(cur);
  yield state;

  for (let i = 0; i < stream.deltas.length; i++) {
    const delta = stream.deltas[i];
    if (typeof delta !== 'object' || delta === null) {
      throw new Error(`decodeFrameDeltas: invalid delta at index ${i}`);
    }

    const nextH: SeatTuple<CompactTileCode[]> = [cur.h[0], cur.h[1], cur.h[2], cur.h[3]];
    if (delta.h !== undefined) {
      if (typeof delta.h !== 'object' || delta.h === null) {
        throw new Error(`decodeFrameDeltas: invalid hands patch at index ${i}`);
      }
      for (const seat of SEATS) {
        const patch = delta.h[seat];
        if (patch !== undefined) {
          nextH[seat] = applyTileCodePatch(cur.h[seat], patch);
        }
      }
    }

    const nextM: SeatTuple<CompactMeld[]> = [cur.m[0], cur.m[1], cur.m[2], cur.m[3]];
    if (delta.m !== undefined) {
      if (typeof delta.m !== 'object' || delta.m === null) {
        throw new Error(`decodeFrameDeltas: invalid melds patch at index ${i}`);
      }
      for (const seat of SEATS) {
        const melds = delta.m[seat];
        if (melds !== undefined) {
          if (!Array.isArray(melds)) {
            throw new Error(`decodeFrameDeltas: invalid melds array at index ${i}`);
          }
          nextM[seat] = melds;
        }
      }
    }

    const nextD: SeatTuple<CompactTileCode[]> = [cur.d[0], cur.d[1], cur.d[2], cur.d[3]];
    if (delta.d !== undefined) {
      if (typeof delta.d !== 'object' || delta.d === null) {
        throw new Error(`decodeFrameDeltas: invalid discards patch at index ${i}`);
      }
      for (const seat of SEATS) {
        const patch = delta.d[seat];
        if (patch !== undefined) {
          nextD[seat] = applyTileCodePatch(cur.d[seat], patch);
        }
      }
    }

    let nextSb: SeatTuple<number> = [cur.sb[0], cur.sb[1], cur.sb[2], cur.sb[3]];
    if (delta.sb !== undefined) {
      if (!Array.isArray(delta.sb) || delta.sb.length !== 4) {
        throw new Error(`decodeFrameDeltas: invalid scoreboard tuple at index ${i}`);
      }
      nextSb = [delta.sb[0], delta.sb[1], delta.sb[2], delta.sb[3]];
    }

    const nextRsd = delta.rsd === undefined ? cur.rsd : (delta.rsd ?? undefined);
    const nextLd =
      delta.ld === undefined
        ? cur.ld
        : delta.ld === null
          ? undefined
          : validateDiscardOrderEntry(delta.ld);
    const nextPc = delta.pc === undefined ? cur.pc : (delta.pc ?? undefined);
    const nextPpg = delta.ppg === undefined ? cur.ppg : (delta.ppg ?? undefined);
    const nextTd = delta.td === undefined ? cur.td : (delta.td ?? undefined);
    const nextLr = delta.lr === undefined ? cur.lr : (delta.lr ?? undefined);
    const nextOr = delta.or === undefined ? cur.or : (delta.or ?? undefined);

    const next: CompactBaseState = {
      p: delta.p ?? cur.p,
      r: delta.r ?? cur.r,
      sd: delta.sd ?? cur.sd,
      pw: delta.pw ?? cur.pw,
      dl: delta.dl ?? cur.dl,
      ...(nextRsd !== undefined ? { rsd: nextRsd } : {}),
      tu: delta.tu ?? cur.tu,
      hd: delta.hd ?? cur.hd,
      dt: delta.dt ?? cur.dt,
      w: delta.w !== undefined ? applyTileCodePatch(cur.w, delta.w) : cur.w,
      dw: delta.dw !== undefined ? applyTileCodePatch(cur.dw, delta.dw) : cur.dw,
      h: nextH,
      m: nextM,
      d: nextD,
      do: delta.do !== undefined ? applyDiscardOrderPatch(cur.do, delta.do) : cur.do,
      ...(nextLd !== undefined ? { ld: nextLd } : {}),
      ...(nextPc !== undefined ? { pc: nextPc } : {}),
      ...(nextPpg !== undefined ? { ppg: nextPpg } : {}),
      ...(nextTd !== undefined ? { td: nextTd } : {}),
      sb: nextSb,
      ...(nextLr !== undefined ? { lr: nextLr } : {}),
      ...(nextOr !== undefined ? { or: nextOr } : {}),
      grc: delta.grc ?? cur.grc,
    };

    state = decodeBaseState(next, { base: cur, state });
    yield state;
    cur = next;
  }
}

function validateStreamEnvelope(
  raw: unknown,
  options?: { maxFrames?: number },
): CompactFrameStreamValidationResult {
  const maxFrames = options?.maxFrames ?? MAX_COMPACT_STREAM_FRAMES;
  if (!Number.isInteger(maxFrames) || maxFrames < 0) {
    return { ok: false, error: `invalid maxFrames option (${String(maxFrames)})` };
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, error: 'compact frame stream must be a non-null object' };
  }
  if (hasDangerousKeys(raw)) {
    return { ok: false, error: 'compact frame stream contains disallowed object keys' };
  }
  const candidate = raw as Partial<CompactFrameStream>;
  if (candidate.v !== 1) {
    return { ok: false, error: `unsupported codec version (${String(candidate.v)})` };
  }
  if (!Array.isArray(candidate.deltas)) {
    return { ok: false, error: 'compact frame stream deltas must be an array' };
  }
  if (candidate.base === undefined) {
    return { ok: false, error: 'compact frame stream base must be an object or null' };
  }
  const frameCount = (candidate.base === null ? 0 : 1) + candidate.deltas.length;
  if (frameCount > maxFrames) {
    return {
      ok: false,
      error: `compact frame stream exceeds maximum frame count (${frameCount} > ${maxFrames})`,
    };
  }
  return { ok: true, stream: candidate as CompactFrameStream };
}

/**
 * Non-throwing validator for untrusted JSON `CompactFrameStream` payloads.
 * Verifies codec version, frame-count cap, prototype-pollution safety, base
 * state structure, tile codes, seat bounds, and every sequential delta patch
 * without throwing raw exceptions or retaining decoded frames in memory.
 */
export function validateCompactFrameStream(
  raw: unknown,
  options?: { maxFrames?: number },
): CompactFrameStreamValidationResult {
  const envelope = validateStreamEnvelope(raw, options);
  if (!envelope.ok) return envelope;

  try {
    for (const _frame of iterateFrames(envelope.stream));
    return { ok: true, stream: envelope.stream };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: message };
  }
}

/**
 * Single-pass non-throwing validator + decoder for untrusted JSON
 * `CompactFrameStream` payloads. Performs every check of
 * `validateCompactFrameStream` while collecting each decoded `GameState` in
 * one pass, avoiding a redundant second decode.
 */
export function decodeValidatedCompactFrameStream(
  raw: unknown,
  options?: { maxFrames?: number },
): CompactFrameStreamDecodeResult {
  const envelope = validateStreamEnvelope(raw, options);
  if (!envelope.ok) return envelope;

  try {
    const states: GameState[] = [];
    for (const frame of iterateFrames(envelope.stream)) {
      states.push(frame);
    }
    return { ok: true, states };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: message };
  }
}
