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
}

const textEncoder = new TextEncoder();

export class LanHostBridge {
  private session: MatchSession;
  private connectionSubscription: Subscription | null = null;
  private messageSubscription: Subscription | null = null;
  private closeSubscription: Subscription | null = null;
  private openConnections = new Set<string>();
  private alarmHandle: unknown = null;
  private alarmDeadline: number | null = null;
  private disposed = false;
  /** Serializes all async lifecycle/message/alarm dispatches so broadcasts never interleave. */
  private queue: Promise<void> = Promise.resolve();
  private readonly native: LanHostBridgeNative;
  private readonly now: () => number;
  private readonly setTimer: (cb: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  constructor(opts: LanHostBridgeOptions) {
    this.native = opts.native;
    this.now = opts.now ?? Date.now;
    this.session = new MatchSession({ ...opts.sessionOptions, now: this.now });
    this.setTimer =
      opts.setTimer ?? ((cb, ms) => setTimeout(cb, ms) as unknown as ReturnType<typeof setTimeout>);
    this.clearTimer =
      opts.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));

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
   * End the match for everyone: tell every guest the host has left, then
   * dispose. Resolves once the messages are handed to the native side, so the
   * caller can stop the server without cutting them off.
   */
  async shutdown(): Promise<void> {
    if (this.disposed) return;
    const guests = [...this.openConnections];
    this.dispose();
    await Promise.all(guests.map((id) => this.send(id, { t: 'error', code: 'HOST_LEFT' })));
  }

  private enqueue(task: () => Promise<void>): void {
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

  private async fireAlarm(): Promise<void> {
    if (this.disposed) return;
    this.alarmHandle = null;
    this.alarmDeadline = null;
    await this.dispatch(this.session.fireAlarm(this.now()));
  }

  private async dispatch(outs: Outbound[]): Promise<void> {
    if (this.disposed) return;
    for (const out of outs) {
      switch (out.kind) {
        case 'sendTo':
          await this.send(out.connectionId, out.msg);
          break;
        case 'broadcast':
          for (const id of [...this.openConnections]) {
            await this.send(id, out.msg);
          }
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

  private async send(connectionId: string, msg: ServerMessage): Promise<void> {
    await this.native.send({ id: connectionId, data: JSON.stringify(msg) }).catch(() => undefined);
  }

  /**
   * Mirror `ctx.storage.setAlarm`'s "latest set wins" contract: always replace
   * the active timer when `deadlineMs` changes (whether earlier OR later) so
   * later deadlines are never silently dropped when an earlier timer was armed.
   */
  private scheduleAlarm(deadlineMs: number): void {
    if (this.alarmDeadline === deadlineMs && this.alarmHandle !== null) return;
    if (this.alarmHandle !== null) this.clearTimer(this.alarmHandle);
    this.alarmDeadline = deadlineMs;
    const delay = Math.max(0, deadlineMs - this.now());
    this.alarmHandle = this.setTimer(() => {
      this.enqueue(() => this.fireAlarm());
    }, delay);
  }

  private clearAlarm(): void {
    if (this.alarmHandle !== null) {
      this.clearTimer(this.alarmHandle);
      this.alarmHandle = null;
    }
    this.alarmDeadline = null;
  }
}
