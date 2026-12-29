import { startsTooSoonToJoin } from '@mahjong/match-session';
import {
  generateMatchCode,
  type ListLobbiesResponse,
  type LobbyAggregateSummary,
  type LobbyRoomPreviewResponse,
  type LobbySummary,
  normalizeMatchCode,
  type QuickMatchResponse,
  quickMatchRequestSchema,
} from '@mahjong/protocol';
import { safeDecodePathSegment } from './http.js';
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
export const QUICK_MATCH_RESERVATION_TTL_MS = 15_000;
export const QUICK_MATCH_PENDING_JOIN_TTL_MS = 4_500;
/** Cloudflare Durable Object `storage.delete(string[])` hard batch limit. */
const MAX_STORAGE_DELETE_BATCH = 128;

export type LobbyPruneReason = 'list' | 'summary' | 'preview' | 'quick_match' | 'cap' | 'alarm';

export interface LobbyPruneStats {
  totalStalePruned: number;
  totalCapEvicted: number;
  pruneRuns: number;
  lastPrunedCount: number;
  lastPrunedAt: number | null;
}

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

interface PendingQuickMatchReservation {
  faanMin: 0 | 1 | 3 | 5 | undefined;
  reservedUntil: number;
  pendingSeats: number;
}

interface PendingJoinTracker {
  lastHumanCount: number;
  expiries: number[];
}

interface PendingFaanGrace {
  faanMin: 0 | 1 | 3 | 5;
  expiresAt: number;
}

export class LobbyRegistry implements DurableObject {
  private entries = new Map<string, Entry>();
  /** In-memory only: never persisted to `state.storage`. */
  private pendingQuickMatch = new Map<string, PendingQuickMatchReservation>();
  /** In-memory only: never persisted to `state.storage`. */
  private pendingJoins = new Map<string, PendingJoinTracker>();
  /** In-memory only: temporary faanMin grace window until client `setRules` registers. */
  private pendingFaanGrace = new Map<string, PendingFaanGrace>();
  private pruneStats: LobbyPruneStats = {
    totalStalePruned: 0,
    totalCapEvicted: 0,
    pruneRuns: 0,
    lastPrunedCount: 0,
    lastPrunedAt: null,
  };

  constructor(
    private state: DurableObjectState,
    /** The runtime always passes the env bindings second. */
    _env?: unknown,
    private readonly codeGenerator: () => string = generateMatchCode,
  ) {
    state.blockConcurrencyWhile(async () => {
      const stored = await state.storage.list<Entry>();
      for (const [code, entry] of stored) this.entries.set(code, entry);
    });
  }

  /** Return a snapshot of in-memory stale-pruning & cap-eviction counters. */
  getPruneStats(): LobbyPruneStats {
    return { ...this.pruneStats };
  }

  /**
   * Proactive Durable Object alarm hook: evicts stale lobbies even when no
   * `/list` or `/summary` reads arrive, and re-arms for the next soonest expiry.
   */
  async alarm(): Promise<void> {
    const now = Date.now();
    await this.evictStale(now, 'alarm');
    await this.scheduleNextPruneAlarm();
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
        body.summary === null ||
        Array.isArray(body.summary)
      ) {
        return new Response('bad body', { status: 400 });
      }
      const now = Date.now();
      const summary = body.summary as LobbySummary;
      const entry: Entry = { summary, updatedAt: now };
      this.entries.set(body.code, entry);
      this.onRegisterPending(body.code, summary, now);
      await this.state.storage.put(body.code, entry);
      await this.enforceCap(now);
      await this.scheduleNextPruneAlarm();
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
      this.pendingQuickMatch.delete(body.code);
      this.pendingJoins.delete(body.code);
      this.pendingFaanGrace.delete(body.code);
      await this.state.storage.delete(body.code);
      return new Response('ok');
    }
    if (req.method === 'GET' && url.pathname === '/list') {
      const faanMinRaw = url.searchParams.get('faanMin')?.trim() ?? '';
      let faanMinFilter: 0 | 1 | 3 | 5 | undefined;
      if (faanMinRaw !== '') {
        const parsed = Number(faanMinRaw);
        if (parsed !== 0 && parsed !== 1 && parsed !== 3 && parsed !== 5) {
          return new Response(JSON.stringify({ error: 'invalid faanMin filter' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
          });
        }
        faanMinFilter = parsed;
      }

      const openSeatRaw = url.searchParams.get('hasOpenSeat')?.trim() ?? '';
      let openSeatFilter: boolean | undefined;
      if (openSeatRaw !== '') {
        if (openSeatRaw !== 'true' && openSeatRaw !== 'false') {
          return new Response(JSON.stringify({ error: 'invalid hasOpenSeat filter' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
          });
        }
        openSeatFilter = openSeatRaw === 'true';
      }

      const phaseRaw = url.searchParams.get('phase')?.trim() ?? '';
      let phaseFilter: 'waiting' | 'turn' | undefined;
      if (phaseRaw !== '') {
        if (phaseRaw !== 'waiting' && phaseRaw !== 'turn') {
          return new Response(JSON.stringify({ error: 'invalid phase filter' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
          });
        }
        phaseFilter = phaseRaw;
      }

      const matchLengthRaw = url.searchParams.get('matchLength')?.trim() ?? '';
      let matchLengthFilter: 'endless' | 'east' | 'full' | undefined;
      if (matchLengthRaw !== '') {
        if (
          matchLengthRaw !== 'endless' &&
          matchLengthRaw !== 'east' &&
          matchLengthRaw !== 'full'
        ) {
          return new Response(JSON.stringify({ error: 'invalid matchLength filter' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
          });
        }
        matchLengthFilter = matchLengthRaw;
      }

      await this.evictStale(Date.now(), 'list');
      const lobbies = [...this.entries.values()]
        .map((e) => e.summary)
        .filter((s) => {
          if (faanMinFilter !== undefined && s.rules.faanMin !== faanMinFilter) return false;
          if (openSeatFilter !== undefined) {
            const hasOpen = s.humanCount + s.botCount < s.totalSeats;
            if (hasOpen !== openSeatFilter) return false;
          }
          if (phaseFilter === 'waiting' && s.isInProgress) return false;
          if (phaseFilter === 'turn' && !s.isInProgress) return false;
          if (matchLengthFilter !== undefined) {
            const effectiveMatchLength = s.matchLength ?? s.rules.matchLength ?? 'endless';
            if (effectiveMatchLength !== matchLengthFilter) return false;
          }
          return true;
        })
        .sort((a, b) => lobbySortRank(a) - lobbySortRank(b) || a.code.localeCompare(b.code));

      const isFiltered =
        faanMinFilter !== undefined ||
        openSeatFilter !== undefined ||
        phaseFilter !== undefined ||
        matchLengthFilter !== undefined;
      const body: ListLobbiesResponse = { lobbies };
      return new Response(JSON.stringify(body), {
        headers: {
          'Content-Type': 'application/json',
          ...CORS_HEADERS,
          'Cache-Control': isFiltered ? 'no-store' : 'public, max-age=2',
        },
      });
    }
    if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname === '/summary') {
      await this.evictStale(Date.now(), 'summary');
      let openLobbies = 0;
      let activeMatches = 0;
      let totalPlayers = 0;
      let totalViewers = 0;
      for (const { summary: s } of this.entries.values()) {
        totalPlayers += s.humanCount;
        totalViewers += s.viewers ?? 0;
        if (s.isInProgress) {
          activeMatches++;
        } else if (s.humanCount + s.botCount < s.totalSeats) {
          openLobbies++;
        }
      }
      const body: LobbyAggregateSummary = {
        openLobbies,
        activeMatches,
        totalPlayers,
        totalViewers,
      };
      return new Response(req.method === 'HEAD' ? null : JSON.stringify(body), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          ...CORS_HEADERS,
          'Cache-Control': 'public, max-age=5',
        },
      });
    }
    if ((req.method === 'GET' || req.method === 'HEAD') && url.pathname.startsWith('/room/')) {
      const rawSegment = url.pathname.slice('/room/'.length);
      if (rawSegment.includes('/')) {
        return new Response(req.method === 'HEAD' ? null : JSON.stringify({ error: 'not found' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
        });
      }
      const decoded = safeDecodePathSegment(rawSegment);
      const code = decoded === null ? null : normalizeMatchCode(decoded);
      if (code === null) {
        return new Response(
          req.method === 'HEAD' ? null : JSON.stringify({ error: 'invalid match code' }),
          {
            status: 400,
            headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
          },
        );
      }
      await this.evictStale(Date.now(), 'preview');
      const entry = this.entries.get(code);
      if (!entry) {
        return new Response(
          req.method === 'HEAD' ? null : JSON.stringify({ error: 'lobby not found' }),
          {
            status: 404,
            headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
          },
        );
      }
      const body: LobbyRoomPreviewResponse = { ok: true, lobby: entry.summary };
      return new Response(req.method === 'HEAD' ? null : JSON.stringify(body), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          ...CORS_HEADERS,
          'Cache-Control': 'public, max-age=3',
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
    const now = Date.now();
    await this.evictStale(now, 'quick_match');
    this.prunePending(now);

    // Find open waiting lobbies with at least one free seat (accounting for
    // short-lived pending joins) and matching faanMin. Exclude private/manual
    // rooms (`s.quickMatch === false`), while keeping legacy `undefined` fixtures eligible.
    const candidates = [...this.entries.values()].filter((e) => {
      const s = e.summary;
      if (s.isInProgress) return false;
      if (s.quickMatch === false) return false;
      if (s.humanCount <= 0) return false;
      if (startsTooSoonToJoin(s, now)) return false;
      const activeJoins = this.activePendingJoinCount(s.code, now);
      if (s.humanCount + s.botCount + activeJoins >= s.totalSeats) return false;
      const effectiveFaanMin = this.effectiveFaanMinFor(s, now);
      if (faanMin !== undefined && effectiveFaanMin !== faanMin) return false;
      return true;
    });

    candidates.sort((a, b) => {
      const aTotal = a.summary.humanCount + this.activePendingJoinCount(a.summary.code, now);
      const bTotal = b.summary.humanCount + this.activePendingJoinCount(b.summary.code, now);
      return (
        bTotal - aTotal ||
        b.summary.humanCount - a.summary.humanCount ||
        b.updatedAt - a.updatedAt ||
        a.summary.code.localeCompare(b.summary.code)
      );
    });

    const best = candidates[0];
    if (best) {
      this.addPendingJoin(best.summary.code, best.summary.humanCount, now);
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

    // Check active in-memory reservations for rooms currently being joined so
    // concurrent quick-match requests pair into the same room up to 4 seats.
    const pendingCandidates = [...this.pendingQuickMatch.entries()].filter(([, res]) => {
      if (now >= res.reservedUntil) return false;
      if (res.pendingSeats >= 4) return false;
      if (faanMin !== undefined && (res.faanMin ?? 0) !== faanMin) return false;
      return true;
    });
    pendingCandidates.sort(
      ([codeA, a], [codeB, b]) =>
        b.pendingSeats - a.pendingSeats ||
        b.reservedUntil - a.reservedUntil ||
        codeA.localeCompare(codeB),
    );
    const bestPending = pendingCandidates[0];
    if (bestPending) {
      const [pendingCode, pendingRes] = bestPending;
      pendingRes.pendingSeats += 1;
      const resBody: QuickMatchResponse = {
        matchCode: pendingCode,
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
      if (!this.entries.has(candidate) && !this.pendingQuickMatch.has(candidate)) {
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
    this.pendingQuickMatch.set(freshCode, {
      faanMin,
      reservedUntil: now + QUICK_MATCH_RESERVATION_TTL_MS,
      pendingSeats: 1,
    });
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

  private prunePending(now: number): void {
    for (const [code, res] of this.pendingQuickMatch) {
      if (now >= res.reservedUntil) {
        this.pendingQuickMatch.delete(code);
      }
    }
    for (const [code, tracker] of this.pendingJoins) {
      tracker.expiries = tracker.expiries.filter((exp) => exp > now);
      if (tracker.expiries.length === 0) {
        this.pendingJoins.delete(code);
      }
    }
    for (const [code, grace] of this.pendingFaanGrace) {
      if (now >= grace.expiresAt) {
        this.pendingFaanGrace.delete(code);
      }
    }
  }

  private effectiveFaanMinFor(summary: LobbySummary, now: number): number {
    const grace = this.pendingFaanGrace.get(summary.code);
    if (grace && now < grace.expiresAt && summary.rules.faanMin === 0) {
      return grace.faanMin;
    }
    return summary.rules.faanMin;
  }

  private activePendingJoinCount(code: string, now: number): number {
    const tracker = this.pendingJoins.get(code);
    if (!tracker) return 0;
    tracker.expiries = tracker.expiries.filter((exp) => exp > now);
    if (tracker.expiries.length === 0) {
      this.pendingJoins.delete(code);
      return 0;
    }
    return tracker.expiries.length;
  }

  private addPendingJoin(code: string, currentHumanCount: number, now: number): void {
    const existing = this.pendingJoins.get(code);
    const expiry = now + QUICK_MATCH_PENDING_JOIN_TTL_MS;
    if (existing) {
      existing.expiries = existing.expiries.filter((exp) => exp > now);
      existing.lastHumanCount = currentHumanCount;
      existing.expiries.push(expiry);
    } else {
      this.pendingJoins.set(code, {
        lastHumanCount: currentHumanCount,
        expiries: [expiry],
      });
    }
  }

  private onRegisterPending(code: string, summary: LobbySummary, now: number): void {
    const reserved = this.pendingQuickMatch.get(code);
    if (reserved) {
      this.pendingQuickMatch.delete(code);
      if (
        !summary.isInProgress &&
        summary.quickMatch !== false &&
        now < reserved.reservedUntil &&
        summary.humanCount > 0
      ) {
        const remaining = Math.max(0, reserved.pendingSeats - summary.humanCount);
        if (remaining > 0) {
          const expiries: number[] = [];
          const exp = now + QUICK_MATCH_PENDING_JOIN_TTL_MS;
          for (let i = 0; i < remaining; i++) expiries.push(exp);
          this.pendingJoins.set(code, {
            lastHumanCount: summary.humanCount,
            expiries,
          });
        }
        if (
          reserved.faanMin !== undefined &&
          reserved.faanMin !== 0 &&
          summary.rules.faanMin === 0 &&
          summary.humanCount <= 1
        ) {
          this.pendingFaanGrace.set(code, {
            faanMin: reserved.faanMin,
            expiresAt: now + QUICK_MATCH_PENDING_JOIN_TTL_MS,
          });
        } else if (summary.rules.faanMin !== 0) {
          this.pendingFaanGrace.delete(code);
        }
      } else {
        this.pendingFaanGrace.delete(code);
      }
      return;
    }

    const grace = this.pendingFaanGrace.get(code);
    if (
      grace &&
      (summary.isInProgress ||
        summary.quickMatch === false ||
        summary.rules.faanMin !== 0 ||
        now >= grace.expiresAt)
    ) {
      this.pendingFaanGrace.delete(code);
    }

    const tracker = this.pendingJoins.get(code);
    if (!tracker) return;
    if (summary.isInProgress || summary.quickMatch === false) {
      this.pendingJoins.delete(code);
      return;
    }
    tracker.expiries = tracker.expiries.filter((exp) => exp > now);
    if (summary.humanCount > tracker.lastHumanCount) {
      const arrived = summary.humanCount - tracker.lastHumanCount;
      tracker.expiries.splice(0, arrived);
    }
    tracker.lastHumanCount = summary.humanCount;
    if (tracker.expiries.length === 0) {
      this.pendingJoins.delete(code);
    }
  }

  private async deleteStorageKeys(keys: string[]): Promise<void> {
    for (let i = 0; i < keys.length; i += MAX_STORAGE_DELETE_BATCH) {
      await this.state.storage.delete(keys.slice(i, i + MAX_STORAGE_DELETE_BATCH));
    }
  }

  private async scheduleNextPruneAlarm(): Promise<void> {
    const storage = this.state.storage as DurableObjectStorage & {
      setAlarm?: (scheduledTime: number | Date) => Promise<void>;
      deleteAlarm?: () => Promise<void>;
    };
    if (typeof storage.setAlarm !== 'function') return;
    let oldestUpdatedAt: number | null = null;
    for (const entry of this.entries.values()) {
      if (typeof entry.updatedAt === 'number' && Number.isFinite(entry.updatedAt)) {
        if (oldestUpdatedAt === null || entry.updatedAt < oldestUpdatedAt) {
          oldestUpdatedAt = entry.updatedAt;
        }
      }
    }
    if (oldestUpdatedAt === null) {
      if (typeof storage.deleteAlarm === 'function') await storage.deleteAlarm();
      return;
    }
    await storage.setAlarm(oldestUpdatedAt + STALE_MS + 1_000);
  }

  private async evictStale(now: number, reason: LobbyPruneReason): Promise<number> {
    const stale: string[] = [];
    for (const [code, entry] of this.entries) {
      const validTimestamp =
        typeof entry?.updatedAt === 'number' && Number.isFinite(entry.updatedAt);
      if (!validTimestamp || now - entry.updatedAt > STALE_MS) {
        this.entries.delete(code);
        this.pendingJoins.delete(code);
        this.pendingFaanGrace.delete(code);
        stale.push(code);
      }
    }
    if (stale.length > 0) {
      await this.deleteStorageKeys(stale);
      this.pruneStats.totalStalePruned += stale.length;
      this.pruneStats.pruneRuns += 1;
      this.pruneStats.lastPrunedCount = stale.length;
      this.pruneStats.lastPrunedAt = now;
      logEvent('info', 'lobby_stale_pruned', {
        reason,
        prunedCount: stale.length,
        remaining: this.entries.size,
      });
    }
    return stale.length;
  }

  /** Bound map + storage size by evicting stale entries, then oldest entries if still over cap. */
  private async enforceCap(now: number): Promise<void> {
    if (this.entries.size <= MAX_LOBBIES) return;
    await this.evictStale(now, 'cap');
    if (this.entries.size <= MAX_LOBBIES) return;
    const byAge = [...this.entries.entries()].sort((a, b) => a[1].updatedAt - b[1].updatedAt);
    const excess = this.entries.size - MAX_LOBBIES;
    const evictCodes: string[] = [];
    for (let i = 0; i < excess; i++) {
      const code = byAge[i]?.[0];
      if (!code) break;
      this.entries.delete(code);
      this.pendingJoins.delete(code);
      this.pendingFaanGrace.delete(code);
      evictCodes.push(code);
    }
    if (evictCodes.length > 0) {
      await this.deleteStorageKeys(evictCodes);
      this.pruneStats.totalCapEvicted += evictCodes.length;
      logEvent('info', 'lobby_cap_evicted', {
        evictedCount: evictCodes.length,
        remaining: this.entries.size,
      });
    }
  }
}

/**
 * Sort priority for public lobby listing:
 *   0 — joinable waiting room (has open seat and not yet in progress)
 *   1 — full waiting room (waiting, all 4 seats occupied)
 *   2 — active in-progress match
 */
function lobbySortRank(s: LobbySummary): number {
  if (s.isInProgress) return 2;
  return s.humanCount + s.botCount < s.totalSeats ? 0 : 1;
}
