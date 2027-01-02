import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type GameState, type Seat, tileId } from '@mahjong/game-logic';
import {
  type ClientMessage,
  cloudReplayDeleteResponseSchema,
  cloudReplayMetaResponseSchema,
  isValidMatchCode,
  lobbyAggregateSchema,
  lobbyRoomPreviewResponseSchema,
  PROTOCOL_VERSION,
  REPLAY_ID_RE,
  type ServerMessage,
} from '@mahjong/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Unstable_DevWorker, unstable_dev } from 'wrangler';
import { getPartyConnectRateLimit } from '../src/index.js';
import { MAX_ROOM_CONNECTIONS } from '../src/MatchRoom.js';
import { TABLE } from './replayTable.js';

const SERVER_DIR = fileURLToPath(new URL('..', import.meta.url));
const WRANGLER_BIN = createRequire(import.meta.url).resolve('wrangler/bin/wrangler.js');

function startTestWorker(stateDir: string): Promise<Unstable_DevWorker> {
  return unstable_dev(`${SERVER_DIR}src/index.ts`, {
    config: `${SERVER_DIR}wrangler.toml`,
    ip: '127.0.0.1',
    logLevel: 'error',
    persistTo: stateDir,
    experimental: { disableExperimentalWarning: true, testMode: true },
  });
}

function applyLocalMigrations(stateDir: string): void {
  execFileSync(
    process.execPath,
    [
      WRANGLER_BIN,
      'd1',
      'migrations',
      'apply',
      'modern-mahjong-stats',
      '--local',
      '--persist-to',
      stateDir,
      '--config',
      `${SERVER_DIR}wrangler.toml`,
    ],
    {
      cwd: SERVER_DIR,
      env: { ...process.env, CI: 'true' },
      stdio: 'pipe',
    },
  );
}

interface BufferedSocket {
  ws: WebSocket;
  messages: ServerMessage[];
  send: (msg: ClientMessage) => void;
  waitFor: <T extends ServerMessage>(
    predicate: (msg: ServerMessage) => msg is T,
    label: string,
    fromIndex?: number,
  ) => Promise<{ msg: T; index: number }>;
  close: () => void;
}

async function openSocket(port: number, room: string, query = ''): Promise<BufferedSocket> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/parties/match-room/${room}${query}`);
  const messages: ServerMessage[] = [];
  const waiters: Array<() => void> = [];

  const notify = () => {
    while (waiters.length > 0) {
      waiters.shift()?.();
    }
  };

  ws.addEventListener('message', (ev) => {
    messages.push(JSON.parse(String(ev.data)) as ServerMessage);
    notify();
  });

  await new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => resolve(), { once: true });
    ws.addEventListener('error', () => reject(new Error(`socket failed for room ${room}`)), {
      once: true,
    });
  });

  const waitFor = async <T extends ServerMessage>(
    predicate: (msg: ServerMessage) => msg is T,
    label: string,
    fromIndex = 0,
  ): Promise<{ msg: T; index: number }> => {
    const deadline = Date.now() + 5_000;
    let cursor = fromIndex;
    while (Date.now() < deadline) {
      while (cursor < messages.length) {
        const candidate = messages[cursor]!;
        if (predicate(candidate)) return { msg: candidate, index: cursor };
        cursor++;
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 100);
        waiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    throw new Error(`timed out waiting for ${label} (saw ${messages.length} messages)`);
  };

  return {
    ws,
    messages,
    send: (msg: ClientMessage) => ws.send(JSON.stringify(msg)),
    waitFor,
    close: () => ws.close(),
  };
}

function sortedTileIds(tiles: readonly Parameters<typeof tileId>[0][]): number[] {
  return tiles.map((t) => tileId(t)).sort((a, b) => a - b);
}

function makeReplayPayload(title: string): string {
  return JSON.stringify({
    version: 1,
    title,
    record: {
      header: {
        matchCode: 'WRKRD',
        joinKind: 'online',
        startedAt: 1_700_000_000_000,
        endedAt: 1_700_000_030_000,
        durationMs: 30_000,
        handsPlayed: 1,
        ...TABLE,
      },
      frames: [
        {
          seq: 0,
          ts: 0,
          state: { phase: 'resolved', lastResult: { kind: 'win', faan: 4 } },
          events: [{ t: 'won', faan: 4 }],
        },
      ],
      bookmarks: [],
    },
  });
}

/**
 * The Worker as deployed, bundled and run by workerd. The other suites construct
 * the Durable Objects themselves, so only this one sees how the runtime does it.
 */
describe('worker in workerd', () => {
  let worker: Unstable_DevWorker;
  // wrangler 3 ignores `persist: false`, and a lobby left in `.wrangler/state`
  // by the previous run would answer the next run's Quick Match.
  const stateDir = mkdtempSync(join(tmpdir(), 'mahjong-worker-'));

  beforeAll(async () => {
    worker = await startTestWorker(stateDir);
  }, 60_000);

  afterAll(async () => {
    await worker?.stop();
    rmSync(stateDir, { recursive: true, force: true });
  });

  it('serves zero-query GET/HEAD /health and probes unmigrated workerd D1 without throwing', async () => {
    const healthRes = await worker.fetch('/health');
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({
      ok: true,
      d1: true,
      statsConfigured: true,
      lobbiesConfigured: true,
      protocolVersion: PROTOCOL_VERSION,
    });

    const headRes = await worker.fetch('/health', { method: 'HEAD' });
    expect(headRes.status).toBe(200);
    expect(await headRes.text()).toBe('');

    const dbRes = await worker.fetch('/health?check=db', {
      headers: { 'CF-Connecting-IP': '198.51.100.10' },
    });
    expect(dbRes.status).toBe(200);
    const dbBody = (await dbRes.json()) as {
      ok: boolean;
      d1: boolean;
      d1Healthy: boolean;
      d1LatencyMs: number;
      migrations: Record<string, boolean>;
    };
    expect(dbBody).toMatchObject({
      ok: true,
      d1: true,
      d1Healthy: true,
      migrations: {
        statsTable: false,
        statsIndexes: false,
        replaysTable: false,
        deleteTokenColumn: false,
        replayIndexes: false,
        replayDedupColumn: false,
        handsMatchIdIndex: false,
        funnelTable: false,
        allApplied: false,
      },
    });
    expect(dbBody.d1LatencyMs).toBeGreaterThanOrEqual(0);
  });

  it('creates a room for Quick Match when no lobby is open', async () => {
    const res = await worker.fetch('/quick-match', { method: 'POST' });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { matchCode: string; created: boolean };
    expect(body.created).toBe(true);
    expect(isValidMatchCode(body.matchCode)).toBe(true);
  });

  /** Say hello on a new socket and return the room's answer. */
  async function enter(room: string, hello: Partial<ClientMessage & { t: 'hello' }>, query = '') {
    const sock = await openSocket(worker.port, room, query);
    sock.send({
      t: 'hello',
      protocolVersion: PROTOCOL_VERSION,
      playerId: 'pHost',
      displayName: 'Host',
      matchCode: room,
      ...hello,
    });
    const { msg: answer } = await sock.waitFor(
      (msg): msg is Extract<ServerMessage, { t: 'state' | 'error' }> =>
        msg.t === 'state' || msg.t === 'error',
      `state or error in ${room}`,
    );
    return { sock, answer };
  }

  it('seats a player who connects to a room, and lists the lobby', async () => {
    const { sock, answer } = await enter('WRKRD', {});
    try {
      expect(answer).toMatchObject({ t: 'state', you: 0 });
      const lobbies = await (await worker.fetch('/lobbies')).text();
      expect(lobbies).toContain('WRKRD');
    } finally {
      sock.close();
    }
  });

  it('answers every socket, also when two ask for the same connection id', async () => {
    const watch = (playerId: string) => enter('TWXNS', { playerId, spectate: true }, '?_pk=same');
    const host = await enter('TWXNS', {});
    const watchers = [await watch('pWatch1'), await watch('pWatch2')];
    try {
      for (const { answer } of watchers) {
        expect(answer).toMatchObject({ t: 'state', you: 'spectator' });
      }
    } finally {
      for (const { sock } of [host, ...watchers]) sock.close();
    }
  });

  it('serves /lobbies, /lobbies/summary, and /lobbies/:code with ETag/304, 400, and 404 parity', async () => {
    const { sock, answer } = await enter('KBYPR', { playerId: 'pLobbyHost', displayName: 'Ada' });
    try {
      expect(answer).toMatchObject({ t: 'state', you: 0 });

      const listRes = await worker.fetch('/lobbies');
      expect(listRes.status).toBe(200);
      expect(listRes.headers.get('Cache-Control')).toBe('public, max-age=2');
      const listJson = (await listRes.json()) as { lobbies: Array<{ code: string }> };
      expect(listJson.lobbies.some((l) => l.code === 'KBYPR')).toBe(true);

      const summaryRes = await worker.fetch('/lobbies/summary');
      expect(summaryRes.status).toBe(200);
      expect(summaryRes.headers.get('Cache-Control')).toBe('public, max-age=5');
      const summaryEtag = summaryRes.headers.get('ETag');
      expect(summaryEtag).toBeTruthy();
      const summary = lobbyAggregateSchema.parse(await summaryRes.json());
      expect(summary.openLobbies).toBeGreaterThanOrEqual(1);

      const summary304 = await worker.fetch('/lobbies/summary', {
        headers: { 'If-None-Match': summaryEtag! },
      });
      expect(summary304.status).toBe(304);

      const previewRes = await worker.fetch('/lobbies/kbypr');
      expect(previewRes.status).toBe(200);
      expect(previewRes.headers.get('Cache-Control')).toBe('public, max-age=3');
      const previewEtag = previewRes.headers.get('ETag');
      expect(previewEtag).toBeTruthy();
      const preview = lobbyRoomPreviewResponseSchema.parse(await previewRes.json());
      expect(preview.lobby.code).toBe('KBYPR');
      expect(preview.lobby.hostName).toBe('Ada');

      const preview304 = await worker.fetch('/lobbies/kbypr', {
        headers: { 'If-None-Match': previewEtag! },
      });
      expect(preview304.status).toBe(304);

      const invalidCode = await worker.fetch('/lobbies/BAD!');
      expect(invalidCode.status).toBe(400);

      const malformedEncoding = await worker.fetch('/lobbies/%E0%A4%A');
      expect(malformedEncoding.status).toBe(400);

      const missingRoom = await worker.fetch('/lobbies/ZZZZZ');
      expect(missingRoom.status).toBe(404);
    } finally {
      sock.close();
    }
  });

  it('enforces MatchRoom seat ownership and spectator fog-of-war redaction in workerd', async () => {
    const rawSeed = 987_654_321;
    const host = await enter('FGWAK', { playerId: 'pFogHost', displayName: 'Host' });
    const guest = await enter('FGWAK', { playerId: 'pFogGuest', displayName: 'Guest' });
    try {
      expect(host.answer).toMatchObject({ t: 'state', you: 0 });
      expect(guest.answer).toMatchObject({ t: 'state', you: 1 });

      host.sock.send({ t: 'seatBot', seat: 2, kind: 'passive' });
      host.sock.send({ t: 'seatBot', seat: 3, kind: 'passive' });
      host.sock.send({
        t: 'action',
        action: { t: 'setRules', rules: { faanMin: 0 } },
      });

      const hostCursor = host.sock.messages.length;
      const guestCursor = guest.sock.messages.length;
      host.sock.send({
        t: 'action',
        action: { t: 'startHand', seed: rawSeed, dealer: 0 },
      });

      const { msg: hostDelta } = await host.sock.waitFor(
        (msg): msg is Extract<ServerMessage, { t: 'delta' }> =>
          msg.t === 'delta' && msg.state.phase === 'turn',
        'host startHand delta',
        hostCursor,
      );
      const { msg: guestDelta } = await guest.sock.waitFor(
        (msg): msg is Extract<ServerMessage, { t: 'delta' }> =>
          msg.t === 'delta' && msg.state.phase === 'turn',
        'guest startHand delta',
        guestCursor,
      );

      const hostState: GameState = hostDelta.state;
      const guestState: GameState = guestDelta.state;

      // Seed is replaced with an opaque publicHandSeed on the wire.
      expect(hostState.seed).not.toBe(rawSeed);
      expect(guestState.seed).toBe(hostState.seed);
      const hostStartEvent = hostDelta.events.find((ev) => ev.t === 'handStarted');
      expect(hostStartEvent?.t === 'handStarted' && hostStartEvent.seed).toBe(hostState.seed);

      // Guest cannot see host's hand.
      expect(hostState.hands[0]).toHaveLength(14);
      expect(guestState.hands[0]).toHaveLength(14);
      expect(sortedTileIds(guestState.hands[0])).not.toEqual(sortedTileIds(hostState.hands[0]));
      expect(guestState.hands[1]).toHaveLength(13);
      expect(sortedTileIds(guestState.hands[1])).not.toEqual(sortedTileIds(hostState.hands[1]));

      // Guest cannot act on host's seat.
      const guestErrCursor = guest.sock.messages.length;
      guest.sock.send({
        t: 'action',
        action: { t: 'discard', seat: 0, tile: hostState.hands[0][0]! },
      });
      const { msg: guestErr } = await guest.sock.waitFor(
        (msg): msg is Extract<ServerMessage, { t: 'error' }> => msg.t === 'error',
        'guest cross-seat discard rejection',
        guestErrCursor,
      );
      expect(guestErr.code.length).toBeGreaterThan(0);

      // Spectator attempting to spoof host playerId remains strictly a spectator with full fog-of-war.
      const spectator = await enter('FGWAK', {
        playerId: 'pFogHost',
        displayName: 'SpoofSpec',
        spectate: true,
      });
      try {
        expect(spectator.answer).toMatchObject({ t: 'state', you: 'spectator' });
        if (spectator.answer.t !== 'state') throw new Error('expected state');
        const specState = spectator.answer.state;
        expect(specState.seed).toBe(hostState.seed);
        expect(specState.hands[0]).toHaveLength(14);
        expect(specState.hands[1]).toHaveLength(13);
        expect(specState.wall).toHaveLength(hostState.wall.length);
        expect(specState.deadWall).toHaveLength(hostState.deadWall.length);
        expect(sortedTileIds(specState.hands[0])).not.toEqual(sortedTileIds(hostState.hands[0]));
        expect(sortedTileIds(specState.hands[1])).not.toEqual(sortedTileIds(guestState.hands[1]));

        // All hidden pools for a spectator with zero discards/melds form canonical 0..135 in order.
        const combined = [
          ...specState.deadWall,
          ...specState.wall,
          ...([0, 1, 2, 3] as Seat[]).flatMap((s) => specState.hands[s]),
        ].map((t) => tileId(t));
        expect(combined).toEqual(Array.from({ length: 136 }, (_, i) => i));

        // Spectator cannot act on host's seat.
        const specErrCursor = spectator.sock.messages.length;
        spectator.sock.send({
          t: 'action',
          action: { t: 'discard', seat: 0, tile: hostState.hands[0][0]! },
        });
        const { msg: specErr } = await spectator.sock.waitFor(
          (msg): msg is Extract<ServerMessage, { t: 'error' }> => msg.t === 'error',
          'spectator action rejection',
          specErrCursor,
        );
        expect(specErr.code.length).toBeGreaterThan(0);
      } finally {
        spectator.sock.close();
      }
    } finally {
      host.sock.close();
      guest.sock.close();
    }
  });

  it('rejects the 65th socket cleanly in MatchRoom.onConnect inside workerd', async () => {
    const sockets: BufferedSocket[] = [];
    try {
      const opened = await Promise.all(
        Array.from({ length: MAX_ROOM_CONNECTIONS }, () => openSocket(worker.port, 'CAP64')),
      );
      sockets.push(...opened);
      // Wait for all 64 accepted sockets to receive the initial onConnect pong.
      await Promise.all(
        sockets.map((s, idx) =>
          s.waitFor(
            (m): m is Extract<ServerMessage, { t: 'pong' }> => m.t === 'pong',
            `pong #${idx}`,
          ),
        ),
      );

      // 65th socket receives ROOM_FULL error and close frame before hello.
      const excessWs = new WebSocket(`ws://127.0.0.1:${worker.port}/parties/match-room/CAP64`);
      const received: ServerMessage[] = [];
      try {
        const firstMsg = await new Promise<ServerMessage>((resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error('timed out waiting for ROOM_FULL error on 65th socket')),
            5_000,
          );
          excessWs.addEventListener('message', (ev) => {
            const msg = JSON.parse(String(ev.data)) as ServerMessage;
            received.push(msg);
            if (received.length === 1) {
              clearTimeout(timer);
              resolve(msg);
            }
          });
          excessWs.addEventListener(
            'error',
            () => {
              clearTimeout(timer);
              reject(new Error('unexpected error on 65th socket'));
            },
            { once: true },
          );
        });
        expect(firstMsg).toEqual({
          t: 'error',
          code: 'ROOM_FULL',
          detail: 'too many connections to room',
        });
        // Wait briefly for the RFC 6455 close frame (1013) from onConnect to move readyState to CLOSING/CLOSED.
        const closeDeadline = Date.now() + 2_000;
        while (excessWs.readyState < WebSocket.CLOSING && Date.now() < closeDeadline) {
          await new Promise((r) => setTimeout(r, 20));
        }
        expect(excessWs.readyState).toBeGreaterThanOrEqual(WebSocket.CLOSING);
        expect(received.some((m) => m.t === 'pong')).toBe(false);

        // Closing 1 of the 64 accepted sockets frees a slot for a replacement connection.
        sockets.shift()!.close();
        const replacement = await openSocket(worker.port, 'CAP64');
        sockets.push(replacement);
        const { msg: replPong } = await replacement.waitFor(
          (m): m is Extract<ServerMessage, { t: 'pong' }> => m.t === 'pong',
          'replacement pong',
        );
        expect(replPong).toEqual({ t: 'pong' });
      } finally {
        excessWs.close();
      }
    } finally {
      for (const s of sockets) s.close();
    }
  }, 20_000);

  it('returns 429 + Retry-After + CORS headers past /parties/match-room/:code rate limit in workerd', async () => {
    const ip = '198.51.100.242';
    const maxConnects = getPartyConnectRateLimit();
    for (let i = 0; i < maxConnects; i += 20) {
      const batch = Math.min(20, maxConnects - i);
      const responses = await Promise.all(
        Array.from({ length: batch }, () =>
          worker.fetch('/parties/match-room/RATEX', {
            headers: { 'CF-Connecting-IP': ip },
          }),
        ),
      );
      for (const res of responses) {
        expect(res.status).not.toBe(429);
      }
    }
    const limited = await worker.fetch('/parties/match-room/RATEX', {
      headers: { 'CF-Connecting-IP': ip },
    });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);
    expect(limited.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(await limited.json()).toEqual({ error: 'too many room connection requests' });
  }, 20_000);

  it('canonicalizes percent-encoded /parties segments to the same MatchRoom DO in workerd', async () => {
    const host = await enter('PCTRM', { playerId: 'pPctHost', displayName: 'Host' });
    // Connect guest via percent-encoded room code (`%50` === 'P') -> must join seat 1 of the SAME DO!
    const guestWs = new WebSocket(`ws://127.0.0.1:${worker.port}/parties/match-room/%50CTRM`);
    const guestMsgs: ServerMessage[] = [];
    // Connect spectator via percent-encoded party name (`%6d` === 'm') -> must NOT 503 and join SAME DO!
    const specWs = new WebSocket(`ws://127.0.0.1:${worker.port}/parties/%6datch-room/PCTRM`);
    const specMsgs: ServerMessage[] = [];

    const waitOpen = (ws: WebSocket, label: string) =>
      new Promise<void>((resolve, reject) => {
        ws.addEventListener('open', () => resolve(), { once: true });
        ws.addEventListener('error', () => reject(new Error(`failed to open ${label}`)), {
          once: true,
        });
      });

    guestWs.addEventListener('message', (ev) => {
      guestMsgs.push(JSON.parse(String(ev.data)) as ServerMessage);
    });
    specWs.addEventListener('message', (ev) => {
      specMsgs.push(JSON.parse(String(ev.data)) as ServerMessage);
    });

    try {
      expect(host.answer).toMatchObject({ t: 'state', you: 0 });
      await Promise.all([waitOpen(guestWs, 'encoded code'), waitOpen(specWs, 'encoded party')]);

      guestWs.send(
        JSON.stringify({
          t: 'hello',
          protocolVersion: PROTOCOL_VERSION,
          playerId: 'pPctGuest',
          displayName: 'Guest',
          matchCode: 'PCTRM',
        } satisfies ClientMessage),
      );
      specWs.send(
        JSON.stringify({
          t: 'hello',
          protocolVersion: PROTOCOL_VERSION,
          playerId: 'pPctSpec',
          displayName: 'Spec',
          matchCode: 'PCTRM',
          spectate: true,
        } satisfies ClientMessage),
      );

      const waitUntil = async (fn: () => boolean, label: string) => {
        const deadline = Date.now() + 5_000;
        while (!fn() && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 25));
        }
        if (!fn()) throw new Error(`timed out waiting for ${label}`);
      };

      await waitUntil(
        () => guestMsgs.some((m) => m.t === 'state'),
        'guest state via percent-encoded room code',
      );
      await waitUntil(
        () => specMsgs.some((m) => m.t === 'state'),
        'spectator state via percent-encoded party name',
      );

      const guestState = guestMsgs.find((m) => m.t === 'state');
      const specState = specMsgs.find((m) => m.t === 'state');
      expect(guestState).toMatchObject({ t: 'state', you: 1 });
      expect(specState).toMatchObject({ t: 'state', you: 'spectator' });
    } finally {
      guestWs.close();
      specWs.close();
      host.sock.close();
    }
  });
});

describe('worker in workerd with migrated D1 (0001-0008)', () => {
  let worker: Unstable_DevWorker;
  const stateDir = mkdtempSync(join(tmpdir(), 'mahjong-worker-d1-'));

  beforeAll(async () => {
    applyLocalMigrations(stateDir);
    worker = await startTestWorker(stateDir);
  }, 60_000);

  afterAll(async () => {
    await worker?.stop();
    rmSync(stateDir, { recursive: true, force: true });
  });

  it('reports all migrations applied on GET /health?check=db against real workerd D1', async () => {
    const res = await worker.fetch('/health?check=db', {
      headers: { 'CF-Connecting-IP': '198.51.100.20' },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      d1: boolean;
      d1Healthy: boolean;
      d1LatencyMs: number;
      migrations: Record<string, boolean>;
    };
    expect(body).toMatchObject({
      ok: true,
      d1: true,
      d1Healthy: true,
      migrations: {
        statsTable: true,
        statsIndexes: true,
        replaysTable: true,
        deleteTokenColumn: true,
        replayIndexes: true,
        replayDedupColumn: true,
        handsMatchIdIndex: true,
        funnelTable: true,
        allApplied: true,
      },
    });
    expect(body.d1LatencyMs).toBeGreaterThanOrEqual(0);
  });

  it('supports POST /replays -> GET /replays/:id/meta (ETag/304, 0 views) -> DELETE /replays/:id (403/200/404)', async () => {
    const createRes = await worker.fetch('/replays', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '198.51.100.21',
      },
      body: makeReplayPayload('Workerd Runtime Parity Replay'),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      id: string;
      createdAt: number;
      deleteToken: string;
    };
    expect(created.id).toMatch(REPLAY_ID_RE);
    expect(typeof created.deleteToken).toBe('string');

    const metaRes = await worker.fetch(`/replays/${created.id}/meta`);
    expect(metaRes.status).toBe(200);
    expect(metaRes.headers.get('Cache-Control')).toBe('public, max-age=30');
    expect(metaRes.headers.get('X-Replay-Encoding')).toBe('full');
    const metaEtag = metaRes.headers.get('ETag');
    expect(metaEtag).toBeTruthy();
    const meta = cloudReplayMetaResponseSchema.parse(await metaRes.json());
    expect(meta).toMatchObject({
      ok: true,
      id: created.id,
      title: 'Workerd Runtime Parity Replay',
      views: 0,
      encoding: 'full',
    });

    const meta304 = await worker.fetch(`/replays/${created.id}/meta`, {
      headers: { 'If-None-Match': metaEtag! },
    });
    expect(meta304.status).toBe(304);

    // Repeating /meta must keep views at 0.
    const metaAgain = await worker.fetch(`/replays/${created.id}/meta`);
    expect(metaAgain.status).toBe(200);
    expect(cloudReplayMetaResponseSchema.parse(await metaAgain.json()).views).toBe(0);

    // Wrong delete token -> 403.
    const badDel = await worker.fetch(`/replays/${created.id}`, {
      method: 'DELETE',
      headers: { 'X-Delete-Token': 'wrong-token-workerd' },
    });
    expect(badDel.status).toBe(403);

    // Valid delete token -> 200.
    const okDel = await worker.fetch(`/replays/${created.id}`, {
      method: 'DELETE',
      headers: { 'X-Delete-Token': created.deleteToken },
    });
    expect(okDel.status).toBe(200);
    expect(cloudReplayDeleteResponseSchema.parse(await okDel.json())).toEqual({
      ok: true,
      id: created.id,
      deleted: true,
    });

    // Deleted replay returns 404.
    const afterDelMeta = await worker.fetch(`/replays/${created.id}/meta`);
    expect(afterDelMeta.status).toBe(404);
  });
});
