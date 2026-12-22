import {
  type ListLobbiesResponse,
  type LobbySummary,
  type QuickMatchResponse,
  generateMatchCode,
  quickMatchRequestSchema,
} from '@mahjong/protocol';
import { logEvent } from './log.js';

/**
 * Singleton Durable Object that tracks public summaries of every live
 * match room so the lobby-browser and quick-match endpoints can resolve
 * in one request.
 *
 * Routes:
 *   POST /register    body `{ code, summary }` — upsert.
 *   POST /unregister  body `{ code }`          — remove.
 *   GET  /list        — return `{ lobbies: LobbySummary[] }`.
 *   POST /quick-match body `{ faanMin? }`      — match into an open waiting
 *                     lobby or allocate a fresh 5-char match code.
 */

export const STALE_MS = 5 * 60 * 1000;
export const MAX_LOBBIES = 500;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Cache-Control': 'no-store',
} as const;

interface Entry {
  summary: LobbySummary;
  updatedAt: number;
}

export class LobbyRegistry implements DurableObject {
  private entries = new Map<string, Entry>();
  private readonly codeGenerator: () => string;

  constructor(
    private state: DurableObjectState,
    codeGenerator: () => string = generateMatchCode,
  ) {
    this.codeGenerator = codeGenerator;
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
    if (req.method === 'POST' && url.pathname === '/quick-match') {
      return this.handleQuickMatch(req);
    }
    return new Response('not found', { status: 404 });
  }

  private async handleQuickMatch(req: Request): Promise<Response> {
    const text = await req.text();
    let raw: unknown = {};
    if (text.trim().length > 0) {
      try {
        raw = JSON.parse(text);
      } catch {
        return new Response(JSON.stringify({ error: 'invalid JSON' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
        });
      }
    }
    const parsed = quickMatchRequestSchema.safeParse(raw);
    if (!parsed.success) {
      return new Response(JSON.stringify({ error: 'invalid quick-match options' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
      });
    }

    const faanMin = parsed.data.faanMin;
    await this.evictStale(Date.now());

    // Find open waiting lobbies with at least one free seat and matching faanMin.
    // Prefer rooms with more humans already waiting (closest to launching), then
    // most recently updated, then alphabetical code for deterministic selection.
    const candidates = [...this.entries.values()].filter((e) => {
      const s = e.summary;
      if (s.isInProgress) return false;
      if (s.humanCount <= 0) return false;
      if (s.humanCount + s.botCount >= s.totalSeats) return false;
      if (faanMin !== undefined && s.rules.faanMin !== faanMin) return false;
      return true;
    });

    candidates.sort(
      (a, b) =>
        b.summary.humanCount - a.summary.humanCount ||
        b.updatedAt - a.updatedAt ||
        a.summary.code.localeCompare(b.summary.code),
    );

    const best = candidates[0];
    if (best) {
      const resBody: QuickMatchResponse = {
        matchCode: best.summary.code,
        created: false,
      };
      logEvent('info', 'quick_match', {
        matchCode: resBody.matchCode,
        created: false,
        faanMin: faanMin ?? null,
      });
      return new Response(JSON.stringify(resBody), {
        status: 200,
        headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
      });
    }

    let freshCode: string | null = null;
    for (let i = 0; i < 32; i++) {
      const candidate = this.codeGenerator();
      if (!this.entries.has(candidate)) {
        freshCode = candidate;
        break;
      }
    }
    if (freshCode === null) {
      logEvent('error', 'quick_match_allocation_exhausted', { entries: this.entries.size });
      return new Response(JSON.stringify({ error: 'unable to allocate match code' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
      });
    }
    const resBody: QuickMatchResponse = {
      matchCode: freshCode,
      created: true,
    };
    logEvent('info', 'quick_match', {
      matchCode: resBody.matchCode,
      created: true,
      faanMin: faanMin ?? null,
    });
    return new Response(JSON.stringify(resBody), {
      status: 200,
      headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
    });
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
