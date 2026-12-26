import { MAX_WS_MESSAGE_BYTES, type ServerMessage } from '@mahjong/protocol';
import { MatchSession, type MatchSessionOptions, type Outbound } from './MatchSession';

/**
 * In-process host bridge. The role that `MatchRoom` plays on the
 * Cloudflare Worker side, minus the Durable Object hibernation +
 * storage glue. Consumes `connection` / `message` / `close` events
 * surfaced by the LAN WebSocket host and dispatches `MatchSession`
 * outbounds through `send` / `close` / timers.
 */

interface Subscription {
  remove(): void;
}

export interface LanHostBridgeNative {
  addListener(event: 'connection', cb: (e: { id: string; query: string }) => void): Subscription;
  addListener(event: 'message', cb: (e: { id: string; data: string }) => void): Subscription;
  addListener(event: 'close', cb: (e: { id: string }) => void): Subscription;
  send(opts: { id: string; data: string }): Promise<void>;
  close(opts: { id: string }): Promise<void>;
}

export interface LanHostBridgeOptions {
  native: LanHostBridgeNative;
  /** Time source for alarms and session timestamps — defaults to `Date.now`. */
  now?: () => number;
  /**
   * Scheduler for `scheduleAlarm` outbounds. Defaults to `setTimeout`
   * / `clearTimeout`. Tests inject a fake to advance time synchronously.
   */
  setTimer?: (cb: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  /** Optional `MatchSession` configuration overrides (e.g. `botPaceMs`). */
  sessionOptions?: Omit<MatchSessionOptions, 'now'>;
  /** Upper bound (ms) for draining in-flight tasks and HOST_LEFT sends during `shutdown()`. */
  shutdownTimeoutMs?: number;
  /** Upper bound (ms) for an individual native `send()` before unblocking the bridge queue. */
  sendTimeoutMs?: number;
}

const DEFAULT_SHUTDOWN_TIMEOUT_MS = 1_000;
const DEFAULT_SEND_TIMEOUT_MS = 2_000;

const textEncoder = new TextEncoder();

export class LanHostBridge {
  private session: MatchSession;
  private connectionSubscription: Subscription | null = null;
  private messageSubscription: Subscription | null = null;
  private closeSubscription: Subscription | null = null;
  private openConnections = new Set<string>();
  private alarmHandle: unknown = null;
  private alarmDeadline: number | null = null;
  private alarmGen = 0;
  private disposed = false;
  private shutdownPromise: Promise<void> | null = null;
  /** Serializes all async lifecycle/message/alarm dispatches so broadcasts never interleave. */
  private queue: Promise<void> = Promise.resolve();
  private readonly native: LanHostBridgeNative;
  private readonly now: () => number;
  private readonly setTimer: (cb: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;
  private readonly shutdownTimeoutMs: number;
  private readonly sendTimeoutMs: number;

  constructor(opts: LanHostBridgeOptions) {
    this.native = opts.native;
    this.now = opts.now ?? Date.now;
    this.session = new MatchSession({ ...opts.sessionOptions, now: this.now });
    this.setTimer =
      opts.setTimer ?? ((cb, ms) => setTimeout(cb, ms) as unknown as ReturnType<typeof setTimeout>);
    this.clearTimer =
      opts.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
    this.shutdownTimeoutMs = opts.shutdownTimeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS;
    this.sendTimeoutMs = opts.sendTimeoutMs ?? DEFAULT_SEND_TIMEOUT_MS;

    this.connectionSubscription = this.native.addListener('connection', (e) => {
      this.enqueue(() => this.onConnection(e.id));
    });
    this.messageSubscription = this.native.addListener('message', (e) => {
      this.enqueue(() => this.onMessage(e.id, e.data));
    });
    this.closeSubscription = this.native.addListener('close', (e) => {
      this.enqueue(() => this.onClose(e.id));
    });
  }

  /** Tear down all subscriptions + cancel any pending alarm. Idempotent. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.connectionSubscription?.remove();
    this.messageSubscription?.remove();
    this.closeSubscription?.remove();
    this.connectionSubscription = null;
    this.messageSubscription = null;
    this.closeSubscription = null;
    this.clearAlarm();
    this.openConnections.clear();
  }

  /**
   * End the match for everyone: fence queued tasks (bounded by
   * `shutdownTimeoutMs`), tell every guest the host has left (in parallel,
   * bounded by `shutdownTimeoutMs`), then resolve so the caller can stop the
   * server without hanging or racing earlier frames.
   */
  async shutdown(): Promise<void> {
    if (this.shutdownPromise) return this.shutdownPromise;
    if (this.disposed) return;
    const guests = [...this.openConnections];
    const pending = this.queue;
    this.queue = Promise.resolve();
    this.dispose();
    this.shutdownPromise = (async () => {
      await this.withTimeout(pending, this.shutdownTimeoutMs);
      await Promise.allSettled(
        guests.map((id) =>
          this.send(id, { t: 'error', code: 'HOST_LEFT' }, this.shutdownTimeoutMs),
        ),
      );
    })();
    return this.shutdownPromise;
  }

  private enqueue(task: () => Promise<void>): void {
    if (this.disposed) return;
    this.queue = this.queue
      .then(() => {
        if (this.disposed) return;
        return task();
      })
      .catch((e) => {
        console.error('LanHostBridge task error', e);
      });
  }

  private async onConnection(connectionId: string): Promise<void> {
    if (this.disposed) return;
    this.openConnections.add(connectionId);
    await this.send(connectionId, { t: 'pong' });
  }

  private async onMessage(connectionId: string, raw: string): Promise<void> {
    if (this.disposed) return;
    if (textEncoder.encode(raw).byteLength > MAX_WS_MESSAGE_BYTES) {
      await this.send(connectionId, {
        t: 'error',
        code: 'TOO_LARGE',
        detail: 'message exceeds size limit',
      });
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      await this.send(connectionId, {
        t: 'error',
        code: 'PARSE',
        detail: 'invalid JSON',
      });
      return;
    }
    await this.dispatch(this.session.applyClientMessage(connectionId, parsed));
  }

  private async onClose(connectionId: string): Promise<void> {
    if (this.disposed) return;
    this.openConnections.delete(connectionId);
    await this.dispatch(this.session.detachConnection(connectionId, this.now()));
  }

  private async fireAlarm(gen: number): Promise<void> {
    if (this.disposed || gen !== this.alarmGen) return;
    this.alarmHandle = null;
    this.alarmDeadline = null;
    await this.dispatch(this.session.fireAlarm(this.now()));
  }

  private async dispatch(outs: Outbound[]): Promise<void> {
    for (const out of outs) {
      if (this.disposed) return;
      switch (out.kind) {
        case 'sendTo':
          await this.send(out.connectionId, out.msg);
          break;
        case 'broadcast':
          await Promise.allSettled([...this.openConnections].map((id) => this.send(id, out.msg)));
          break;
        case 'closeConnection':
          this.openConnections.delete(out.connectionId);
          await this.native.close({ id: out.connectionId }).catch(() => undefined);
          break;
        case 'scheduleAlarm':
          this.scheduleAlarm(out.deadlineMs);
          break;
        case 'clearAlarm':
          this.clearAlarm();
          break;
      }
    }
  }

  private async send(
    connectionId: string,
    msg: ServerMessage,
    timeoutMs = this.sendTimeoutMs,
  ): Promise<void> {
    let sendPromise: Promise<void>;
    try {
      sendPromise = this.native
        .send({ id: connectionId, data: JSON.stringify(msg) })
        .catch(() => undefined);
    } catch {
      return;
    }
    await this.withTimeout(sendPromise, timeoutMs);
  }

  private withTimeout(promise: Promise<unknown>, ms: number): Promise<void> {
    if (ms <= 0) return Promise.resolve();
    return new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(finish, ms);
      promise.then(finish, finish);
    });
  }

  /**
   * Mirror `ctx.storage.setAlarm`'s "latest set wins" contract: always replace
   * the active timer when `deadlineMs` changes (whether earlier OR later) so
   * later deadlines are never silently dropped when an earlier timer was armed.
   */
  private scheduleAlarm(deadlineMs: number): void {
    if (this.disposed) return;
    if (this.alarmDeadline === deadlineMs && this.alarmHandle !== null) return;
    if (this.alarmHandle !== null) this.clearTimer(this.alarmHandle);
    const gen = ++this.alarmGen;
    this.alarmDeadline = deadlineMs;
    const delay = Math.max(0, deadlineMs - this.now());
    this.alarmHandle = this.setTimer(() => {
      this.enqueue(() => this.fireAlarm(gen));
    }, delay);
  }

  private clearAlarm(): void {
    this.alarmGen++;
    if (this.alarmHandle !== null) {
      this.clearTimer(this.alarmHandle);
      this.alarmHandle = null;
    }
    this.alarmDeadline = null;
  }
}
