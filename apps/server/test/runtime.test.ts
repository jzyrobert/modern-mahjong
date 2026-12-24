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

  it('seats a player who connects to a room, and lists the lobby', async () => {
    const base = `127.0.0.1:${worker.port}`;
    const ws = new WebSocket(`ws://${base}/parties/match-room/WRKRD`);
    try {
      const answer = new Promise<ServerMessage>((resolve, reject) => {
        ws.addEventListener('error', () => reject(new Error('socket failed')));
        ws.addEventListener('message', (ev) => {
          const msg = JSON.parse(String(ev.data)) as ServerMessage;
          if (msg.t === 'state' || msg.t === 'error') resolve(msg);
        });
      });
      ws.addEventListener('open', () =>
        ws.send(
          JSON.stringify({
            t: 'hello',
            protocolVersion: PROTOCOL_VERSION,
            playerId: 'pHost',
            displayName: 'Host',
            matchCode: 'WRKRD',
          } satisfies ClientMessage),
        ),
      );
      expect(await answer).toMatchObject({ t: 'state', you: 0 });
      const lobbies = await (await worker.fetch('/lobbies')).text();
      expect(lobbies).toContain('WRKRD');
    } finally {
      ws.close();
    }
  });
});
