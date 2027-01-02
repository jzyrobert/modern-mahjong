import type { Action, Claim, Event, GameState, RuleConfig, Seat } from '@mahjong/game-logic';
import { z } from 'zod';

/**
 * Wire format between clients and the authoritative server (whether
 * a `partyserver` Durable Object online or a host's Expo app on the
 * LAN, via the embedded `expo-lan-server` HTTP+WS server).
 *
 * `Action` and `GameState` are intentionally re-used from the game-logic
 * package; zod schemas strictly validate every client-to-server payload
 * (including `Tile`, `Claim`, and `RuleConfig` patches) and server-to-client
 * messages (`serverMessageSchema`) so malformed payloads are fast-rejected
 * at the wire boundary.
 */

/** Current wire protocol version. Clients may send this in `hello.protocolVersion`. */
export const PROTOCOL_VERSION = 1 as const;

/** Maximum raw WebSocket frame size accepted by `MatchRoom` and `LanHostBridge`. */
export const MAX_WS_MESSAGE_BYTES = 16_384;

/** Maximum serialized cloud replay upload size (512 KiB). */
export const REPLAY_MAX_BYTES = 512 * 1024;

/** Maximum frame count permitted in a cloud replay upload. */
export const REPLAY_MAX_FRAMES = 2_000;

/** Maximum number of recent spectator-projected frames buffered for live rewind. */
export const MAX_SPECTATOR_HISTORY = 24 as const;

/** Valid URL-safe cloud replay share ID format. */
export const REPLAY_ID_RE = /^[A-Za-z0-9_-]{6,32}$/;

const DANGEROUS_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Recursively detects dangerous prototype-pollution keys (`__proto__`,
 * `constructor`, `prototype`) or excessive nesting depth in untrusted JSON.
 */
export function hasDangerousObjectKeys(value: unknown, maxDepth = 32): boolean {
  if (maxDepth < 0) return true;
  if (value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      if (hasDangerousObjectKeys(value[i], maxDepth - 1)) return true;
    }
    return false;
  }
  const obj = value as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (DANGEROUS_OBJECT_KEYS.has(key)) return true;
    if (hasDangerousObjectKeys(obj[key], maxDepth - 1)) return true;
  }
  return false;
}

/** True for ASCII C0/DEL, C1 control characters, and Unicode bidi override controls. */
function isControlCodePoint(code: number): boolean {
  return (
    code <= 0x1f ||
    (code >= 0x7f && code <= 0x9f) ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069)
  );
}

/** Strip control / bidi-override characters and trim surrounding whitespace. */
export function sanitizeWireText(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (!isControlCodePoint(code)) out += input[i]!;
  }
  return out.trim();
}

/** True iff `input` contains any forbidden control or bidi-override character. */
export function hasControlCharacters(input: string): boolean {
  for (let i = 0; i < input.length; i++) {
    if (isControlCodePoint(input.charCodeAt(i))) return true;
  }
  return false;
}

/**
 * Bot strategy identifier. Must stay in sync with the registry in
 * `@mahjong/bots`; declared here so the wire layer can validate it
 * without depending on the bots package.
 */
export const BOT_KINDS = ['simple', 'heuristic', 'passive'] as const;
export type BotKind = (typeof BOT_KINDS)[number];

/**
 * Extended bot strategy union supported by `MatchSession` and the wire schema,
 * adding the Wave 3 `'strong'` tier while keeping `BotKind` unchanged for
 * backwards compatibility with client/solo registries.
 */
export const SESSION_BOT_KINDS = ['simple', 'heuristic', 'passive', 'strong'] as const;
export type SessionBotKind = (typeof SESSION_BOT_KINDS)[number];
export const botKindSchema = z.enum(SESSION_BOT_KINDS);

/**
 * Canonical user-facing label for each bot strategy.
 */
export const BOT_LABELS = {
  passive: 'Easy',
  simple: 'Standard',
  heuristic: 'Smart',
} as const satisfies Record<BotKind, string>;

export const SESSION_BOT_LABELS = {
  ...BOT_LABELS,
  strong: 'Master',
} as const satisfies Record<SessionBotKind, string>;

/**
 * User-facing "this seat is a bot" status label — e.g. `Bot (Easy)` or `Bot (Master)`.
 */
export function botDisplayName(kind: SessionBotKind): string {
  return `Bot (${SESSION_BOT_LABELS[kind]})`;
}

/**
 * Pool of human-readable first names the server picks from when seating
 * a bot. All entries are <= 4 characters by design so portrait layouts
 * align vertically across rows.
 */
export const BOT_NAME_POOL: readonly string[] = [
  'Aiko',
  'Bao',
  'Dao',
  'Finn',
  'Haru',
  'Iris',
  'Jin',
  'Kai',
  'Lin',
  'Mei',
  'Niko',
  'Pia',
  'Rin',
  'Sora',
  'Tao',
  'Una',
  'Vera',
  'Yu',
] as const;

/**
 * Pick a name from `BOT_NAME_POOL` that isn't already in use by another
 * seat at this table. The pool comfortably exceeds the table size (4
 * seats, 18 names), so the collision path is only relevant when the
 * pool is bumped down in size for tests — there's a deterministic
 * fallback to the first pool entry so the function never returns
 * undefined.
 */
export function pickRandomBotName(
  taken: Iterable<string>,
  rng: () => number = Math.random,
): string {
  const used = new Set<string>();
  for (const name of taken) used.add(name);
  const available = BOT_NAME_POOL.filter((n) => !used.has(n));
  const pool = available.length > 0 ? available : BOT_NAME_POOL;
  return pool[Math.floor(rng() * pool.length)] ?? BOT_NAME_POOL[0]!;
}

export interface PublicPlayer {
  playerId: string;
  displayName: string;
  seat: Seat | null;
  /** Whether this seat is currently filled by a connected human. */
  connected: boolean;
  /** Whether this seat is filled by a bot. */
  isBot: boolean;
  /** Strategy kind when `isBot` is true; older servers omit it. */
  botKind?: BotKind;
}

/**
 * Wire `startHand` action allowing an optional `resetMatch` flag for rematches.
 * `seed` only matters to solo games: a server deals a wall of its own.
 */
export type WireStartHandAction = Omit<Extract<Action, { t: 'startHand' }>, 'wall'> & {
  /** Reset scoreboard, match stats, prevailing wind, and hand counter for a fresh rematch. */
  resetMatch?: boolean;
};

/** Wire-level action union accepted inside `{ t: 'action', action }` client messages. */
export type WireAction = Exclude<Action, { t: 'startHand' }> | WireStartHandAction;

export interface QuickMatchStatus {
  deadlineMs: number;
  totalMs: number;
}

export const quickMatchStatusSchema = z.object({
  deadlineMs: z.number(),
  totalMs: z.number(),
});

export type ClientMessage =
  | {
      t: 'hello';
      playerId: string;
      displayName: string;
      matchCode: string;
      /**
       * Skip seat assignment and join purely as a spectator.
       */
      spectate?: boolean;
      /**
       * Optional server-issued per-match reconnect token returned in the
       * initial `state` response.
       */
      reconnectToken?: string;
      /**
       * Optional client wire protocol version (`PROTOCOL_VERSION`). When
       * provided and mismatched, the server rejects with a `VERSION` error;
       * omitted for backwards compatibility with older clients.
       */
      protocolVersion?: number;
      /**
       * True when joining via Quick Match (activates quick-match countdown &
       * bot fallback when joining an eligible waiting room).
       */
      quickMatch?: boolean;
      /**
       * Optional preferred minimum faan passed by Quick Match callers so the
       * room's initial rules align before `setRules` arrives.
       */
      faanMin?: number;
    }
  | { t: 'action'; action: WireAction }
  | { t: 'chat'; text: string }
  | { t: 'leave' }
  /** Client liveness ping — server replies with `{ t: 'pong' }`. */
  | { t: 'ping' }
  /** Host-only; server enforces seat-empty + between-hands phase. */
  | { t: 'seatBot'; seat: Seat; kind: SessionBotKind }
  /** Host-only; frees the seat for a joiner. */
  | { t: 'unseatBot'; seat: Seat }
  /** Host-only; transfers host privileges to another connected human seat between hands. */
  | { t: 'transferHost'; seat: Seat }
  /** Host-only; removes a guest or bot from a seat while in the waiting room. */
  | { t: 'kickSeat'; seat: Seat };

export interface SeatMatchStats {
  seat: Seat;
  displayName: string;
  isBot: boolean;
  score: number;
  wins: number;
  selfDrawWins: number;
  highestFaan: number;
}

export interface MatchSummary {
  matchLength: 'endless' | 'east' | 'full';
  totalHands: number;
  draws: number;
  windsCompleted: number;
  standings: SeatMatchStats[];
}

export interface SpectatorFrame {
  seq: number;
  state: GameState;
}

export type ServerMessage =
  | {
      t: 'state';
      state: GameState;
      you: Seat | 'spectator';
      /** Per-match secret reconnect token issued to seated players. */
      reconnectToken?: string;
      /** Server wire protocol version (`PROTOCOL_VERSION`). */
      protocolVersion?: number;
      /** Populated when a structured match (`east` / `full`) has completed. */
      matchSummary?: MatchSummary;
      /**
       * Bounded chronological ring buffer of recent spectator-projected hand
       * frames included on mid-hand spectator join for live DVR rewind.
       */
      recentFrames?: SpectatorFrame[];
      /**
       * Server clock (epoch ms) when the message was made. Every deadline in
       * the message is on that clock, so clients need it to work out the time
       * left when their own clock is wrong. Older servers leave it out.
       */
      serverNow?: number;
    }
  | {
      t: 'delta';
      events: Event[];
      state: GameState;
      /** See `serverNow` on `state`. */
      serverNow?: number;
    }
  | {
      t: 'lobby';
      players: PublicPlayer[];
      host: string | null;
      rules: RuleConfig;
      /**
       * Live count of non-seated spectator connections — defaults to 0 on
       * older servers.
       */
      viewers?: number;
      /**
       * Active quick-match countdown status, or null when inactive/cleared.
       */
      matchmaking?: QuickMatchStatus | null;
      /** See `serverNow` on `state`. */
      serverNow?: number;
    }
  | { t: 'error'; code: string; detail?: string }
  | { t: 'pong' }
  /**
   * Server-broadcast chat / emote.
   */
  | { t: 'chat'; from: Seat | 'spectator'; text: string; ts: number };

const cleanText = (max: number) =>
  z
    .string()
    .refine((s) => !hasControlCharacters(s), 'must not contain control characters')
    .transform((s) => s.trim())
    .pipe(z.string().min(1).max(max));

export const helloSchema = z.object({
  t: z.literal('hello'),
  playerId: cleanText(64),
  displayName: cleanText(32),
  matchCode: cleanText(16),
  spectate: z.boolean().optional(),
  reconnectToken: z.string().min(1).max(128).optional(),
  protocolVersion: z.number().int().positive().optional(),
  quickMatch: z.boolean().optional(),
  faanMin: z.number().int().min(0).max(13).optional(),
});

export const chatSchema = z.object({
  t: z.literal('chat'),
  text: cleanText(280),
});

export const leaveSchema = z.object({ t: z.literal('leave') });

export const pingSchema = z.object({ t: z.literal('ping') });

const seatLiteral = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);

export const seatBotSchema = z.object({
  t: z.literal('seatBot'),
  seat: seatLiteral,
  kind: botKindSchema,
});

export const unseatBotSchema = z.object({
  t: z.literal('unseatBot'),
  seat: seatLiteral,
});

export const transferHostSchema = z.strictObject({
  t: z.literal('transferHost'),
  seat: seatLiteral,
});

export const kickSeatSchema = z.strictObject({
  t: z.literal('kickSeat'),
  seat: seatLiteral,
});

const suitSchema = z.enum(['man', 'pin', 'sou']);
const suitRankSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
  z.literal(6),
  z.literal(7),
  z.literal(8),
  z.literal(9),
]);
const windSchema = z.enum(['E', 'S', 'W', 'N']);
const honorSchema = z.enum(['E', 'S', 'W', 'N', 'Z', 'F', 'B']);
const copySchema = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);
export const faanMinSchema = z.union([z.literal(0), z.literal(1), z.literal(3), z.literal(5)]);
export const faanMaxSchema = z.number().int().min(1).max(100);
export const payoutModeSchema = z.enum(['linear', 'hk-exponential']);
export const matchLengthSchema = z.enum(['endless', 'east', 'full']);

export const tileSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('suit'),
    suit: suitSchema,
    rank: suitRankSchema,
    copy: copySchema,
  }),
  z.strictObject({
    kind: z.literal('honor'),
    honor: honorSchema,
    copy: copySchema,
  }),
]);

const nonPassClaimSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('chi'), with: z.tuple([tileSchema, tileSchema]) }),
  z.strictObject({ kind: z.literal('peng') }),
  z.strictObject({ kind: z.literal('gang') }),
  z.strictObject({ kind: z.literal('hu') }),
]);

export const claimSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('pass') }),
  z.strictObject({ kind: z.literal('chi'), with: z.tuple([tileSchema, tileSchema]) }),
  z.strictObject({ kind: z.literal('peng') }),
  z.strictObject({ kind: z.literal('gang') }),
  z.strictObject({ kind: z.literal('hu') }),
]);

export const ruleConfigSchema = z.object({
  faanMin: faanMinSchema,
  faanMax: faanMaxSchema.optional(),
  allowSevenPairs: z.boolean(),
  allowThirteenOrphans: z.boolean(),
  extendedYaku: z.boolean().optional(),
  payoutMode: payoutModeSchema.optional(),
  discarderPaysAll: z.boolean().optional(),
  matchLength: matchLengthSchema.optional(),
  turnTimeoutMs: z.number().int().min(0).max(300_000),
  claimWindowMs: z.number().int().min(0).max(60_000),
  claimSoftWindowMs: z.number().int().min(0).max(120_000).optional(),
  claimHardWindowMs: z.number().int().min(0).max(120_000).optional(),
});

export const rulePatchSchema = z.strictObject({
  faanMin: faanMinSchema.optional(),
  faanMax: faanMaxSchema.optional(),
  allowSevenPairs: z.boolean().optional(),
  allowThirteenOrphans: z.boolean().optional(),
  extendedYaku: z.boolean().optional(),
  payoutMode: payoutModeSchema.optional(),
  discarderPaysAll: z.boolean().optional(),
  matchLength: matchLengthSchema.optional(),
  turnTimeoutMs: z.number().int().min(0).max(300_000).optional(),
  claimWindowMs: z.number().int().min(0).max(60_000).optional(),
  claimSoftWindowMs: z.number().int().min(0).max(120_000).optional(),
  claimHardWindowMs: z.number().int().min(0).max(120_000).optional(),
});

/**
 * Strictly validated wire actions allowed from clients.
 *
 * `resolveClaims` is intentionally excluded — it is a server-internal
 * engine action driven by `MatchSession` timers / all-submitted checks.
 */
const actionSchema = z.discriminatedUnion('t', [
  z.strictObject({
    t: z.literal('startHand'),
    seed: z.number().int(),
    dealer: seatLiteral.optional(),
    prevailingWind: windSchema.optional(),
    resetMatch: z.boolean().optional(),
  }),
  z.strictObject({ t: z.literal('setRules'), rules: rulePatchSchema }),
  z.strictObject({ t: z.literal('draw'), seat: seatLiteral }),
  z.strictObject({ t: z.literal('discard'), seat: seatLiteral, tile: tileSchema }),
  z.strictObject({ t: z.literal('declareClaim'), seat: seatLiteral, claim: claimSchema }),
  z.strictObject({ t: z.literal('declareGangConcealed'), seat: seatLiteral, tile: tileSchema }),
  z.strictObject({ t: z.literal('declareGangPromoted'), seat: seatLiteral, tile: tileSchema }),
  z.strictObject({ t: z.literal('declareWin'), seat: seatLiteral, selfDraw: z.boolean() }),
]);

export const actionEnvelopeSchema = z.object({
  t: z.literal('action'),
  action: actionSchema,
});

export const clientMessageSchema = z.union([
  helloSchema,
  actionEnvelopeSchema,
  chatSchema,
  leaveSchema,
  pingSchema,
  seatBotSchema,
  unseatBotSchema,
  transferHostSchema,
  kickSeatSchema,
]);

export type ParsedClientMessage = z.infer<typeof clientMessageSchema>;

/** Compact, non-stack-leaking error summary for wire `SCHEMA` rejections. */
function formatSchemaError(err: z.ZodError): string {
  const first = err.issues[0];
  if (!first) return 'invalid message schema';
  const path = first.path.length > 0 ? `${first.path.map(String).join('.')}: ` : '';
  return `${path}${first.message}`.slice(0, 160);
}

export function parseClientMessage(
  raw: unknown,
): { ok: true; msg: ClientMessage } | { ok: false; error: string } {
  const r = clientMessageSchema.safeParse(raw);
  if (!r.success) return { ok: false, error: formatSchemaError(r.error) };
  return { ok: true, msg: r.data as ClientMessage };
}

// ─── Server-to-client schemas ────────────────────────────────────────

const meldKindSchema = z.enum(['chi', 'peng', 'gang-exposed', 'gang-concealed', 'gang-promoted']);

export const meldSchema = z.object({
  kind: meldKindSchema,
  tiles: z.array(tileSchema),
  from: seatLiteral.optional(),
});

const discardEntrySchema = z.object({
  tile: tileSchema,
  from: seatLiteral,
});

const seatRecord = <T extends z.ZodType>(item: T) =>
  z.object({
    0: item,
    1: item,
    2: item,
    3: item,
  });

const partialSeatRecord = <T extends z.ZodType>(item: T) =>
  z.object({
    0: item.optional(),
    1: item.optional(),
    2: item.optional(),
    3: item.optional(),
  });

const diePairSchema = z.tuple([z.number().int(), z.number().int()]);

export const openingRollsSchema = z.object({
  dice: partialSeatRecord(diePairSchema),
  breakPosition: z.number().int(),
  fullRoll: z.boolean(),
});

export const claimRoundSchema = z.object({
  discard: discardEntrySchema,
  deadlineMs: z.number(),
  softExpiryMs: z.number().optional(),
  hardDeadlineMs: z.number().optional(),
  submitted: partialSeatRecord(claimSchema),
});

export const faanBreakdownSchema = z.object({
  name: z.string(),
  english: z.string(),
  faan: z.number(),
  tiles: z.array(tileSchema),
});

export const handResultSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('win'),
    winner: seatLiteral,
    from: seatLiteral,
    tile: tileSchema,
    selfDraw: z.boolean(),
    faan: z.number(),
    breakdown: z.array(faanBreakdownSchema),
  }),
  z.object({
    kind: z.literal('draw'),
    reason: z.literal('wall-empty'),
  }),
]);

export const gameStateSchema = z.object({
  phase: z.enum(['waiting', 'dealing', 'turn', 'awaitingClaims', 'resolved']),
  rules: ruleConfigSchema,
  seed: z.number(),
  prevailingWind: windSchema,
  dealer: seatLiteral,
  roundStartDealer: seatLiteral.optional(),
  turn: seatLiteral,
  hasDrawn: z.boolean(),
  drewThisTurn: z.boolean(),
  wall: z.array(tileSchema),
  deadWall: z.array(tileSchema),
  hands: seatRecord(z.array(tileSchema)),
  melds: seatRecord(z.array(meldSchema)),
  discards: seatRecord(z.array(tileSchema)),
  discardOrder: z.array(discardEntrySchema),
  lastDiscard: discardEntrySchema.optional(),
  pendingClaims: claimRoundSchema.optional(),
  pendingPromotedGang: z
    .object({
      seat: seatLiteral,
      tile: tileSchema,
      meldIdx: z.number().int().min(0),
    })
    .optional(),
  turnDeadlineMs: z.number().optional(),
  scoreboard: seatRecord(z.number()),
  lastResult: handResultSchema.optional(),
  openingRolls: openingRollsSchema.optional(),
  gangReplacementCount: z.number().int().min(0),
});

const claimResolutionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('pass') }),
  z.object({
    kind: z.literal('win'),
    seat: seatLiteral,
    claim: nonPassClaimSchema,
  }),
]);

export const engineEventSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('handStarted'), seed: z.number() }),
  z.object({ t: z.literal('opened'), rolls: openingRollsSchema }),
  z.object({ t: z.literal('rulesChanged'), rules: ruleConfigSchema }),
  z.object({ t: z.literal('drew'), seat: seatLiteral, tile: tileSchema }),
  z.object({ t: z.literal('discarded'), seat: seatLiteral, tile: tileSchema }),
  z.object({ t: z.literal('claimsOpened'), deadlineMs: z.number() }),
  z.object({ t: z.literal('claimsResolved'), result: claimResolutionSchema }),
  z.object({
    t: z.literal('gangDeclared'),
    seat: seatLiteral,
    kind: z.enum(['concealed', 'promoted', 'exposed']),
  }),
  z.object({
    t: z.literal('won'),
    seat: seatLiteral,
    from: seatLiteral,
    tile: tileSchema,
    selfDraw: z.boolean(),
    faan: z.number(),
    breakdown: z.array(faanBreakdownSchema),
  }),
  z.object({ t: z.literal('drawn-game'), reason: z.literal('wall-empty') }),
]);

export const publicPlayerSchema = z.object({
  playerId: z.string(),
  displayName: z.string(),
  seat: seatLiteral.nullable(),
  connected: z.boolean(),
  isBot: z.boolean(),
  botKind: botKindSchema.optional(),
});

const viewerSchema = z.union([seatLiteral, z.literal('spectator')]);

export const seatMatchStatsSchema = z.object({
  seat: seatLiteral,
  displayName: z.string(),
  isBot: z.boolean(),
  score: z.number(),
  wins: z.number().int().min(0),
  selfDrawWins: z.number().int().min(0),
  highestFaan: z.number().int().min(0),
});

export const matchSummarySchema = z.object({
  matchLength: matchLengthSchema,
  totalHands: z.number().int().min(0),
  draws: z.number().int().min(0),
  windsCompleted: z.number().int().min(0),
  standings: z.array(seatMatchStatsSchema),
});

export const spectatorFrameSchema = z.object({
  seq: z.number().int().min(0),
  state: gameStateSchema,
});

export const serverMessageSchema = z.discriminatedUnion('t', [
  z.object({
    t: z.literal('state'),
    state: gameStateSchema,
    you: viewerSchema,
    reconnectToken: z.string().optional(),
    protocolVersion: z.number().int().positive().optional(),
    matchSummary: matchSummarySchema.optional(),
    recentFrames: z.array(spectatorFrameSchema).max(MAX_SPECTATOR_HISTORY).optional(),
    serverNow: z.number().optional(),
  }),
  z.object({
    t: z.literal('delta'),
    events: z.array(engineEventSchema),
    state: gameStateSchema,
    serverNow: z.number().optional(),
  }),
  z.object({
    t: z.literal('lobby'),
    players: z.array(publicPlayerSchema),
    host: z.string().nullable(),
    rules: ruleConfigSchema,
    viewers: z.number().int().min(0).optional(),
    matchmaking: quickMatchStatusSchema.nullable().optional(),
    serverNow: z.number().optional(),
  }),
  z.object({
    t: z.literal('error'),
    code: z.string(),
    detail: z.string().optional(),
  }),
  z.object({ t: z.literal('pong') }),
  z.object({
    t: z.literal('chat'),
    from: viewerSchema,
    text: z.string(),
    ts: z.number(),
  }),
]);

export type ParsedServerMessage = z.infer<typeof serverMessageSchema>;

export function parseServerMessage(
  raw: unknown,
): { ok: true; msg: ServerMessage } | { ok: false; error: string } {
  const r = serverMessageSchema.safeParse(raw);
  if (!r.success) return { ok: false, error: formatSchemaError(r.error) };
  return { ok: true, msg: r.data as ServerMessage };
}

/**
 * Public summary of an active online match — surfaced by the server's
 * `GET /lobbies` endpoint and consumed by the client's lobby-browser UI.
 */
export interface LobbySummary {
  code: string;
  hostName: string | null;
  humanCount: number;
  botCount: number;
  totalSeats: 4;
  isInProgress: boolean;
  rules: RuleConfig;
  /** Live non-seated spectator count for this room (optional on older servers). */
  viewers?: number;
  /** Optional top-level rule metadata mirrors for fast lobby-browser badges & filtering. */
  matchLength?: 'endless' | 'east' | 'full';
  payoutMode?: 'linear' | 'hk-exponential';
  extendedYaku?: boolean;
  /** True when the room was opened as a Quick Match room; false for private/manual rooms. */
  quickMatch?: boolean;
  /** Server epoch ms deadline for an active quick-match countdown, if any. */
  quickMatchDeadlineMs?: number;
}

export const lobbySummarySchema = z.object({
  code: z.string().min(1).max(16),
  hostName: z.string().nullable(),
  humanCount: z.number().int().min(0).max(4),
  botCount: z.number().int().min(0).max(4),
  totalSeats: z.literal(4),
  isInProgress: z.boolean(),
  rules: ruleConfigSchema,
  viewers: z.number().int().min(0).optional(),
  matchLength: matchLengthSchema.optional(),
  payoutMode: payoutModeSchema.optional(),
  extendedYaku: z.boolean().optional(),
  quickMatch: z.boolean().optional(),
  quickMatchDeadlineMs: z.number().optional(),
});

/** Aggregate live lobby/player/spectator counts served by `GET /lobbies/summary`. */
export interface LobbyAggregateSummary {
  openLobbies: number;
  activeMatches: number;
  totalPlayers: number;
  totalViewers: number;
}

export const lobbyAggregateSchema = z.object({
  openLobbies: z.number().int().min(0),
  activeMatches: z.number().int().min(0),
  totalPlayers: z.number().int().min(0),
  totalViewers: z.number().int().min(0),
});

export interface ListLobbiesResponse {
  lobbies: LobbySummary[];
}

/** Single-room preview response served by `GET /lobbies/:code`. */
export interface LobbyRoomPreviewResponse {
  ok: true;
  lobby: LobbySummary;
}

export const lobbyRoomPreviewResponseSchema = z.object({
  ok: z.literal(true),
  lobby: lobbySummarySchema,
});

/** Request payload for `POST /quick-match`. */
export const quickMatchRequestSchema = z.strictObject({
  faanMin: faanMinSchema.optional(),
});

export type QuickMatchRequest = z.infer<typeof quickMatchRequestSchema>;

/** Response payload for `POST /quick-match`. */
export interface QuickMatchResponse {
  matchCode: string;
  created: boolean;
}

export const REPLAY_MODES = ['online', 'solo', 'lan'] as const;
export type ReplayMode = (typeof REPLAY_MODES)[number];
export const replayModeSchema = z.enum(REPLAY_MODES);

export const REPLAY_ENCODINGS = ['full', 'delta-v1'] as const;
export type ReplayEncoding = (typeof REPLAY_ENCODINGS)[number];
export const replayEncodingSchema = z.enum(REPLAY_ENCODINGS);

export const CLOUD_REPLAY_SORTS = ['recent', 'views', 'faan'] as const;
export type CloudReplaySort = (typeof CLOUD_REPLAY_SORTS)[number];
export const cloudReplaySortSchema = z.enum(CLOUD_REPLAY_SORTS);

const REPLAY_MAX_HANDS = 10_000;
const REPLAY_MAX_FAAN = 100;
const REPLAY_MAX_EVENTS_PER_FRAME = 32;

export const cloudReplaySummarySchema = z.strictObject({
  handsCount: z.number().int().min(0).max(REPLAY_MAX_HANDS),
  maxFaan: z.number().int().min(0).max(REPLAY_MAX_FAAN),
  mode: replayModeSchema,
});

export type CloudReplaySummary = z.infer<typeof cloudReplaySummarySchema>;

function dropPlayerId(player: unknown): unknown {
  if (typeof player !== 'object' || player === null) return player;
  const { playerId: _playerId, ...rest } = player as Record<string, unknown>;
  return rest;
}

/**
 * Strip persistent device ids from a replay header. Clients used to record them,
 * but nothing reads them, and a hello naming someone else's id can claim their seat.
 */
export function dropReplayPlayerIds<H extends object>(header: H): H {
  const { localPlayerId: _localPlayerId, ...rest } = header as Record<string, unknown>;
  const { players } = rest;
  if (typeof players === 'object' && players !== null) {
    rest.players = Object.fromEntries(
      Object.entries(players).map(([seat, player]) => [seat, dropPlayerId(player)]),
    );
  }
  return rest as H;
}

/** The replay header anyone may see: no device ids, and no code to a possibly private room. */
export function publicReplayHeader<H extends { matchCode: string; joinKind: string }>(
  header: H,
): H {
  return { ...dropReplayPlayerIds(header), matchCode: header.joinKind.toUpperCase() };
}

function isNonEmptyCompactFrames(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object' && value !== null) return Object.keys(value).length > 0;
  return false;
}

const replayFrameMetaSchema = z.looseObject({
  seq: z.number().int().min(0),
  ts: z.number().min(0).optional(),
  at: z.number().min(0).optional(),
  events: z.array(z.record(z.string(), z.unknown())).max(REPLAY_MAX_EVENTS_PER_FRAME),
});

const replayFrameMetaArraySchema = z.array(replayFrameMetaSchema).max(REPLAY_MAX_FRAMES);

const compactZippedFramesSchema = z.strictObject({
  v: z.literal(2),
  gz: z
    .string()
    .min(1)
    .refine((s) => s.trim().length > 0, 'gz must not be empty'),
});

const compactBareStreamSchema = z.strictObject({
  v: z.literal(1),
  base: z.record(z.string(), z.unknown()).nullable(),
  deltas: z.array(z.record(z.string(), z.unknown())).max(REPLAY_MAX_FRAMES),
});

const compactWrappedStreamSchema = z.strictObject({
  stream: compactBareStreamSchema,
  meta: replayFrameMetaArraySchema.optional(),
});

/**
 * Cloud replay share envelope (`POST /replays` & `GET /replays/:id`).
 * Mirrors the client's `ReplayEnvelope` (`{ version: 1, record: { header, frames, bookmarks } }`)
 * with an optional sanitized display `title`, optional `encoding` (`'full' | 'delta-v1'`),
 * optional precomputed `summary` for D1 list/filter parity, and optional `compactFrames`
 * for compact delta-encoded replays.
 */
const cloudReplayBodySchema = z
  .object({
    version: z.literal(1),
    title: cleanText(120).optional(),
    encoding: replayEncodingSchema.optional(),
    summary: cloudReplaySummarySchema.optional(),
    compactFrames: z.unknown().optional(),
    record: z.object({
      header: z.looseObject({
        id: z.string().min(1).max(64).optional(),
        matchCode: z.string().min(1).max(32),
        joinKind: replayModeSchema,
        startedAt: z.number(),
        endedAt: z.number(),
        durationMs: z.number().min(0),
        handsPlayed: z.number().int().min(0).max(REPLAY_MAX_HANDS),
        engineVersion: z.string().max(32).optional(),
        localDisplayName: z.string().max(64).optional(),
        // Released apps can't open their home screen once a replay without these is saved.
        localSeat: viewerSchema,
        players: seatRecord(
          z.looseObject({ displayName: z.string(), isBot: z.boolean() }).nullable(),
        ),
        finalScoreboard: seatRecord(z.number()),
        rules: ruleConfigSchema.optional(),
      }),
      frames: z
        .array(
          z.object({
            seq: z.number().int().min(0),
            ts: z.number().min(0),
            state: z.record(z.string(), z.unknown()),
            events: z.array(z.record(z.string(), z.unknown())).max(REPLAY_MAX_EVENTS_PER_FRAME),
          }),
        )
        .max(REPLAY_MAX_FRAMES)
        .default([]),
      frameMeta: replayFrameMetaArraySchema.optional(),
      bookmarks: z
        .array(
          z.object({
            seq: z.number().int().min(0),
            kind: z.string().min(1).max(32),
            label: z.string().max(120),
          }),
        )
        .max(500),
    }),
  })
  .superRefine((data, ctx) => {
    if (data.encoding === 'delta-v1') {
      const cf = data.compactFrames;
      if (typeof cf !== 'object' || cf === null || Array.isArray(cf)) {
        ctx.addIssue({
          code: 'custom',
          path: ['compactFrames'],
          message:
            'compactFrames must be { v: 2, gz }, { stream, meta? }, or { v: 1, base, deltas } when encoding is delta-v1',
        });
        return;
      }
      const obj = cf as Record<string, unknown>;
      if ('stream' in obj) {
        const wrapped = compactWrappedStreamSchema.safeParse(cf);
        if (!wrapped.success) {
          for (const issue of wrapped.error.issues) {
            ctx.addIssue({
              code: 'custom',
              path: ['compactFrames', ...issue.path],
              message: issue.message,
            });
          }
        }
        return;
      }
      if (obj.v === 2 && !('base' in obj) && !('deltas' in obj)) {
        const zipped = compactZippedFramesSchema.safeParse(cf);
        if (!zipped.success) {
          for (const issue of zipped.error.issues) {
            ctx.addIssue({
              code: 'custom',
              path: ['compactFrames', ...issue.path],
              message: issue.message,
            });
          }
        }
        return;
      }
      if ('v' in obj || 'base' in obj || 'deltas' in obj) {
        const bare = compactBareStreamSchema.safeParse(cf);
        if (!bare.success) {
          for (const issue of bare.error.issues) {
            ctx.addIssue({
              code: 'custom',
              path: ['compactFrames', ...issue.path],
              message: issue.message,
            });
          }
        }
        return;
      }
      ctx.addIssue({
        code: 'custom',
        path: ['compactFrames'],
        message:
          'compactFrames must be { v: 2, gz }, { stream, meta? }, or { v: 1, base, deltas } when encoding is delta-v1',
      });
      return;
    }

    if (data.record.frames.length === 0) {
      ctx.addIssue({
        code: 'too_small',
        origin: 'array',
        minimum: 1,
        inclusive: true,
        path: ['record', 'frames'],
        message: 'Array must contain at least 1 element(s)',
      });
    }
    if (data.compactFrames !== undefined && !isNonEmptyCompactFrames(data.compactFrames)) {
      ctx.addIssue({
        code: 'custom',
        path: ['compactFrames'],
        message: 'compactFrames must be a non-empty object or array',
      });
    } else if (Array.isArray(data.compactFrames) && data.compactFrames.length > REPLAY_MAX_FRAMES) {
      ctx.addIssue({
        code: 'too_big',
        origin: 'array',
        maximum: REPLAY_MAX_FRAMES,
        inclusive: true,
        path: ['compactFrames'],
        message: `Array must contain at most ${REPLAY_MAX_FRAMES} element(s)`,
      });
    } else if (
      typeof data.compactFrames === 'object' &&
      data.compactFrames !== null &&
      !Array.isArray(data.compactFrames)
    ) {
      const cf = data.compactFrames as Record<string, unknown>;
      for (const key of ['deltas', 'd'] as const) {
        const arr = cf[key];
        if (Array.isArray(arr) && arr.length > REPLAY_MAX_FRAMES) {
          ctx.addIssue({
            code: 'too_big',
            origin: 'array',
            maximum: REPLAY_MAX_FRAMES,
            inclusive: true,
            path: ['compactFrames', key],
            message: `Array must contain at most ${REPLAY_MAX_FRAMES} element(s)`,
          });
        }
      }
    }
  });

export const cloudReplayUploadSchema = z
  .unknown()
  .refine((val) => !hasDangerousObjectKeys(val), 'payload contains forbidden keys')
  .pipe(cloudReplayBodySchema);

export type CloudReplayUpload = z.infer<typeof cloudReplayUploadSchema>;

export interface CloudReplayCreateResponse {
  id: string;
  createdAt: number;
  /** One-time URL-safe deletion token returned on `201` creation when supported by D1. */
  deleteToken?: string;
}

export interface CloudReplayDeleteResponse {
  ok: true;
  id: string;
  deleted: true;
}

export const cloudReplayDeleteResponseSchema = z.object({
  ok: z.literal(true),
  id: z.string().regex(REPLAY_ID_RE),
  deleted: z.literal(true),
});

export interface CloudReplayResponse {
  id: string;
  createdAt: number;
  title: string | null;
  views: number;
  payload: Omit<CloudReplayUpload, 'title'>;
}

/** Lightweight metadata response served by `GET /replays/:id/meta` without full frame payloads. */
export interface CloudReplayMetaResponse {
  ok: true;
  id: string;
  title: string | null;
  createdAt: number;
  views: number;
  encoding: ReplayEncoding;
  byteLength: number;
  summary: CloudReplaySummary | null;
}

export const cloudReplayMetaResponseSchema = z.object({
  ok: z.literal(true),
  id: z.string().regex(REPLAY_ID_RE),
  title: z.string().nullable(),
  createdAt: z.number().int().min(0),
  views: z.number().int().min(0),
  encoding: replayEncodingSchema,
  byteLength: z.number().int().min(0),
  summary: cloudReplaySummarySchema.nullable(),
});

export interface CloudReplayListItem {
  id: string;
  createdAt: number;
  title: string | null;
  views: number;
  sizeBytes: number;
  /** Optional lightweight metadata extracted from the replay envelope. */
  handsCount?: number | null;
  maxFaan?: number | null;
  mode?: ReplayMode | null;
}

export const cloudReplayListItemSchema = z.object({
  id: z.string().regex(REPLAY_ID_RE),
  createdAt: z.number().int().min(0),
  title: z.string().nullable(),
  views: z.number().int().min(0),
  sizeBytes: z.number().int().min(0),
  handsCount: z.number().int().min(0).nullable().optional(),
  maxFaan: z.number().int().min(0).nullable().optional(),
  mode: replayModeSchema.nullable().optional(),
});

export interface CloudReplayListResponse {
  replays: CloudReplayListItem[];
  /** Total matching replays across all pages for the active filter set. */
  totalCount?: number;
  /** True when additional replays exist past `offset + replays.length`. */
  hasMore?: boolean;
}

export const cloudReplayListResponseSchema = z.object({
  replays: z.array(cloudReplayListItemSchema),
  totalCount: z.number().int().min(0).optional(),
  hasMore: z.boolean().optional(),
});

/** Match codes: 5 chars from a confusion-resistant alphabet (no 0/O/1/I/L). */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function generateMatchCode(rand: () => number = Math.random): string {
  let s = '';
  for (let i = 0; i < 5; i++) {
    s += CODE_ALPHABET[Math.floor(rand() * CODE_ALPHABET.length)];
  }
  return s;
}

export function isValidMatchCode(code: string): boolean {
  if (code.length !== 5) return false;
  return [...code].every((c) => CODE_ALPHABET.includes(c));
}

/**
 * Trim and uppercase a candidate match code, returning the canonical 5-char
 * code if valid or `null` otherwise.
 */
export function normalizeMatchCode(raw: string): string | null {
  const normalized = raw.trim().toUpperCase();
  return isValidMatchCode(normalized) ? normalized : null;
}

/**
 * Play-statistics beacon (`POST /stats/event` on the Worker).
 */
export const STATS_MODES = ['solo', 'online', 'lan', 'tutorial'] as const;
export const STATS_PLATFORMS = ['web', 'android', 'ios', 'other'] as const;

const statsId = z.string().min(1).max(64);
const statsBase = {
  player: statsId,
  platform: z.enum(STATS_PLATFORMS),
  appVersion: z.string().max(32).optional(),
};
const statsMatch = {
  ...statsBase,
  match: statsId,
  mode: z.enum(STATS_MODES),
  /** Online / LAN room code, or the lesson id for a tutorial. */
  room: z.string().max(32).optional(),
  humans: z.number().int().min(0).max(4).optional(),
  bots: z.number().int().min(0).max(4).optional(),
  botKinds: z.array(botKindSchema).max(4).optional(),
};
const count = z.number().int().min(0).max(1_000_000);

export const statsEventSchema = z.discriminatedUnion('k', [
  z.object({ k: z.literal('visit'), ...statsBase }),
  z.object({ k: z.literal('tutorial'), ...statsMatch }),
  z.object({ k: z.literal('handStart'), ...statsMatch }),
  /** Got as far as the waiting room, or as discarding a tile of their own. */
  z.object({ k: z.literal('progress'), ...statsMatch, step: z.enum(['table', 'discard']) }),
  z.object({
    k: z.literal('handEnd'),
    ...statsMatch,
    seed: z.number().int().optional(),
    handNo: count.optional(),
    outcome: z.enum(['win', 'draw']),
    /** Relative to the reporting player; absent on a drawn game. */
    winner: z.enum(['me', 'human', 'bot']).optional(),
    selfDraw: z.boolean().optional(),
    faan: z.number().int().min(0).max(100).optional(),
    patterns: z.array(z.string().max(48)).max(24).optional(),
    durationMs: z.number().int().min(0).max(86_400_000).optional(),
    discards: count.optional(),
  }),
]);

export type StatsEvent = z.infer<typeof statsEventSchema>;

export function parseStatsEvent(
  raw: unknown,
): { ok: true; event: StatsEvent } | { ok: false; error: string } {
  const r = statsEventSchema.safeParse(raw);
  return r.success ? { ok: true, event: r.data } : { ok: false, error: formatSchemaError(r.error) };
}

export type { Action, Claim, Event, GameState, RuleConfig, Seat };
