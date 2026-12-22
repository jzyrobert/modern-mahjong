import type { ListLobbiesResponse, LobbySummary } from '@mahjong/protocol';

/**
 * Singleton Durable Object that tracks public summaries of every live
 * match room so the lobby-browser endpoint can return them in one
 * request.
 *
 * Routes:
 *   POST /register   body `{ code, summary }` — upsert.
 *   POST /unregister body `{ code }`         — remove.
 *   GET  /list       — return `{ lobbies: LobbySummary[] }`.
 */

export const STALE_MS = 5 * 60 * 1000;
export const MAX_LOBBIES = 500;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Cache-Control': 'no-store',
} as const;

interface Entry {
  summary: LobbySummary;
  updatedAt: number;
}

export class LobbyRegistry implements DurableObject {
  private entries = new Map<string, Entry>();

  constructor(private state: DurableObjectState) {
    state.blockConcurrencyWhile(async () => {
      const stored = await state.storage.list<Entry>();
      for (const [code, entry] of stored) this.entries.set(code, entry);
    });
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === 'POST' && url.pathname === '/register') {
      let body: { code?: unknown; summary?: unknown };
      try {
        body = (await req.json()) as { code?: unknown; summary?: unknown };
      } catch {
        return new Response('bad json', { status: 400 });
      }
      if (
        typeof body.code !== 'string' ||
        body.code.length === 0 ||
        body.code.length > 16 ||
        typeof body.summary !== 'object' ||
        body.summary === null
      ) {
        return new Response('bad body', { status: 400 });
      }
      const now = Date.now();
      const entry: Entry = { summary: body.summary as LobbySummary, updatedAt: now };
      this.entries.set(body.code, entry);
      await this.state.storage.put(body.code, entry);
      await this.enforceCap(now);
      return new Response('ok');
    }
    if (req.method === 'POST' && url.pathname === '/unregister') {
      let body: { code?: unknown };
      try {
        body = (await req.json()) as { code?: unknown };
      } catch {
        return new Response('bad json', { status: 400 });
      }
      if (typeof body.code !== 'string' || body.code.length === 0 || body.code.length > 16) {
        return new Response('bad body', { status: 400 });
      }
      this.entries.delete(body.code);
      await this.state.storage.delete(body.code);
      return new Response('ok');
    }
    if (req.method === 'GET' && url.pathname === '/list') {
      await this.evictStale(Date.now());
      const body: ListLobbiesResponse = {
        lobbies: [...this.entries.values()]
          .map((e) => e.summary)
          .sort((a, b) => a.code.localeCompare(b.code)),
      };
      return new Response(JSON.stringify(body), {
        headers: {
          'Content-Type': 'application/json',
          ...CORS_HEADERS,
        },
      });
    }
    return new Response('not found', { status: 404 });
  }

  private async evictStale(now: number): Promise<void> {
    const stale: string[] = [];
    for (const [code, entry] of this.entries) {
      if (now - entry.updatedAt > STALE_MS) {
        this.entries.delete(code);
        stale.push(code);
      }
    }
    if (stale.length > 0) await this.state.storage.delete(stale);
  }

  /** Bound map + storage size by evicting stale entries, then oldest entries if still over cap. */
  private async enforceCap(now: number): Promise<void> {
    if (this.entries.size <= MAX_LOBBIES) return;
    await this.evictStale(now);
    if (this.entries.size <= MAX_LOBBIES) return;
    const byAge = [...this.entries.entries()].sort((a, b) => a[1].updatedAt - b[1].updatedAt);
    const excess = this.entries.size - MAX_LOBBIES;
    const evictCodes: string[] = [];
    for (let i = 0; i < excess; i++) {
      const code = byAge[i]?.[0];
      if (!code) break;
      this.entries.delete(code);
      evictCodes.push(code);
    }
    if (evictCodes.length > 0) await this.state.storage.delete(evictCodes);
  }
}
