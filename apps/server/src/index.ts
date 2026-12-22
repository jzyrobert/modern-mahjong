import { isValidMatchCode } from '@mahjong/protocol';
import { routePartykitRequest } from 'partyserver';
import { LobbyRegistry } from './LobbyRegistry.js';
import { MatchRoom } from './MatchRoom.js';
import { type StatsEnv, handleStats } from './stats.js';

export { MatchRoom, LobbyRegistry };

export interface Env extends StatsEnv {
  MatchRoom: DurableObjectNamespace;
  LobbyRegistry: DurableObjectNamespace;
}

const CORS_PREFLIGHT_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
} as const;

const PARTY_PATH_RE = /^\/parties\/([^/]+)\/([^/]+)(?:\/.*)?$/;

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);

    // Lightweight health / deploy-verification endpoint.
    if (url.pathname === '/health' && (req.method === 'GET' || req.method === 'OPTIONS')) {
      if (req.method === 'OPTIONS') {
        return new Response(null, { headers: CORS_PREFLIGHT_HEADERS });
      }
      return new Response(JSON.stringify({ ok: true, statsConfigured: Boolean(env.STATS) }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
          'Access-Control-Allow-Origin': '*',
        },
      });
    }

    // Play statistics: client beacons + the admin dashboard (`stats.ts`).
    const stats = await handleStats(req, env, ctx);
    if (stats) return stats;

    // Public lobby-browser endpoint. Proxies to the singleton
    // `LobbyRegistry` DO, which keeps the live summary map.
    if (url.pathname === '/lobbies' && (req.method === 'GET' || req.method === 'OPTIONS')) {
      if (req.method === 'OPTIONS') {
        return new Response(null, { headers: CORS_PREFLIGHT_HEADERS });
      }
      const id = env.LobbyRegistry.idFromName('global');
      const stub = env.LobbyRegistry.get(id);
      return stub.fetch('http://internal/list');
    }

    // Restrict partyserver routing strictly to `MatchRoom` with valid
    // 5-char match codes so external requests can never instantiate
    // arbitrary DOs or hit `LobbyRegistry` directly.
    const partyMatch = PARTY_PATH_RE.exec(url.pathname);
    if (partyMatch) {
      const partyName = partyMatch[1] ?? '';
      const roomCode = decodeURIComponent(partyMatch[2] ?? '');
      if (partyName !== 'match-room') {
        return new Response('Not found', { status: 404 });
      }
      if (!isValidMatchCode(roomCode)) {
        return new Response('Invalid match code', { status: 400 });
      }
      const partyEnv: Record<string, unknown> = { MatchRoom: env.MatchRoom };
      return (
        (await routePartykitRequest(req, partyEnv)) ?? new Response('Not found', { status: 404 })
      );
    }

    return new Response('Not found', { status: 404 });
  },
};
