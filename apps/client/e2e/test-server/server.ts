import { createServer, type IncomingMessage } from 'node:http';
import { MatchSession, type Outbound, startsTooSoonToJoin } from '@mahjong/match-session';
import {
  generateMatchCode,
  type ListLobbiesResponse,
  type LobbySummary,
  type QuickMatchResponse,
  quickMatchRequestSchema,
} from '@mahjong/protocol';
import { type WebSocket, WebSocketServer } from 'ws';

/**
 * In-process test-only WebSocket server that wraps the real `MatchSession`
 * class so multi-player e2e flows can run against the production protocol
 * without needing wrangler/Cloudflare workers in CI. The browser pages
 * connect via `ws://127.0.0.1:<port>/parties/match-room/<code>?...` —
 * the same URL shape `createOnlineTransport` uses against the production
 * partyserver.
 *
 * One `MatchSession` is allocated per match-code prefix in the URL.
 * Sessions live for the lifetime of the test server (no persistence —
 * tests should use a fresh server per test or per test file).
 *
 * Also exposes `GET /lobbies` over plain HTTP so the lobby-browser
 * client path can be exercised against the same in-process sessions.
 * Each room's `publicSummary(code)` is aggregated on every request;
 * rooms with no human host return null and are filtered out. Lives on
 * the same port as the WS upgrades via an explicit `http.Server` that
 * the WSS attaches to in `noServer` mode.
 */
interface RoomCtx {
  session: MatchSession;
  /** Live connection id → ws so `Outbound.kind === 'sendTo'` can target one. */
  connections: Map<string, WebSocket>;
  // `setTimeout` returns `number` under the Expo/DOM-typed `tsconfig.json`
  // (extends `expo/tsconfig.base` → `lib: ["DOM", "ESNext"]`), even though
  // this file actually runs in Node — Node's setTimeout return value is
  // assignment-compatible with `number` at runtime, so we type it as
  // `ReturnType<typeof setTimeout>` to stay portable.
  alarmTimer: ReturnType<typeof setTimeout> | null;
}

export interface TestServerOptions {
  /** Override quick-match countdown duration in milliseconds (defaults to MatchSession default or `QUICK_MATCH_COUNTDOWN_MS`). */
  quickMatchCountdownMs?: number;
}

export interface TestServerHandle {
  /** Bound port (useful when started with `port: 0` to grab a free one). */
  port: number;
  /** Close all sockets + the listening server. */
  close(): Promise<void>;
}

const RESERVATION_TTL_MS = 15_000;
const PENDING_JOIN_TTL_MS = 4_500;
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Quick-Match-Countdown-Ms',
} as const;

interface PendingReservation {
  faanMin: 0 | 1 | 3 | 5 | undefined;
  reservedUntil: number;
  pendingSeats: number;
  countdownMs?: number | undefined;
}

interface PendingJoinTracker {
  lastHumanCount: number;
  expiries: number[];
}

interface PendingFaanGrace {
  faanMin: 0 | 1 | 3 | 5;
  expiresAt: number;
}

function parseCountdownValue(raw: string | string[] | null | undefined): number | undefined {
  const str = Array.isArray(raw) ? raw[0] : raw;
  if (typeof str !== 'string' || str.trim().length === 0) return undefined;
  const n = Number(str);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

export function startTestServer(port = 0, opts?: TestServerOptions): Promise<TestServerHandle> {
  return new Promise((resolve, reject) => {
    const rooms = new Map<string, RoomCtx>();
    const pendingQuickMatch = new Map<string, PendingReservation>();
    const pendingJoins = new Map<string, PendingJoinTracker>();
    const pendingFaanGrace = new Map<string, PendingFaanGrace>();
    const defaultCountdownMs =
      opts?.quickMatchCountdownMs !== undefined &&
      Number.isFinite(opts.quickMatchCountdownMs) &&
      opts.quickMatchCountdownMs >= 0
        ? opts.quickMatchCountdownMs
        : parseCountdownValue(process.env.QUICK_MATCH_COUNTDOWN_MS);
    let nextConnId = 1;
    let closing = false;

    const prunePending = (now: number): void => {
      for (const [code, res] of pendingQuickMatch) {
        if (now >= res.reservedUntil) pendingQuickMatch.delete(code);
      }
      for (const [code, tracker] of pendingJoins) {
        tracker.expiries = tracker.expiries.filter((exp) => exp > now);
        if (tracker.expiries.length === 0) pendingJoins.delete(code);
      }
      for (const [code, grace] of pendingFaanGrace) {
        if (now >= grace.expiresAt) pendingFaanGrace.delete(code);
      }
    };

    const effectiveFaanMinFor = (summary: LobbySummary, now: number): number => {
      const grace = pendingFaanGrace.get(summary.code);
      if (grace && now < grace.expiresAt && summary.rules.faanMin === 0) {
        return grace.faanMin;
      }
      return summary.rules.faanMin;
    };

    const activePendingJoinCount = (code: string, now: number): number => {
      const tracker = pendingJoins.get(code);
      if (!tracker) return 0;
      tracker.expiries = tracker.expiries.filter((exp) => exp > now);
      if (tracker.expiries.length === 0) {
        pendingJoins.delete(code);
        return 0;
      }
      return tracker.expiries.length;
    };

    const addPendingJoin = (code: string, currentHumanCount: number, now: number): void => {
      const existing = pendingJoins.get(code);
      const expiry = now + PENDING_JOIN_TTL_MS;
      if (existing) {
        existing.expiries = existing.expiries.filter((exp) => exp > now);
        existing.lastHumanCount = currentHumanCount;
        existing.expiries.push(expiry);
      } else {
        pendingJoins.set(code, { lastHumanCount: currentHumanCount, expiries: [expiry] });
      }
    };

    const syncPendingForRoom = (code: string, summary: LobbySummary | null, now: number): void => {
      if (summary === null) {
        pendingQuickMatch.delete(code);
        pendingJoins.delete(code);
        pendingFaanGrace.delete(code);
        return;
      }
      const reserved = pendingQuickMatch.get(code);
      if (reserved) {
        pendingQuickMatch.delete(code);
        if (
          !summary.isInProgress &&
          summary.quickMatch !== false &&
          now < reserved.reservedUntil &&
          summary.humanCount > 0
        ) {
          const remaining = Math.max(0, reserved.pendingSeats - summary.humanCount);
          if (remaining > 0) {
            const exp = now + PENDING_JOIN_TTL_MS;
            pendingJoins.set(code, {
              lastHumanCount: summary.humanCount,
              expiries: new Array<number>(remaining).fill(exp),
            });
          }
          if (
            reserved.faanMin !== undefined &&
            reserved.faanMin !== 0 &&
            summary.rules.faanMin === 0 &&
            summary.humanCount <= 1
          ) {
            pendingFaanGrace.set(code, {
              faanMin: reserved.faanMin,
              expiresAt: now + PENDING_JOIN_TTL_MS,
            });
          } else if (summary.rules.faanMin !== 0) {
            pendingFaanGrace.delete(code);
          }
        } else {
          pendingFaanGrace.delete(code);
        }
        return;
      }
      const grace = pendingFaanGrace.get(code);
      if (
        grace &&
        (summary.isInProgress ||
          summary.quickMatch === false ||
          summary.rules.faanMin !== 0 ||
          now >= grace.expiresAt)
      ) {
        pendingFaanGrace.delete(code);
      }
      const tracker = pendingJoins.get(code);
      if (!tracker) return;
      if (summary.isInProgress || summary.quickMatch === false) {
        pendingJoins.delete(code);
        return;
      }
      tracker.expiries = tracker.expiries.filter((exp) => exp > now);
      if (summary.humanCount > tracker.lastHumanCount) {
        tracker.expiries.splice(0, summary.humanCount - tracker.lastHumanCount);
      }
      tracker.lastHumanCount = summary.humanCount;
      if (tracker.expiries.length === 0) pendingJoins.delete(code);
    };

    const getOrCreate = (matchCode: string, countdownOverride?: number): RoomCtx => {
      let ctx = rooms.get(matchCode);
      if (!ctx) {
        const countdownMs =
          countdownOverride ?? pendingQuickMatch.get(matchCode)?.countdownMs ?? defaultCountdownMs;
        ctx = {
          session: new MatchSession({
            dealHand: (seed) => ({ seed }),
            ...(countdownMs !== undefined ? { quickMatchCountdownMs: countdownMs } : {}),
          }),
          connections: new Map(),
          alarmTimer: null,
        };
        rooms.set(matchCode, ctx);
      }
      return ctx;
    };

    const dispatch = (matchCode: string, ctx: RoomCtx, outs: Outbound[]): void => {
      // The sockets `close()` cuts report it later; a new alarm would outlive the server.
      if (closing) return;
      for (const out of outs) {
        if (out.kind === 'sendTo') {
          ctx.connections.get(out.connectionId)?.send(JSON.stringify(out.msg));
        } else if (out.kind === 'broadcast') {
          const payload = JSON.stringify(out.msg);
          for (const ws of ctx.connections.values()) ws.send(payload);
        } else if (out.kind === 'closeConnection') {
          ctx.connections.get(out.connectionId)?.close();
        } else if (out.kind === 'scheduleAlarm') {
          if (ctx.alarmTimer) clearTimeout(ctx.alarmTimer);
          const delay = Math.max(0, out.deadlineMs - Date.now());
          ctx.alarmTimer = setTimeout(() => {
            ctx.alarmTimer = null;
            dispatch(matchCode, ctx, ctx.session.fireAlarm(Date.now()));
          }, delay);
        } else if (out.kind === 'clearAlarm') {
          if (ctx.alarmTimer) {
            clearTimeout(ctx.alarmTimer);
            ctx.alarmTimer = null;
          }
        }
      }
      syncPendingForRoom(matchCode, ctx.session.publicSummary(matchCode), Date.now());
    };

    // Plain HTTP server hosts both the WS upgrade path and the
    // `GET /lobbies` / `POST /quick-match` endpoints. The WSS attaches in `noServer` mode so
    // we control the upgrade handler ourselves.
    const httpServer = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (req.method === 'OPTIONS') {
        res.writeHead(204, CORS_HEADERS);
        res.end();
        return;
      }
      if (req.method === 'GET' && url.pathname === '/lobbies') {
        const lobbies = [];
        for (const [code, ctx] of rooms) {
          const summary = ctx.session.publicSummary(code);
          if (summary !== null) lobbies.push(summary);
        }
        lobbies.sort((a, b) => a.code.localeCompare(b.code));
        const body: ListLobbiesResponse = { lobbies };
        res.writeHead(200, {
          'Content-Type': 'application/json',
          ...CORS_HEADERS,
        });
        res.end(JSON.stringify(body));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/quick-match') {
        const chunks: Buffer[] = [];
        let totalBytes = 0;
        let tooLarge = false;
        req.on('data', (chunk: Buffer) => {
          totalBytes += chunk.byteLength;
          if (totalBytes > 1024) {
            tooLarge = true;
            return;
          }
          chunks.push(chunk);
        });
        req.on('end', () => {
          if (tooLarge) {
            res.writeHead(413, { 'Content-Type': 'application/json', ...CORS_HEADERS });
            res.end(JSON.stringify({ error: 'payload too large' }));
            return;
          }
          const text = Buffer.concat(chunks).toString('utf8');
          let raw: unknown = {};
          if (text.trim().length > 0) {
            try {
              raw = JSON.parse(text);
            } catch {
              res.writeHead(400, { 'Content-Type': 'application/json', ...CORS_HEADERS });
              res.end(JSON.stringify({ error: 'invalid JSON' }));
              return;
            }
          }
          const parsed = quickMatchRequestSchema.safeParse(raw);
          if (!parsed.success) {
            res.writeHead(400, { 'Content-Type': 'application/json', ...CORS_HEADERS });
            res.end(JSON.stringify({ error: 'invalid quick-match options' }));
            return;
          }

          const faanMin = parsed.data.faanMin;
          const now = Date.now();
          prunePending(now);

          const countdownOverride =
            parseCountdownValue(req.headers['x-quick-match-countdown-ms']) ??
            parseCountdownValue(url.searchParams.get('quickMatchCountdownMs'));

          const candidates: LobbySummary[] = [];
          for (const [code, ctx] of rooms) {
            const s = ctx.session.publicSummary(code);
            if (!s) continue;
            if (s.isInProgress) continue;
            if (s.quickMatch === false) continue;
            if (s.humanCount <= 0) continue;
            if (startsTooSoonToJoin(s, now)) continue;
            const activeJoins = activePendingJoinCount(code, now);
            if (s.humanCount + s.botCount + activeJoins >= s.totalSeats) continue;
            if (faanMin !== undefined && effectiveFaanMinFor(s, now) !== faanMin) continue;
            candidates.push(s);
          }
          candidates.sort((a, b) => {
            const aTotal = a.humanCount + activePendingJoinCount(a.code, now);
            const bTotal = b.humanCount + activePendingJoinCount(b.code, now);
            return bTotal - aTotal || b.humanCount - a.humanCount || a.code.localeCompare(b.code);
          });

          const best = candidates[0];
          if (best) {
            addPendingJoin(best.code, best.humanCount, now);
            const body: QuickMatchResponse = { matchCode: best.code, created: false };
            res.writeHead(200, { 'Content-Type': 'application/json', ...CORS_HEADERS });
            res.end(JSON.stringify(body));
            return;
          }

          const pendingCandidates = [...pendingQuickMatch.entries()].filter(([, r]) => {
            if (now >= r.reservedUntil) return false;
            if (r.pendingSeats >= 4) return false;
            if (faanMin !== undefined && (r.faanMin ?? 0) !== faanMin) return false;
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
            const body: QuickMatchResponse = { matchCode: pendingCode, created: false };
            res.writeHead(200, { 'Content-Type': 'application/json', ...CORS_HEADERS });
            res.end(JSON.stringify(body));
            return;
          }

          let freshCode: string | null = null;
          for (let i = 0; i < 32; i++) {
            const candidate = generateMatchCode();
            if (!rooms.has(candidate) && !pendingQuickMatch.has(candidate)) {
              freshCode = candidate;
              break;
            }
          }
          if (freshCode === null) {
            res.writeHead(503, { 'Content-Type': 'application/json', ...CORS_HEADERS });
            res.end(JSON.stringify({ error: 'unable to allocate match code' }));
            return;
          }
          pendingQuickMatch.set(freshCode, {
            faanMin,
            reservedUntil: now + RESERVATION_TTL_MS,
            pendingSeats: 1,
            countdownMs: countdownOverride,
          });
          const body: QuickMatchResponse = { matchCode: freshCode, created: true };
          res.writeHead(200, { 'Content-Type': 'application/json', ...CORS_HEADERS });
          res.end(JSON.stringify(body));
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    const wss = new WebSocketServer({ noServer: true });
    const acceptUpgrade = (req: IncomingMessage, matchCode: string, countdownOverride?: number) => {
      wss.handleUpgrade(req, req.socket, Buffer.alloc(0), (ws) => {
        const connectionId = `c${nextConnId++}`;
        const ctx = getOrCreate(matchCode, countdownOverride);
        ctx.connections.set(connectionId, ws);

        ws.on('message', (data) => {
          let msg: unknown;
          try {
            msg = JSON.parse(data.toString());
          } catch {
            return;
          }
          dispatch(matchCode, ctx, ctx.session.applyClientMessage(connectionId, msg));
        });

        ws.on('close', () => {
          ctx.connections.delete(connectionId);
          dispatch(matchCode, ctx, ctx.session.detachConnection(connectionId, Date.now()));
        });
      });
    };

    httpServer.on('upgrade', (req, socket, _head) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const m = /\/parties\/match-room\/([^/?]+)/.exec(url.pathname);
      if (!m) {
        socket.destroy();
        return;
      }
      const countdownOverride =
        parseCountdownValue(req.headers['x-quick-match-countdown-ms']) ??
        parseCountdownValue(url.searchParams.get('quickMatchCountdownMs'));
      acceptUpgrade(req, m[1] ?? '', countdownOverride);
    });

    httpServer.on('error', reject);
    httpServer.listen(port, '127.0.0.1', () => {
      const addr = httpServer.address();
      if (typeof addr === 'object' && addr !== null) {
        resolve({
          port: addr.port,
          close: () =>
            new Promise<void>((done) => {
              closing = true;
              for (const ctx of rooms.values()) {
                if (ctx.alarmTimer) clearTimeout(ctx.alarmTimer);
                for (const ws of ctx.connections.values()) ws.terminate();
              }
              wss.close();
              httpServer.close(() => done());
            }),
        });
      } else {
        reject(new Error('http.Server.address() returned non-object'));
      }
    });
  });
}
