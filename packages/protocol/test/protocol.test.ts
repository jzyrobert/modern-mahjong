import { DEFAULT_RULES, emptyState, type RuleConfig, startHand } from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  BOT_NAME_POOL,
  botDisplayName,
  CLOUD_REPLAY_SORTS,
  type ClientMessage,
  type CloudReplayDeleteResponse,
  type CloudReplayListItem,
  type CloudReplayListResponse,
  type CloudReplayMetaResponse,
  type CloudReplaySort,
  type CloudReplaySummary,
  CODE_ALPHABET,
  clientMessageSchema,
  cloudReplayDeleteResponseSchema,
  type cloudReplayListItemSchema,
  cloudReplayListResponseSchema,
  cloudReplayMetaResponseSchema,
  cloudReplaySortSchema,
  cloudReplaySummarySchema,
  cloudReplayUploadSchema,
  generateMatchCode,
  hasControlCharacters,
  hasDangerousObjectKeys,
  isValidMatchCode,
  type LobbyAggregateSummary,
  type LobbyRoomPreviewResponse,
  type LobbySummary,
  lobbyAggregateSchema,
  lobbyRoomPreviewResponseSchema,
  lobbySummarySchema,
  MAX_SPECTATOR_HISTORY,
  normalizeMatchCode,
  PROTOCOL_VERSION,
  parseClientMessage,
  parseServerMessage,
  parseStatsEvent,
  pickRandomBotName,
  type QuickMatchRequest,
  quickMatchRequestSchema,
  REPLAY_ENCODINGS,
  REPLAY_MAX_BYTES,
  REPLAY_MAX_FRAMES,
  REPLAY_MODES,
  type ReplayEncoding,
  type ReplayMode,
  replayEncodingSchema,
  replayModeSchema,
  ruleConfigSchema,
  rulePatchSchema,
  type ServerMessage,
  type SpectatorFrame,
  type StatsEvent,
  sanitizeWireText,
  serverMessageSchema,
  spectatorFrameSchema,
  statsEventSchema,
} from '../src/index.js';

describe('protocol — match codes', () => {
  it('generated codes are valid', () => {
    for (let i = 0; i < 100; i++) {
      const c = generateMatchCode();
      expect(isValidMatchCode(c)).toBe(true);
      expect(c.length).toBe(5);
    }
  });

  it('alphabet excludes confusing chars', () => {
    expect(CODE_ALPHABET).not.toMatch(/[01OIL]/);
  });

  it('rejects malformed codes', () => {
    expect(isValidMatchCode('ABC')).toBe(false);
    expect(isValidMatchCode('AB0CD')).toBe(false);
    expect(isValidMatchCode('AB1CD')).toBe(false);
  });
});

describe('protocol — bot naming helpers', () => {
  it('formats bot display names from BOT_LABELS and SESSION_BOT_LABELS', () => {
    expect(botDisplayName('passive')).toBe('Bot (Easy)');
    expect(botDisplayName('simple')).toBe('Bot (Standard)');
    expect(botDisplayName('heuristic')).toBe('Bot (Smart)');
    expect(botDisplayName('strong')).toBe('Bot (Master)');
  });

  it('has 18 unique short names and picks unused names safely', () => {
    expect(BOT_NAME_POOL).toHaveLength(18);
    const taken = BOT_NAME_POOL.slice(0, -1);
    expect(pickRandomBotName(taken, () => 0)).toBe(BOT_NAME_POOL[BOT_NAME_POOL.length - 1]);
    expect(pickRandomBotName(BOT_NAME_POOL, () => 0)).toBe(BOT_NAME_POOL[0]);
  });
});

describe('protocol — message parsing', () => {
  const sampleSuitTile = { kind: 'suit', suit: 'man', rank: 5, copy: 0 } as const;
  const sampleHonorTile = { kind: 'honor', honor: 'E', copy: 0 } as const;

  it('accepts a well-formed hello (with optional spectate, reconnectToken, protocolVersion)', () => {
    const r = parseClientMessage({
      t: 'hello',
      playerId: 'p1',
      displayName: '  me  ',
      matchCode: 'ABCDE',
      spectate: true,
      reconnectToken: 'tok-123',
      protocolVersion: PROTOCOL_VERSION,
    });
    expect(r.ok).toBe(true);
    if (r.ok && r.msg.t === 'hello') {
      expect(r.msg.displayName).toBe('me');
      expect(r.msg.protocolVersion).toBe(PROTOCOL_VERSION);
    }
  });

  it('rejects missing fields, whitespace-only text, and control/bidi characters', () => {
    expect(parseClientMessage({ t: 'hello', playerId: 'p1' }).ok).toBe(false);
    expect(
      parseClientMessage({ t: 'hello', playerId: 'p1', displayName: '   ', matchCode: 'ABCDE' }).ok,
    ).toBe(false);
    expect(
      parseClientMessage({
        t: 'hello',
        playerId: 'p1',
        displayName: 'Alice\u0000',
        matchCode: 'ABCDE',
      }).ok,
    ).toBe(false);
    expect(
      parseClientMessage({
        t: 'hello',
        playerId: 'p1',
        displayName: 'Alice\u202E',
        matchCode: 'ABCDE',
      }).ok,
    ).toBe(false);
    expect(parseClientMessage({ t: 'chat', text: '   ' }).ok).toBe(false);
    expect(parseClientMessage({ t: 'chat', text: 'line1\nline2' }).ok).toBe(false);
    expect(parseClientMessage({ t: 'chat', text: 'x'.repeat(281) }).ok).toBe(false);
    expect(parseClientMessage(null).ok).toBe(false);

    expect(hasControlCharacters('hello\u0007')).toBe(true);
    expect(hasControlCharacters('hello')).toBe(false);
    expect(sanitizeWireText('  hi\u202E\n ')).toBe('hi');
  });

  it('accepts chat, leave, and ping messages and trims chat text', () => {
    const chat = parseClientMessage({ t: 'chat', text: '  nice hand  ' });
    expect(chat.ok).toBe(true);
    if (chat.ok && chat.msg.t === 'chat') expect(chat.msg.text).toBe('nice hand');
    expect(parseClientMessage({ t: 'leave' }).ok).toBe(true);
    expect(parseClientMessage({ t: 'ping' }).ok).toBe(true);
  });

  it('accepts every client-allowed action discriminator with valid strict payloads', () => {
    const cases = [
      { t: 'startHand', seed: 0 },
      { t: 'startHand', seed: 1, dealer: 2, prevailingWind: 'S' },
      { t: 'startHand', seed: 2, resetMatch: true },
      {
        t: 'setRules',
        rules: {
          faanMin: 3,
          faanMax: 13,
          extendedYaku: true,
          payoutMode: 'hk-exponential',
          discarderPaysAll: false,
          matchLength: 'east',
          turnTimeoutMs: 20_000,
        },
      },
      { t: 'draw', seat: 0 },
      { t: 'discard', seat: 1, tile: sampleHonorTile },
      { t: 'declareClaim', seat: 2, claim: { kind: 'pass' } },
      {
        t: 'declareClaim',
        seat: 1,
        claim: {
          kind: 'chi',
          with: [sampleSuitTile, { kind: 'suit', suit: 'man', rank: 6, copy: 0 }],
        },
      },
      { t: 'declareClaim', seat: 2, claim: { kind: 'peng' } },
      { t: 'declareClaim', seat: 2, claim: { kind: 'gang' } },
      { t: 'declareClaim', seat: 2, claim: { kind: 'hu' } },
      { t: 'declareGangConcealed', seat: 3, tile: sampleHonorTile },
      { t: 'declareGangPromoted', seat: 0, tile: sampleSuitTile },
      { t: 'declareWin', seat: 1, selfDraw: true },
    ];
    for (const action of cases) {
      const r = parseClientMessage({ t: 'action', action });
      expect(r.ok, `action.t=${action.t}`).toBe(true);
    }
  });

  it('rejects server-only resolveClaims over the wire', () => {
    const r = parseClientMessage({
      t: 'action',
      action: { t: 'resolveClaims', nowMs: 1700000000000 },
    });
    expect(r.ok).toBe(false);
  });

  it('rejects malformed tile, claim, and rules payloads', () => {
    expect(
      parseClientMessage({ t: 'action', action: { t: 'discard', seat: 0, tile: {} } }).ok,
    ).toBe(false);
    expect(
      parseClientMessage({
        t: 'action',
        action: { t: 'discard', seat: 0, tile: { kind: 'suit', suit: 'man', rank: 10, copy: 0 } },
      }).ok,
    ).toBe(false);
    expect(
      parseClientMessage({
        t: 'action',
        action: { t: 'declareClaim', seat: 1, claim: { kind: 'chi' } },
      }).ok,
    ).toBe(false);
    expect(
      parseClientMessage({
        t: 'action',
        action: { t: 'declareClaim', seat: 1, claim: { kind: 'chi', with: [sampleSuitTile] } },
      }).ok,
    ).toBe(false);
    expect(
      parseClientMessage({
        t: 'action',
        action: { t: 'setRules', rules: { faanMin: 99 } },
      }).ok,
    ).toBe(false);
    expect(
      parseClientMessage({
        t: 'action',
        action: { t: 'setRules', rules: { turnTimeoutMs: -500 } },
      }).ok,
    ).toBe(false);
    expect(
      parseClientMessage({
        t: 'action',
        action: { t: 'setRules', rules: { extraProp: 'evil' } },
      }).ok,
    ).toBe(false);
    expect(
      parseClientMessage({
        t: 'action',
        action: { t: 'setRules', rules: { faanMax: 0 } },
      }).ok,
    ).toBe(false);
    expect(
      parseClientMessage({
        t: 'action',
        action: { t: 'setRules', rules: { faanMax: 101 } },
      }).ok,
    ).toBe(false);
    expect(
      parseClientMessage({
        t: 'action',
        action: { t: 'setRules', rules: { payoutMode: 'bogus' } },
      }).ok,
    ).toBe(false);
    expect(
      parseClientMessage({
        t: 'action',
        action: { t: 'setRules', rules: { matchLength: 'quarter' } },
      }).ok,
    ).toBe(false);
    expect(
      parseClientMessage({
        t: 'action',
        action: { t: 'setRules', rules: { extendedYaku: 'yes' } },
      }).ok,
    ).toBe(false);
    expect(
      parseClientMessage({
        t: 'action',
        action: { t: 'startHand', seed: 1, resetMatch: 'yes' },
      }).ok,
    ).toBe(false);
  });

  it('rejects an action envelope with no action body or unknown discriminator', () => {
    expect(parseClientMessage({ t: 'action' }).ok).toBe(false);
    expect(
      parseClientMessage({ t: 'action', action: { t: 'discardX', seat: 0, tile: sampleHonorTile } })
        .ok,
    ).toBe(false);
  });

  it('rejects invalid seat values and missing declareWin.selfDraw', () => {
    expect(parseClientMessage({ t: 'action', action: { t: 'draw', seat: 'foo' } }).ok).toBe(false);
    expect(parseClientMessage({ t: 'action', action: { t: 'draw', seat: 4 } }).ok).toBe(false);
    expect(parseClientMessage({ t: 'action', action: { t: 'draw', seat: -1 } }).ok).toBe(false);
    expect(parseClientMessage({ t: 'action', action: { t: 'declareWin', seat: 0 } }).ok).toBe(
      false,
    );
  });

  it('returns compact non-JSON error messages on failure', () => {
    const r = parseClientMessage({ t: 'hello', playerId: '' });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.length).toBeLessThanOrEqual(160);
      expect(r.error).not.toContain('\n');
    }
  });

  it('accepts valid seatBot / unseatBot / transferHost / kickSeat and rejects invalid ones', () => {
    expect(parseClientMessage({ t: 'seatBot', seat: 1, kind: 'heuristic' }).ok).toBe(true);
    expect(parseClientMessage({ t: 'seatBot', seat: 1, kind: 'strong' }).ok).toBe(true);
    expect(parseClientMessage({ t: 'seatBot', seat: 4, kind: 'heuristic' }).ok).toBe(false);
    expect(parseClientMessage({ t: 'seatBot', seat: 1, kind: 'genius' }).ok).toBe(false);
    expect(parseClientMessage({ t: 'unseatBot', seat: 2 }).ok).toBe(true);
    expect(parseClientMessage({ t: 'transferHost', seat: 1 }).ok).toBe(true);
    expect(parseClientMessage({ t: 'transferHost', seat: 4 }).ok).toBe(false);
    expect(parseClientMessage({ t: 'transferHost', seat: 1, extra: true }).ok).toBe(false);
    expect(parseClientMessage({ t: 'kickSeat', seat: 2 }).ok).toBe(true);
    expect(parseClientMessage({ t: 'kickSeat', seat: -1 }).ok).toBe(false);
    expect(parseClientMessage({ t: 'kickSeat', seat: 2, reason: 'spam' }).ok).toBe(false);
  });
});

describe('protocol — serverMessageSchema contract', () => {
  it('validates all ServerMessage variants after JSON round-trip', () => {
    const started = startHand(emptyState(DEFAULT_RULES), 5, 0);
    const messages = [
      {
        t: 'state',
        state: started.state,
        you: 0,
        reconnectToken: 'tok-1',
        protocolVersion: PROTOCOL_VERSION,
      },
      {
        t: 'state',
        state: started.state,
        you: 'spectator',
        protocolVersion: PROTOCOL_VERSION,
        recentFrames: [{ seq: 0, state: started.state }],
        serverNow: 1_800_000_000_000,
      },
      {
        t: 'delta',
        events: started.events,
        state: started.state,
      },
      {
        t: 'delta',
        events: started.events,
        state: started.state,
        serverNow: 1_800_000_000_000,
      },
      {
        t: 'lobby',
        players: [],
        host: null,
        rules: DEFAULT_RULES,
        matchmaking: { deadlineMs: 1_800_000_020_000, totalMs: 20_000 },
        serverNow: 1_800_000_000_000,
      },
      {
        t: 'lobby',
        players: [
          { playerId: 'p0', displayName: 'Host', seat: 0, connected: true, isBot: false },
          {
            playerId: 'bot-1',
            displayName: 'Aiko',
            seat: 1,
            connected: false,
            isBot: true,
            botKind: 'heuristic',
          },
        ],
        host: 'p0',
        rules: { ...DEFAULT_RULES, extendedYaku: true },
        viewers: 2,
      },
      { t: 'error', code: 'VERSION', detail: 'upgrade client' },
      { t: 'pong' },
      { t: 'chat', from: 'spectator', text: 'glhf', ts: 1700000000000 },
    ];

    for (const msg of messages) {
      const roundTripped = JSON.parse(JSON.stringify(msg));
      const parsed = parseServerMessage(roundTripped);
      expect(parsed.ok, `msg.t=${msg.t}`).toBe(true);
      if (parsed.ok && 'serverNow' in msg) {
        expect(parsed.msg).toHaveProperty('serverNow', msg.serverNow);
      }
    }
  });

  it('rejects malformed server messages', () => {
    expect(serverMessageSchema.safeParse({ t: 'unknown' }).success).toBe(false);
    expect(parseServerMessage({ t: 'error' }).ok).toBe(false);
    expect(parseServerMessage({ t: 'chat', from: 5, text: 'hi', ts: 1 }).ok).toBe(false);
    expect(parseServerMessage({ t: 'state', you: 0, state: { phase: 'bogus' } }).ok).toBe(false);
    const started = startHand(emptyState(DEFAULT_RULES), 5, 0);
    const tooManyRecent = Array.from({ length: MAX_SPECTATOR_HISTORY + 1 }, (_, seq) => ({
      seq,
      state: started.state,
    }));
    expect(
      parseServerMessage({
        t: 'state',
        you: 'spectator',
        state: started.state,
        recentFrames: tooManyRecent,
      }).ok,
    ).toBe(false);
  });
});

describe('protocol — quickMatchRequestSchema', () => {
  it('accepts empty object and valid faanMin values, rejects invalid fields', () => {
    expect(quickMatchRequestSchema.safeParse({}).success).toBe(true);
    for (const faanMin of [0, 1, 3, 5]) {
      expect(quickMatchRequestSchema.safeParse({ faanMin }).success).toBe(true);
    }
    expect(quickMatchRequestSchema.safeParse({ faanMin: 2 }).success).toBe(false);
    expect(quickMatchRequestSchema.safeParse({ faanMin: '3' }).success).toBe(false);
    expect(quickMatchRequestSchema.safeParse({ extra: true }).success).toBe(false);
  });
});

describe('protocol — lobbySummarySchema', () => {
  it('validates enriched LobbySummary payloads with rule metadata and rejects malformed fields', () => {
    const valid = {
      code: 'ABCDE',
      hostName: 'Alice',
      humanCount: 2,
      botCount: 1,
      totalSeats: 4,
      isInProgress: false,
      rules: {
        ...DEFAULT_RULES,
        matchLength: 'east',
        payoutMode: 'hk-exponential',
        extendedYaku: true,
      },
      matchLength: 'east',
      payoutMode: 'hk-exponential',
      extendedYaku: true,
      viewers: 3,
    };
    expect(lobbySummarySchema.safeParse(valid).success).toBe(true);
    expect(lobbySummarySchema.safeParse({ ...valid, matchLength: 'quarter' }).success).toBe(false);
    expect(lobbySummarySchema.safeParse({ ...valid, totalSeats: 3 }).success).toBe(false);
    expect(lobbySummarySchema.safeParse({ ...valid, viewers: -1 }).success).toBe(false);
  });
});

describe('protocol — lobbyAggregateSchema', () => {
  it('validates aggregate lobby counts and rejects negative or non-integer values', () => {
    expect(
      lobbyAggregateSchema.safeParse({
        openLobbies: 2,
        activeMatches: 5,
        totalPlayers: 14,
        totalViewers: 7,
      }).success,
    ).toBe(true);
    expect(
      lobbyAggregateSchema.safeParse({
        openLobbies: -1,
        activeMatches: 0,
        totalPlayers: 0,
        totalViewers: 0,
      }).success,
    ).toBe(false);
    expect(
      lobbyAggregateSchema.safeParse({
        openLobbies: 1.5,
        activeMatches: 0,
        totalPlayers: 0,
        totalViewers: 0,
      }).success,
    ).toBe(false);
  });
});

describe('protocol — cloudReplayUploadSchema', () => {
  const TABLE = {
    localSeat: 0,
    players: { 0: null, 1: null, 2: null, 3: null },
    finalScoreboard: { 0: 0, 1: 0, 2: 0, 3: 0 },
  };

  it('accepts valid replay envelopes and rejects empty frames or control-char titles', () => {
    const valid = {
      version: 1,
      title: '  Great Hand  ',
      record: {
        header: {
          matchCode: 'ABCDE',
          joinKind: 'online',
          startedAt: 1000,
          endedAt: 2000,
          durationMs: 1000,
          handsPlayed: 1,
          ...TABLE,
        },
        frames: [{ seq: 0, ts: 0, state: { phase: 'waiting' }, events: [] }],
        bookmarks: [{ seq: 0, kind: 'hand-start', label: 'Start' }],
      },
    };
    const parsed = cloudReplayUploadSchema.safeParse(valid);
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.title).toBe('Great Hand');

    expect(
      cloudReplayUploadSchema.safeParse({ ...valid, record: { ...valid.record, frames: [] } })
        .success,
    ).toBe(false);
    expect(cloudReplayUploadSchema.safeParse({ ...valid, title: 'bad\x00title' }).success).toBe(
      false,
    );
    expect(cloudReplayUploadSchema.safeParse({ ...valid, version: 2 }).success).toBe(false);

    // Size cap (512 KiB) & frame cap (<= REPLAY_MAX_FRAMES = 2000) and recursive prototype-pollution key rejection.
    expect(REPLAY_MAX_BYTES).toBe(512 * 1024);
    expect(REPLAY_MAX_FRAMES).toBe(2000);
    const tooManyFrames = Array.from({ length: REPLAY_MAX_FRAMES + 1 }, (_, i) => ({
      seq: i,
      ts: i,
      state: {},
      events: [],
    }));
    expect(
      cloudReplayUploadSchema.safeParse({
        ...valid,
        record: { ...valid.record, frames: tooManyFrames },
      }).success,
    ).toBe(false);

    const polluted = JSON.parse(
      JSON.stringify(valid).replace('"phase":"waiting"', '"__proto__":{"polluted":true}'),
    );
    expect(hasDangerousObjectKeys(polluted)).toBe(true);
    expect(cloudReplayUploadSchema.safeParse(polluted).success).toBe(false);
    expect(hasDangerousObjectKeys({ nested: { constructor: {} } })).toBe(true);
    expect(hasDangerousObjectKeys({ nested: { prototype: {} } })).toBe(true);
    expect(hasDangerousObjectKeys(valid)).toBe(false);
  });

  it('requires the seats and scores that released apps read from every saved header', () => {
    const upload = (header: object) => ({
      version: 1,
      record: {
        header: {
          matchCode: 'ABCDE',
          joinKind: 'online',
          startedAt: 1000,
          endedAt: 2000,
          durationMs: 1000,
          handsPlayed: 1,
          ...TABLE,
          ...header,
        },
        frames: [{ seq: 0, ts: 0, state: { phase: 'waiting' }, events: [] }],
        bookmarks: [],
      },
    });
    const accepts = (header: object) => cloudReplayUploadSchema.safeParse(upload(header)).success;

    expect(accepts({})).toBe(true);
    // Apps older than the redaction of player ids still send them along.
    const ann = { playerId: 'p1', displayName: 'Ann', isBot: false };
    expect(accepts({ localSeat: 'spectator', players: { ...TABLE.players, 0: ann } })).toBe(true);

    expect(accepts({ finalScoreboard: undefined })).toBe(false);
    expect(accepts({ finalScoreboard: { 0: 1, 1: -1 } })).toBe(false);
    expect(accepts({ localSeat: undefined })).toBe(false);
    expect(accepts({ players: undefined })).toBe(false);
    expect(accepts({ players: { ...TABLE.players, 2: { isBot: true } } })).toBe(false);
  });

  it('supports compact delta-v1 envelopes, optional summary bounds, and preserves full-encoding validation', () => {
    const baseRecord = {
      header: {
        matchCode: 'HK888',
        joinKind: 'online' as const,
        startedAt: 1000,
        endedAt: 5000,
        durationMs: 4000,
        handsPlayed: 4,
        ...TABLE,
      },
      frames: [],
      bookmarks: [{ seq: 0, kind: 'hand-start', label: 'East 1' }],
    };

    // Valid compact delta-v1 with bare { v: 1, base, deltas }, summary, and empty record.frames.
    const compactObj = cloudReplayUploadSchema.safeParse({
      version: 1,
      title: 'Compact Delta Match',
      encoding: 'delta-v1',
      summary: { handsCount: 4, maxFaan: 8, mode: 'online' },
      compactFrames: { v: 1, base: { seq: 0, state: { phase: 'playing' } }, deltas: [{ seq: 1 }] },
      record: baseRecord,
    });
    expect(compactObj.success).toBe(true);
    if (compactObj.success) {
      expect(compactObj.data.encoding).toBe('delta-v1');
      expect(compactObj.data.summary).toEqual({ handsCount: 4, maxFaan: 8, mode: 'online' });
      expect(compactObj.data.record.frames).toEqual([]);
    }

    // Valid compact delta-v1 with wrapped { stream, meta? } and omitted record.frames (defaults to []).
    const compactWrapped = cloudReplayUploadSchema.safeParse({
      version: 1,
      encoding: 'delta-v1',
      compactFrames: {
        stream: { v: 1, base: {}, deltas: [] },
        meta: [{ seq: 0, ts: 0, events: [] }],
      },
      record: { header: baseRecord.header, bookmarks: baseRecord.bookmarks },
    });
    expect(compactWrapped.success).toBe(true);
    if (compactWrapped.success) {
      expect(compactWrapped.data.record.frames).toEqual([]);
    }

    // Valid compact delta-v1 with zipped { v: 2, gz } and bare { v: 1, base: null, deltas: [] }.
    expect(
      cloudReplayUploadSchema.safeParse({
        version: 1,
        encoding: 'delta-v1',
        compactFrames: { v: 2, gz: 'H4sIAAAAAAAAA6tWKkktLgEAL7w0eAkAAAA=' },
        record: baseRecord,
      }).success,
    ).toBe(true);
    expect(
      cloudReplayUploadSchema.safeParse({
        version: 1,
        encoding: 'delta-v1',
        compactFrames: { v: 1, base: null, deltas: [] },
        record: baseRecord,
      }).success,
    ).toBe(true);

    // Explicit encoding: 'full' still requires >= 1 frame in record.frames.
    expect(
      cloudReplayUploadSchema.safeParse({
        version: 1,
        encoding: 'full',
        record: baseRecord,
      }).success,
    ).toBe(false);
    expect(
      cloudReplayUploadSchema.safeParse({
        version: 1,
        encoding: 'full',
        summary: { handsCount: 4, maxFaan: 0, mode: 'solo' },
        record: {
          ...baseRecord,
          frames: [{ seq: 0, ts: 0, state: { phase: 'waiting' }, events: [] }],
        },
      }).success,
    ).toBe(true);

    // Invalid delta-v1 compactFrames (missing, null, primitive, empty object, empty array,
    // unrecognized shapes, > REPLAY_MAX_FRAMES).
    for (const badCompact of [
      undefined,
      null,
      '',
      'raw',
      42,
      {},
      [],
      [1],
      { bogus: 1 },
      { base: { seq: 0 }, deltas: [] },
      { v: 2, gz: '' },
      { v: 2, gz: '   ' },
      { v: 2, gz: 123 },
      { v: 2, gz: 'abc', extra: 1 },
      { v: 1, base: {}, deltas: [], extra: 1 },
      { stream: { v: 1, base: {}, deltas: [] }, extra: 1 },
      { stream: { v: 2, base: {}, deltas: [] } },
      { stream: { v: 1, base: {}, deltas: [] }, meta: 'bad' },
    ]) {
      expect(
        cloudReplayUploadSchema.safeParse({
          version: 1,
          encoding: 'delta-v1',
          ...(badCompact !== undefined ? { compactFrames: badCompact } : {}),
          record: baseRecord,
        }).success,
        `expected rejection for ${JSON.stringify(badCompact)}`,
      ).toBe(false);
    }
    expect(
      cloudReplayUploadSchema.safeParse({
        version: 1,
        encoding: 'delta-v1',
        compactFrames: Array.from({ length: REPLAY_MAX_FRAMES + 1 }, (_, seq) => ({ seq })),
        record: baseRecord,
      }).success,
    ).toBe(false);

    // Non-delta-v1 rejects malformed compactFrames.
    expect(
      cloudReplayUploadSchema.safeParse({
        version: 1,
        encoding: 'full',
        compactFrames: {},
        record: {
          ...baseRecord,
          frames: [{ seq: 0, ts: 0, state: {}, events: [] }],
        },
      }).success,
    ).toBe(false);

    // Prototype-pollution keys nested inside compactFrames are rejected.
    const pollutedCompact = JSON.parse(
      '{"version":1,"encoding":"delta-v1","compactFrames":{"v":1,"base":{"__proto__":{"pwn":true}},"deltas":[]},"record":{"header":{"matchCode":"HK888","joinKind":"online","startedAt":1,"endedAt":2,"durationMs":1,"handsPlayed":1,"localSeat":0,"players":{"0":null,"1":null,"2":null,"3":null},"finalScoreboard":{"0":0,"1":0,"2":0,"3":0}},"frames":[],"bookmarks":[]}}',
    );
    expect(cloudReplayUploadSchema.safeParse(pollutedCompact).success).toBe(false);

    // Oversized object-shaped compactFrames.deltas and compactFrames.d arrays (> REPLAY_MAX_FRAMES) are rejected.
    const oversizedDeltas = Array.from({ length: REPLAY_MAX_FRAMES + 1 }, () => ({}));
    expect(
      cloudReplayUploadSchema.safeParse({
        version: 1,
        encoding: 'delta-v1',
        compactFrames: { v: 1, base: {}, deltas: oversizedDeltas },
        record: baseRecord,
      }).success,
    ).toBe(false);
    expect(
      cloudReplayUploadSchema.safeParse({
        version: 1,
        encoding: 'delta-v1',
        compactFrames: { v: 1, base: {}, d: oversizedDeltas },
        record: baseRecord,
      }).success,
    ).toBe(false);

    // Caps: header.handsPlayed <= 10_000, frames[*].events <= 32, frameMeta[*].events <= 32,
    // and wrapped compactFrames.meta[*].events <= 32.
    expect(
      cloudReplayUploadSchema.safeParse({
        version: 1,
        record: {
          ...baseRecord,
          header: { ...baseRecord.header, handsPlayed: 10_000 },
          frames: [{ seq: 0, ts: 0, state: {}, events: Array.from({ length: 32 }, () => ({})) }],
        },
      }).success,
    ).toBe(true);
    expect(
      cloudReplayUploadSchema.safeParse({
        version: 1,
        record: {
          ...baseRecord,
          header: { ...baseRecord.header, handsPlayed: 10_001 },
          frames: [{ seq: 0, ts: 0, state: {}, events: [] }],
        },
      }).success,
    ).toBe(false);
    expect(
      cloudReplayUploadSchema.safeParse({
        version: 1,
        record: {
          ...baseRecord,
          header: { ...baseRecord.header, handsPlayed: 999_999 },
          frames: [{ seq: 0, ts: 0, state: {}, events: [] }],
        },
      }).success,
    ).toBe(false);
    expect(
      cloudReplayUploadSchema.safeParse({
        version: 1,
        record: {
          ...baseRecord,
          frames: [{ seq: 0, ts: 0, state: {}, events: Array.from({ length: 33 }, () => ({})) }],
        },
      }).success,
    ).toBe(false);
    expect(
      cloudReplayUploadSchema.safeParse({
        version: 1,
        encoding: 'delta-v1',
        compactFrames: { v: 1, base: {}, deltas: [] },
        record: {
          ...baseRecord,
          frameMeta: [{ seq: 0, ts: 0, events: Array.from({ length: 33 }, () => ({})) }],
        },
      }).success,
    ).toBe(false);
    expect(
      cloudReplayUploadSchema.safeParse({
        version: 1,
        encoding: 'delta-v1',
        compactFrames: {
          stream: { v: 1, base: {}, deltas: [] },
          meta: [{ seq: 0, ts: 0, events: Array.from({ length: 33 }, () => ({})) }],
        },
        record: baseRecord,
      }).success,
    ).toBe(false);

    // Deeply nested compactFrames (> 32 depth) are rejected by hasDangerousObjectKeys.
    let deeplyNested: Record<string, unknown> = { leaf: 1 };
    for (let i = 0; i < 36; i++) deeplyNested = { next: deeplyNested };
    expect(
      cloudReplayUploadSchema.safeParse({
        version: 1,
        encoding: 'delta-v1',
        compactFrames: deeplyNested,
        record: baseRecord,
      }).success,
    ).toBe(false);

    // Optional record.frameMeta is validated and preserved (not stripped) for delta-v1 payloads,
    // and capped at REPLAY_MAX_FRAMES.
    const withFrameMeta = cloudReplayUploadSchema.safeParse({
      version: 1,
      encoding: 'delta-v1',
      compactFrames: { v: 1, base: {}, deltas: [] },
      record: {
        ...baseRecord,
        frameMeta: [
          { seq: 0, ts: 0, events: [] },
          { seq: 1, at: 250, events: [{ t: 'discarded' }] },
        ],
      },
    });
    expect(withFrameMeta.success).toBe(true);
    if (withFrameMeta.success) {
      expect(withFrameMeta.data.record.frameMeta).toHaveLength(2);
      expect(withFrameMeta.data.record.frameMeta?.[1]).toMatchObject({ seq: 1, at: 250 });
    }
    expect(
      cloudReplayUploadSchema.safeParse({
        version: 1,
        encoding: 'delta-v1',
        compactFrames: { v: 1, base: {}, deltas: [] },
        record: {
          ...baseRecord,
          frameMeta: Array.from({ length: REPLAY_MAX_FRAMES + 1 }, (_, seq) => ({
            seq,
            ts: seq,
            events: [],
          })),
        },
      }).success,
    ).toBe(false);

    // Unknown encoding & invalid summary bounds are rejected.
    expect(
      cloudReplayUploadSchema.safeParse({
        version: 1,
        encoding: 'delta-v2',
        compactFrames: [{ seq: 0 }],
        record: baseRecord,
      }).success,
    ).toBe(false);
    for (const badSummary of [
      { handsCount: -1, maxFaan: 3, mode: 'online' },
      { handsCount: 1.5, maxFaan: 3, mode: 'online' },
      { handsCount: 10_001, maxFaan: 3, mode: 'online' },
      { handsCount: 1, maxFaan: -1, mode: 'online' },
      { handsCount: 1, maxFaan: 101, mode: 'online' },
      { handsCount: 1, maxFaan: 3.5, mode: 'online' },
      { handsCount: 1, maxFaan: 3, mode: 'tutorial' },
      { handsCount: 1, maxFaan: 3, mode: 'online', extra: true },
    ]) {
      expect(cloudReplaySummarySchema.safeParse(badSummary).success).toBe(false);
    }
  });

  it('emits well-formed Zod v4 issues across all custom superRefine bounds and paths', () => {
    const validFrame = { seq: 0, ts: 0, state: { phase: 'waiting' }, events: [] };
    const baseHeader = {
      matchCode: 'HK888',
      joinKind: 'online' as const,
      startedAt: 1000,
      endedAt: 5000,
      durationMs: 4000,
      handsPlayed: 1,
      ...TABLE,
    };

    // Full encoding with empty frames -> too_small (origin: 'array')
    const emptyFrames = cloudReplayUploadSchema.safeParse({
      version: 1,
      encoding: 'full',
      record: { header: baseHeader, frames: [], bookmarks: [] },
    });
    expect(emptyFrames.success).toBe(false);
    if (!emptyFrames.success) {
      expect(emptyFrames.error.issues[0]).toMatchObject({
        code: 'too_small',
        origin: 'array',
        minimum: 1,
        inclusive: true,
        path: ['record', 'frames'],
        message: 'Array must contain at least 1 element(s)',
      });
    }

    // Non-delta-v1 oversized array compactFrames -> too_big (origin: 'array')
    const oversizedArray = Array.from({ length: REPLAY_MAX_FRAMES + 1 }, () => ({}));
    const fullArrayCompact = cloudReplayUploadSchema.safeParse({
      version: 1,
      compactFrames: oversizedArray,
      record: { header: baseHeader, frames: [validFrame], bookmarks: [] },
    });
    expect(fullArrayCompact.success).toBe(false);
    if (!fullArrayCompact.success) {
      expect(fullArrayCompact.error.issues[0]).toMatchObject({
        code: 'too_big',
        origin: 'array',
        maximum: REPLAY_MAX_FRAMES,
        inclusive: true,
        path: ['compactFrames'],
        message: `Array must contain at most ${REPLAY_MAX_FRAMES} element(s)`,
      });
    }

    // Non-delta-v1 oversized object compactFrames.deltas / compactFrames.d -> too_big (origin: 'array')
    for (const key of ['deltas', 'd'] as const) {
      const fullObjCompact = cloudReplayUploadSchema.safeParse({
        version: 1,
        compactFrames: { [key]: oversizedArray },
        record: { header: baseHeader, frames: [validFrame], bookmarks: [] },
      });
      expect(fullObjCompact.success).toBe(false);
      if (!fullObjCompact.success) {
        expect(fullObjCompact.error.issues[0]).toMatchObject({
          code: 'too_big',
          origin: 'array',
          maximum: REPLAY_MAX_FRAMES,
          inclusive: true,
          path: ['compactFrames', key],
          message: `Array must contain at most ${REPLAY_MAX_FRAMES} element(s)`,
        });
      }
    }

    // delta-v1 nested compactFrames issue propagation preserves path prefix and custom code
    const badZipped = cloudReplayUploadSchema.safeParse({
      version: 1,
      encoding: 'delta-v1',
      compactFrames: { v: 2, gz: '   ' },
      record: { header: baseHeader, frames: [], bookmarks: [] },
    });
    expect(badZipped.success).toBe(false);
    if (!badZipped.success) {
      expect(badZipped.error.issues[0]).toMatchObject({
        code: 'custom',
        path: ['compactFrames', 'gz'],
        message: 'gz must not be empty',
      });
    }

    const badWrapped = cloudReplayUploadSchema.safeParse({
      version: 1,
      encoding: 'delta-v1',
      compactFrames: { stream: { v: 2, base: {}, deltas: [] } },
      record: { header: baseHeader, frames: [], bookmarks: [] },
    });
    expect(badWrapped.success).toBe(false);
    if (!badWrapped.success) {
      expect(badWrapped.error.issues[0]).toMatchObject({
        code: 'custom',
        path: ['compactFrames', 'stream', 'v'],
      });
    }
  });
});

describe('protocol — stats events', () => {
  const base = { player: 'p1', platform: 'web' as const };

  it('accepts visit, tutorial, handStart, and finished hand', () => {
    expect(parseStatsEvent({ k: 'visit', ...base }).ok).toBe(true);
    expect(
      parseStatsEvent({ k: 'tutorial', ...base, match: 't1', mode: 'tutorial', room: 'basics' }).ok,
    ).toBe(true);
    expect(parseStatsEvent({ k: 'handStart', ...base, match: 'm1', mode: 'solo' }).ok).toBe(true);
    const r = parseStatsEvent({
      k: 'handEnd',
      ...base,
      match: 'm1',
      mode: 'solo',
      humans: 1,
      bots: 3,
      botKinds: ['heuristic', 'heuristic', 'simple'],
      outcome: 'win',
      winner: 'me',
      selfDraw: true,
      faan: 5,
      patterns: ['full flush'],
      durationMs: 120_000,
    });
    expect(r.ok).toBe(true);
  });

  it('rejects unknown kinds, modes and oversized strings', () => {
    expect(parseStatsEvent({ k: 'pageview', ...base }).ok).toBe(false);
    expect(parseStatsEvent({ k: 'handStart', ...base, match: 'm', mode: 'ranked' }).ok).toBe(false);
    expect(parseStatsEvent({ k: 'visit', ...base, player: 'x'.repeat(65) }).ok).toBe(false);
    expect(
      parseStatsEvent({
        k: 'handEnd',
        ...base,
        match: 'm',
        mode: 'solo',
        outcome: 'win',
        faan: 1e9,
      }).ok,
    ).toBe(false);
  });
});

describe('protocol — full schema strictness & compile-time type-parity audit', () => {
  // Compile-time bidirectional assignability witness (verified by `tsc --noEmit`).
  // Under `exactOptionalPropertyTypes: true`, Zod `.optional()` infers `T | undefined`
  // whereas hand-written interfaces omit `| undefined`; `NormalizeOptional` reconciles
  // only that optional-undefined variance while preserving strict structural & enum checks.
  type NormalizeOptional<T> = T extends readonly [infer A, infer B]
    ? [NormalizeOptional<A>, NormalizeOptional<B>]
    : T extends readonly (infer U)[]
      ? NormalizeOptional<U>[]
      : T extends object
        ? {
            [K in keyof T as undefined extends T[K] ? never : K]: NormalizeOptional<T[K]>;
          } & {
            [K in keyof T as undefined extends T[K] ? K : never]?: NormalizeOptional<
              Exclude<T[K], undefined>
            >;
          }
        : T;
  // Client wire schema intentionally rejects server-only `resolveClaims`, while
  // `publicPlayerSchema` accepts `SessionBotKind` (superset of legacy `BotKind`).
  type ClientAllowedMessage =
    | Exclude<ClientMessage, { t: 'action' }>
    | {
        t: 'action';
        action: Exclude<Extract<ClientMessage, { t: 'action' }>['action'], { t: 'resolveClaims' }>;
      };
  type ServerMessageWithSessionBots =
    | Exclude<ServerMessage, { t: 'lobby' }>
    | (Omit<Extract<ServerMessage, { t: 'lobby' }>, 'players'> & {
        players: Array<
          Omit<Extract<ServerMessage, { t: 'lobby' }>['players'][number], 'botKind'> & {
            botKind?: 'passive' | 'simple' | 'heuristic' | 'strong';
          }
        >;
      });
  type AssertAssignable<From, To> = [From] extends [To] ? true : never;
  const _typeParityChecks: [
    AssertAssignable<NormalizeOptional<z.infer<typeof clientMessageSchema>>, ClientMessage>,
    AssertAssignable<ClientAllowedMessage, z.infer<typeof clientMessageSchema>>,
    AssertAssignable<
      NormalizeOptional<z.infer<typeof serverMessageSchema>>,
      ServerMessageWithSessionBots
    >,
    AssertAssignable<ServerMessage, z.infer<typeof serverMessageSchema>>,
    AssertAssignable<NormalizeOptional<z.infer<typeof lobbySummarySchema>>, LobbySummary>,
    AssertAssignable<LobbySummary, z.infer<typeof lobbySummarySchema>>,
    AssertAssignable<z.infer<typeof lobbyAggregateSchema>, LobbyAggregateSummary>,
    AssertAssignable<LobbyAggregateSummary, z.infer<typeof lobbyAggregateSchema>>,
    AssertAssignable<
      NormalizeOptional<z.infer<typeof lobbyRoomPreviewResponseSchema>>,
      LobbyRoomPreviewResponse
    >,
    AssertAssignable<LobbyRoomPreviewResponse, z.infer<typeof lobbyRoomPreviewResponseSchema>>,
    AssertAssignable<z.infer<typeof quickMatchRequestSchema>, QuickMatchRequest>,
    AssertAssignable<NormalizeOptional<z.infer<typeof ruleConfigSchema>>, RuleConfig>,
    AssertAssignable<RuleConfig, z.infer<typeof ruleConfigSchema>>,
    AssertAssignable<NormalizeOptional<z.infer<typeof spectatorFrameSchema>>, SpectatorFrame>,
    AssertAssignable<SpectatorFrame, z.infer<typeof spectatorFrameSchema>>,
    AssertAssignable<z.infer<typeof replayModeSchema>, ReplayMode>,
    AssertAssignable<ReplayMode, z.infer<typeof replayModeSchema>>,
    AssertAssignable<z.infer<typeof replayEncodingSchema>, ReplayEncoding>,
    AssertAssignable<ReplayEncoding, z.infer<typeof replayEncodingSchema>>,
    AssertAssignable<z.infer<typeof cloudReplaySortSchema>, CloudReplaySort>,
    AssertAssignable<CloudReplaySort, z.infer<typeof cloudReplaySortSchema>>,
    AssertAssignable<z.infer<typeof cloudReplaySummarySchema>, CloudReplaySummary>,
    AssertAssignable<CloudReplaySummary, z.infer<typeof cloudReplaySummarySchema>>,
    AssertAssignable<z.infer<typeof cloudReplayMetaResponseSchema>, CloudReplayMetaResponse>,
    AssertAssignable<CloudReplayMetaResponse, z.infer<typeof cloudReplayMetaResponseSchema>>,
    AssertAssignable<
      NormalizeOptional<z.infer<typeof cloudReplayListItemSchema>>,
      CloudReplayListItem
    >,
    AssertAssignable<CloudReplayListItem, z.infer<typeof cloudReplayListItemSchema>>,
    AssertAssignable<
      NormalizeOptional<z.infer<typeof cloudReplayListResponseSchema>>,
      CloudReplayListResponse
    >,
    AssertAssignable<CloudReplayListResponse, z.infer<typeof cloudReplayListResponseSchema>>,
    AssertAssignable<z.infer<typeof cloudReplayDeleteResponseSchema>, CloudReplayDeleteResponse>,
    AssertAssignable<CloudReplayDeleteResponse, z.infer<typeof cloudReplayDeleteResponseSchema>>,
    AssertAssignable<z.infer<typeof statsEventSchema>, StatsEvent>,
    AssertAssignable<StatsEvent, z.infer<typeof statsEventSchema>>,
  ] = [
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
  ];

  it('enforces compile-time type parity, max lengths, strict unknown-key rejection, and enum boundaries across all exported schemas', () => {
    expect(_typeParityChecks.every(Boolean)).toBe(true);

    // replayModeSchema & replayEncodingSchema accept exact enums and reject unknown variants.
    for (const mode of REPLAY_MODES) {
      expect(replayModeSchema.safeParse(mode).success).toBe(true);
    }
    for (const bad of ['tutorial', 'ONLINE', '', 42, null]) {
      expect(replayModeSchema.safeParse(bad).success).toBe(false);
    }
    for (const enc of REPLAY_ENCODINGS) {
      expect(replayEncodingSchema.safeParse(enc).success).toBe(true);
    }
    for (const bad of ['delta-v2', 'FULL', '', 1, null]) {
      expect(replayEncodingSchema.safeParse(bad).success).toBe(false);
    }

    // CLOUD_REPLAY_SORTS / cloudReplaySortSchema accept exact enum ('recent' | 'views' | 'faan').
    expect(CLOUD_REPLAY_SORTS).toEqual(['recent', 'views', 'faan']);
    for (const sort of CLOUD_REPLAY_SORTS) {
      expect(cloudReplaySortSchema.safeParse(sort).success).toBe(true);
    }
    for (const bad of ['newest', 'FAAN', '', 0, null]) {
      expect(cloudReplaySortSchema.safeParse(bad).success).toBe(false);
    }

    // cloudReplayMetaResponseSchema accepts full/delta-v1 with summary or null summary and rejects invalid bounds.
    const validMeta = {
      ok: true as const,
      id: 'AbCdEf1234',
      title: 'High Faan Match',
      createdAt: 1_700_000_000_000,
      views: 12,
      encoding: 'delta-v1' as const,
      byteLength: 18_432,
      summary: { handsCount: 4, maxFaan: 10, mode: 'online' as const },
    };
    expect(cloudReplayMetaResponseSchema.safeParse(validMeta).success).toBe(true);
    expect(
      cloudReplayMetaResponseSchema.safeParse({
        ...validMeta,
        title: null,
        encoding: 'full',
        summary: null,
      }).success,
    ).toBe(true);
    expect(cloudReplayMetaResponseSchema.safeParse({ ...validMeta, ok: false }).success).toBe(
      false,
    );
    expect(cloudReplayMetaResponseSchema.safeParse({ ...validMeta, id: 'bad!' }).success).toBe(
      false,
    );
    expect(cloudReplayMetaResponseSchema.safeParse({ ...validMeta, views: -1 }).success).toBe(
      false,
    );
    expect(cloudReplayMetaResponseSchema.safeParse({ ...validMeta, byteLength: -1 }).success).toBe(
      false,
    );
    expect(
      cloudReplayMetaResponseSchema.safeParse({ ...validMeta, encoding: 'gzip' }).success,
    ).toBe(false);
    expect(
      cloudReplayMetaResponseSchema.safeParse({
        ...validMeta,
        summary: { handsCount: 4, maxFaan: 10, mode: 'online', extra: true },
      }).success,
    ).toBe(false);

    // cloudReplayListResponseSchema accepts legacy { replays } and paginated { replays, totalCount, hasMore },
    // while rejecting negative/non-integer totalCount or non-boolean hasMore.
    const listItem = {
      id: 'AbCdEf1234',
      createdAt: 1_700_000_000_000,
      title: 'East Match',
      views: 3,
      sizeBytes: 12_345,
      handsCount: 4,
      maxFaan: 8,
      mode: 'online' as const,
    };
    expect(cloudReplayListResponseSchema.safeParse({ replays: [listItem] }).success).toBe(true);
    expect(
      cloudReplayListResponseSchema.safeParse({
        replays: [listItem],
        totalCount: 10,
        hasMore: true,
      }).success,
    ).toBe(true);
    expect(
      cloudReplayListResponseSchema.safeParse({ replays: [], totalCount: 0, hasMore: false })
        .success,
    ).toBe(true);
    expect(
      cloudReplayListResponseSchema.safeParse({ replays: [], totalCount: -1, hasMore: false })
        .success,
    ).toBe(false);
    expect(
      cloudReplayListResponseSchema.safeParse({ replays: [], totalCount: 1.5, hasMore: false })
        .success,
    ).toBe(false);
    expect(
      cloudReplayListResponseSchema.safeParse({ replays: [], totalCount: 1, hasMore: 'yes' })
        .success,
    ).toBe(false);
    expect(
      cloudReplayListResponseSchema.safeParse({
        replays: [{ ...listItem, id: 'bad!' }],
      }).success,
    ).toBe(false);

    // cloudReplayDeleteResponseSchema boundaries.
    expect(
      cloudReplayDeleteResponseSchema.safeParse({ ok: true, id: 'AbCdEf1234', deleted: true })
        .success,
    ).toBe(true);
    expect(
      cloudReplayDeleteResponseSchema.safeParse({ ok: true, id: 'bad!', deleted: true }).success,
    ).toBe(false);
    expect(
      cloudReplayDeleteResponseSchema.safeParse({ ok: true, id: 'AbCdEf1234', deleted: false })
        .success,
    ).toBe(false);

    // clientMessageSchema max-length & enum boundaries.
    expect(
      clientMessageSchema.safeParse({
        t: 'hello',
        playerId: 'p'.repeat(64),
        displayName: 'n'.repeat(32),
        matchCode: 'c'.repeat(16),
        reconnectToken: 'r'.repeat(128),
        protocolVersion: 1,
      }).success,
    ).toBe(true);
    expect(
      clientMessageSchema.safeParse({
        t: 'hello',
        playerId: 'p'.repeat(65),
        displayName: 'ok',
        matchCode: 'ABCDE',
      }).success,
    ).toBe(false);
    expect(
      clientMessageSchema.safeParse({
        t: 'hello',
        playerId: 'p1',
        displayName: 'n'.repeat(33),
        matchCode: 'ABCDE',
      }).success,
    ).toBe(false);
    expect(
      clientMessageSchema.safeParse({
        t: 'hello',
        playerId: 'p1',
        displayName: 'ok',
        matchCode: 'c'.repeat(17),
      }).success,
    ).toBe(false);
    expect(
      clientMessageSchema.safeParse({
        t: 'hello',
        playerId: 'p1',
        displayName: 'ok',
        matchCode: 'ABCDE',
        reconnectToken: 'r'.repeat(129),
      }).success,
    ).toBe(false);
    expect(
      clientMessageSchema.safeParse({
        t: 'hello',
        playerId: 'p1',
        displayName: 'ok',
        matchCode: 'ABCDE',
        protocolVersion: 0,
      }).success,
    ).toBe(false);

    // ruleConfigSchema & rulePatchSchema boundaries + strictness.
    expect(ruleConfigSchema.safeParse(DEFAULT_RULES).success).toBe(true);
    expect(ruleConfigSchema.safeParse({ ...DEFAULT_RULES, claimWindowMs: -1 }).success).toBe(false);
    expect(ruleConfigSchema.safeParse({ ...DEFAULT_RULES, claimWindowMs: 60_001 }).success).toBe(
      false,
    );
    expect(ruleConfigSchema.safeParse({ ...DEFAULT_RULES, turnTimeoutMs: 300_001 }).success).toBe(
      false,
    );
    expect(
      rulePatchSchema.safeParse({
        faanMin: 5,
        faanMax: 100,
        turnTimeoutMs: 300_000,
        claimWindowMs: 60_000,
        claimSoftWindowMs: 120_000,
        claimHardWindowMs: 120_000,
        payoutMode: 'hk-exponential',
        matchLength: 'full',
        extendedYaku: true,
        discarderPaysAll: true,
      }).success,
    ).toBe(true);
    expect(rulePatchSchema.safeParse({ unknownRule: true }).success).toBe(false);
    expect(rulePatchSchema.safeParse({ turnTimeoutMs: 300_001 }).success).toBe(false);
    expect(rulePatchSchema.safeParse({ claimHardWindowMs: 120_001 }).success).toBe(false);

    // spectatorFrameSchema boundaries.
    const started = startHand(emptyState(DEFAULT_RULES), 11, 0);
    expect(spectatorFrameSchema.safeParse({ seq: 0, state: started.state }).success).toBe(true);
    expect(spectatorFrameSchema.safeParse({ seq: -1, state: started.state }).success).toBe(false);
    expect(spectatorFrameSchema.safeParse({ seq: 1.5, state: started.state }).success).toBe(false);

    // lobbySummarySchema & lobbyAggregateSchema boundaries.
    expect(
      lobbySummarySchema.safeParse({
        code: '',
        hostName: null,
        humanCount: 0,
        botCount: 0,
        totalSeats: 4,
        isInProgress: false,
        rules: DEFAULT_RULES,
      }).success,
    ).toBe(false);
    expect(
      lobbySummarySchema.safeParse({
        code: 'A'.repeat(17),
        hostName: null,
        humanCount: 0,
        botCount: 0,
        totalSeats: 4,
        isInProgress: false,
        rules: DEFAULT_RULES,
      }).success,
    ).toBe(false);
    expect(
      lobbySummarySchema.safeParse({
        code: 'ABCDE',
        hostName: null,
        humanCount: 5,
        botCount: 0,
        totalSeats: 4,
        isInProgress: false,
        rules: DEFAULT_RULES,
      }).success,
    ).toBe(false);
    expect(
      lobbyAggregateSchema.safeParse({
        openLobbies: 0,
        activeMatches: 0,
        totalPlayers: 0,
        totalViewers: -1,
      }).success,
    ).toBe(false);

    // normalizeMatchCode & lobbyRoomPreviewResponseSchema boundaries.
    expect(normalizeMatchCode('  abcde ')).toBe('ABCDE');
    expect(normalizeMatchCode('HK888')).toBe('HK888');
    for (const bad of ['', 'ABCD', 'ABCDEF', '0O1IL', 'AB-DE']) {
      expect(normalizeMatchCode(bad)).toBeNull();
    }
    const validLobbySummary = {
      code: 'ABCDE',
      hostName: 'Host',
      humanCount: 1,
      botCount: 0,
      totalSeats: 4 as const,
      isInProgress: false,
      rules: DEFAULT_RULES,
      viewers: 2,
    };
    expect(
      lobbyRoomPreviewResponseSchema.safeParse({ ok: true, lobby: validLobbySummary }).success,
    ).toBe(true);
    expect(
      lobbyRoomPreviewResponseSchema.safeParse({ ok: false, lobby: validLobbySummary }).success,
    ).toBe(false);
    expect(lobbyRoomPreviewResponseSchema.safeParse({ ok: true, lobby: null }).success).toBe(false);

    // quickMatchRequestSchema strictness & prototype-pollution resistance.
    const protoPayload = JSON.parse('{"__proto__":{"x":1}}') as unknown;
    expect(hasDangerousObjectKeys(protoPayload)).toBe(true);
    expect(quickMatchRequestSchema.safeParse(protoPayload).success).toBe(false);
    expect(({} as Record<string, unknown>).x).toBeUndefined();
    expect(
      cloudReplayUploadSchema.safeParse(
        JSON.parse(
          '{"version":1,"record":{"header":{"matchCode":"ABCDE","joinKind":"online","startedAt":1,"endedAt":2,"durationMs":1,"handsPlayed":1,"localSeat":0,"players":{"0":null,"1":null,"2":null,"3":null},"finalScoreboard":{"0":0,"1":0,"2":0,"3":0},"__proto__":{"pwn":true}},"frames":[{"seq":0,"ts":0,"state":{},"events":[]}],"bookmarks":[]}}',
        ),
      ).success,
    ).toBe(false);

    // statsEventSchema bounds (patterns cap 24, faan max 100, botKinds cap 4).
    expect(
      statsEventSchema.safeParse({
        k: 'handEnd',
        player: 'p1',
        platform: 'web',
        match: 'm1',
        mode: 'solo',
        outcome: 'win',
        faan: 100,
        patterns: Array.from({ length: 24 }, (_, i) => `p${i}`),
        botKinds: ['passive', 'simple', 'heuristic', 'strong'],
      }).success,
    ).toBe(true);
    expect(
      statsEventSchema.safeParse({
        k: 'handEnd',
        player: 'p1',
        platform: 'web',
        match: 'm1',
        mode: 'solo',
        outcome: 'win',
        faan: 101,
      }).success,
    ).toBe(false);
    expect(
      statsEventSchema.safeParse({
        k: 'handEnd',
        player: 'p1',
        platform: 'web',
        match: 'm1',
        mode: 'solo',
        outcome: 'win',
        patterns: Array.from({ length: 25 }, (_, i) => `p${i}`),
      }).success,
    ).toBe(false);
  });
});
