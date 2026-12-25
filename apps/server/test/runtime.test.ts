import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type ClientMessage,
  PROTOCOL_VERSION,
  type ServerMessage,
  isValidMatchCode,
} from '@mahjong/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Unstable_DevWorker, unstable_dev } from 'wrangler';

const SERVER_DIR = fileURLToPath(new URL('..', import.meta.url));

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
    worker = await unstable_dev(`${SERVER_DIR}src/index.ts`, {
      config: `${SERVER_DIR}wrangler.toml`,
      ip: '127.0.0.1',
      logLevel: 'error',
      persistTo: stateDir,
      experimental: { disableExperimentalWarning: true, testMode: true },
    });
  }, 60_000);

  afterAll(async () => {
    await worker?.stop();
    rmSync(stateDir, { recursive: true, force: true });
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
    const ws = new WebSocket(`ws://127.0.0.1:${worker.port}/parties/match-room/${room}${query}`);
    const answer = await new Promise<ServerMessage>((resolve, reject) => {
      ws.addEventListener('error', () => reject(new Error('socket failed')));
      ws.addEventListener('message', (ev) => {
        const msg = JSON.parse(String(ev.data)) as ServerMessage;
        if (msg.t === 'state' || msg.t === 'error') resolve(msg);
      });
      ws.addEventListener('open', () =>
        ws.send(
          JSON.stringify({
            t: 'hello',
            protocolVersion: PROTOCOL_VERSION,
            playerId: 'pHost',
            displayName: 'Host',
            matchCode: room,
            ...hello,
          } satisfies ClientMessage),
        ),
      );
    });
    return { ws, answer };
  }

  it('seats a player who connects to a room, and lists the lobby', async () => {
    const { ws, answer } = await enter('WRKRD', {});
    try {
      expect(answer).toMatchObject({ t: 'state', you: 0 });
      const lobbies = await (await worker.fetch('/lobbies')).text();
      expect(lobbies).toContain('WRKRD');
    } finally {
      ws.close();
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
      for (const { ws } of [host, ...watchers]) ws.close();
    }
  });
});
