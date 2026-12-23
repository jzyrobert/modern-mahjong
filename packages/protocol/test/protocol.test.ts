import { DEFAULT_RULES, emptyState, startHand } from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import {
  BOT_NAME_POOL,
  CODE_ALPHABET,
  MAX_SPECTATOR_HISTORY,
  PROTOCOL_VERSION,
  REPLAY_MAX_FRAMES,
  botDisplayName,
  cloudReplayUploadSchema,
  generateMatchCode,
  hasControlCharacters,
  hasDangerousObjectKeys,
  isValidMatchCode,
  lobbyAggregateSchema,
  lobbySummarySchema,
  parseClientMessage,
  parseServerMessage,
  parseStatsEvent,
  pickRandomBotName,
  quickMatchRequestSchema,
  sanitizeWireText,
  serverMessageSchema,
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
      },
      {
        t: 'delta',
        events: started.events,
        state: started.state,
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

    // Frame cap (<= REPLAY_MAX_FRAMES = 2000) and recursive prototype-pollution key rejection.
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
