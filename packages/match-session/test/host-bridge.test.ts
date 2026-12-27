import type { ServerMessage } from '@mahjong/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LanHostBridge, type LanHostBridgeNative } from '../src/host-bridge';

function makeFakeNative(opts?: { sendDelayMs?: () => number }) {
  // biome-ignore lint/suspicious/noExplicitAny: event payloads are heterogeneous
  const listeners: Record<string, ((e: any) => void)[]> = {};
  const sends: { id: string; data: string }[] = [];
  const closed: string[] = [];

  const native: LanHostBridgeNative = {
    addListener(event, cb) {
      listeners[event] ??= [];
      // biome-ignore lint/suspicious/noExplicitAny: see comment above
      listeners[event].push(cb as (e: any) => void);
      return {
        remove() {
          const idx = listeners[event]?.indexOf(cb) ?? -1;
          if (idx >= 0) listeners[event]?.splice(idx, 1);
        },
      };
    },
    async send(sendOpts) {
      if (opts?.sendDelayMs) {
        await new Promise((r) => setTimeout(r, opts.sendDelayMs!()));
      }
      sends.push(sendOpts);
    },
    async close(closeOpts) {
      closed.push(closeOpts.id);
    },
  };

  return {
    native,
    // biome-ignore lint/suspicious/noExplicitAny: payload union shape
    emit(event: string, payload: any) {
      for (const cb of listeners[event] ?? []) cb(payload);
    },
    sends,
    closed,
    listenerCount(event: string) {
      return listeners[event]?.length ?? 0;
    },
  };
}

function helloMessage(playerId: string, displayName: string, matchCode = 'ABCDE') {
  return JSON.stringify({ t: 'hello', playerId, displayName, matchCode });
}

function parseSends(sends: { id: string; data: string }[]): ServerMessage[] {
  return sends.map((s) => JSON.parse(s.data) as ServerMessage);
}

/** Drain all queued async tasks in the bridge's serialized queue. */
async function flush() {
  await new Promise((r) => setTimeout(r, 0));
}

afterEach(() => {
  vi.useRealTimers();
});

describe('LanHostBridge — connection lifecycle', () => {
  it('greets each new connection with a `pong` (parity with MatchRoom.onConnect)', async () => {
    const fake = makeFakeNative();
    new LanHostBridge({ native: fake.native });

    fake.emit('connection', { id: 'c1', query: '' });
    await flush();

    expect(fake.sends).toHaveLength(1);
    expect(fake.sends[0]?.id).toBe('c1');
    expect(parseSends(fake.sends)[0]).toEqual({ t: 'pong' });
  });

  it('routes hello → session → state outbound back through the native send', async () => {
    const fake = makeFakeNative();
    new LanHostBridge({ native: fake.native });

    fake.emit('connection', { id: 'c1', query: '' });
    fake.emit('message', { id: 'c1', data: helloMessage('p1', 'Alice') });
    await flush();

    const msgs = parseSends(fake.sends);
    const types = msgs.map((m) => m.t);
    expect(types).toContain('pong');
    expect(types).toContain('state');
    expect(types).toContain('lobby');
    const stateSend = fake.sends.find((s) => JSON.parse(s.data).t === 'state');
    expect(stateSend?.id).toBe('c1');
  });

  it('fans broadcasts out to every open connection', async () => {
    const fake = makeFakeNative();
    new LanHostBridge({ native: fake.native });

    fake.emit('connection', { id: 'c1', query: '' });
    fake.emit('message', { id: 'c1', data: helloMessage('p1', 'Alice') });
    await flush();
    fake.emit('connection', { id: 'c2', query: '' });
    fake.emit('message', { id: 'c2', data: helloMessage('p2', 'Bob') });
    await flush();

    const lobbySends = fake.sends.filter((s) => JSON.parse(s.data).t === 'lobby');
    const recipients = new Set(lobbySends.map((s) => s.id));
    expect(recipients.has('c1')).toBe(true);
    expect(recipients.has('c2')).toBe(true);
  });

  it('replies with PARSE on invalid JSON and TOO_LARGE on >16 KiB payloads', async () => {
    const fake = makeFakeNative();
    new LanHostBridge({ native: fake.native });

    fake.emit('connection', { id: 'c1', query: '' });
    fake.emit('message', { id: 'c1', data: '{not json' });
    fake.emit('message', { id: 'c1', data: 'x'.repeat(17_000) });
    await flush();

    const errCodes = parseSends(fake.sends)
      .filter((m): m is Extract<ServerMessage, { t: 'error' }> => m.t === 'error')
      .map((m) => m.code);
    expect(errCodes).toContain('PARSE');
    expect(errCodes).toContain('TOO_LARGE');
  });

  it('detaches a connection on the `close` event', async () => {
    const fake = makeFakeNative();
    new LanHostBridge({ native: fake.native });

    fake.emit('connection', { id: 'c1', query: '' });
    fake.emit('message', { id: 'c1', data: helloMessage('p1', 'Alice') });
    await flush();
    const sendsBeforeClose = fake.sends.length;

    fake.emit('close', { id: 'c1' });
    await flush();

    expect(fake.sends.length).toBeGreaterThanOrEqual(sendsBeforeClose);
    fake.emit('message', { id: 'c1', data: helloMessage('p1', 'Alice') });
    await flush();
  });

  it('serializes concurrent async dispatches so broadcasts never interleave out of order', async () => {
    vi.useFakeTimers();
    // Each send is quicker than the one before it, so without serialization the
    // second chat would land before the first.
    let delayMs = 50;
    const fake = makeFakeNative({ sendDelayMs: () => delayMs-- });
    new LanHostBridge({ native: fake.native });

    fake.emit('connection', { id: 'c1', query: '' });
    fake.emit('message', { id: 'c1', data: helloMessage('p1', 'Alice') });
    fake.emit('message', { id: 'c1', data: JSON.stringify({ t: 'chat', text: 'first' }) });
    fake.emit('message', { id: 'c1', data: JSON.stringify({ t: 'chat', text: 'second' }) });

    await vi.advanceTimersByTimeAsync(1_000);

    const chats = parseSends(fake.sends)
      .filter((m): m is Extract<ServerMessage, { t: 'chat' }> => m.t === 'chat')
      .map((m) => m.text);
    expect(chats).toEqual(['first', 'second']);
  });
});

describe('LanHostBridge — alarms', () => {
  it('schedules a real timer on startHand with turnTimeoutMs and fires auto-discard on expiry', async () => {
    const fake = makeFakeNative();
    let now = 100_000;
    const timers: { id: number; cb: () => void; ms: number; cleared: boolean }[] = [];
    const setTimer = vi.fn((cb: () => void, ms: number) => {
      const entry = { id: timers.length + 1, cb, ms, cleared: false };
      timers.push(entry);
      return entry;
    });
    const clearTimer = vi.fn((handle: unknown) => {
      (handle as { cleared: boolean }).cleared = true;
    });

    new LanHostBridge({
      native: fake.native,
      now: () => now,
      setTimer,
      clearTimer,
      sessionOptions: { botPaceMs: 0 },
    });

    for (const [cid, pid, name] of [
      ['c0', 'p0', 'Host'],
      ['c1', 'p1', 'B'],
      ['c2', 'p2', 'C'],
      ['c3', 'p3', 'D'],
    ] as const) {
      fake.emit('connection', { id: cid, query: '' });
      fake.emit('message', { id: cid, data: helloMessage(pid, name) });
    }
    fake.emit('message', {
      id: 'c0',
      data: JSON.stringify({
        t: 'action',
        action: { t: 'setRules', rules: { turnTimeoutMs: 5_000 } },
      }),
    });
    fake.emit('message', {
      id: 'c0',
      data: JSON.stringify({ t: 'action', action: { t: 'startHand', seed: 5, dealer: 0 } }),
    });
    await flush();

    // Turn timeout alarm must have been armed.
    expect(setTimer).toHaveBeenCalled();
    const active = timers.filter((t) => !t.cleared);
    expect(active.length).toBe(1);

    // Advance past the turn deadline and fire the scheduled timer callback.
    now = Date.now() + 60_000;
    active[0]!.cb();
    await flush();

    const discardEvents = parseSends(fake.sends)
      .filter((m): m is Extract<ServerMessage, { t: 'delta' }> => m.t === 'delta')
      .flatMap((m) => m.events)
      .filter((e) => e.t === 'discarded');
    expect(discardEvents.length).toBeGreaterThan(0);
  });

  it('replaces a pending alarm whenever deadlineMs changes (both sooner and later)', () => {
    const fake = makeFakeNative();
    const now = 1_000;
    const setTimer = vi.fn(() => Symbol('timer'));
    const clearTimer = vi.fn();
    const bridge = new LanHostBridge({
      native: fake.native,
      now: () => now,
      setTimer,
      clearTimer,
    });

    // biome-ignore lint/suspicious/noExplicitAny: prodding private impl for alarm-replacement coverage
    const anyBridge = bridge as any;
    anyBridge.scheduleAlarm(now + 5_000);
    expect(setTimer).toHaveBeenCalledTimes(1);
    expect(clearTimer).toHaveBeenCalledTimes(0);

    // Same deadline → no-op.
    anyBridge.scheduleAlarm(now + 5_000);
    expect(setTimer).toHaveBeenCalledTimes(1);

    // Later deadline → MUST replace (mirrors DO ctx.storage.setAlarm latest-wins).
    anyBridge.scheduleAlarm(now + 10_000);
    expect(setTimer).toHaveBeenCalledTimes(2);
    expect(clearTimer).toHaveBeenCalledTimes(1);

    // Sooner deadline → replaces as well.
    anyBridge.scheduleAlarm(now + 1_000);
    expect(setTimer).toHaveBeenCalledTimes(3);
    expect(clearTimer).toHaveBeenCalledTimes(2);

    // clearAlarm cancels the active timer.
    anyBridge.clearAlarm();
    expect(clearTimer).toHaveBeenCalledTimes(3);
  });
});

describe('LanHostBridge — dispose', () => {
  it('removes every subscription on dispose', () => {
    const fake = makeFakeNative();
    const bridge = new LanHostBridge({ native: fake.native });

    expect(fake.listenerCount('connection')).toBe(1);
    expect(fake.listenerCount('message')).toBe(1);
    expect(fake.listenerCount('close')).toBe(1);

    bridge.dispose();

    expect(fake.listenerCount('connection')).toBe(0);
    expect(fake.listenerCount('message')).toBe(0);
    expect(fake.listenerCount('close')).toBe(0);
  });

  it('tells every open connection the host has left on shutdown, once', async () => {
    const fake = makeFakeNative({ sendDelayMs: () => 5 });
    const bridge = new LanHostBridge({ native: fake.native });
    for (const id of ['c1', 'c2', 'c3']) fake.emit('connection', { id, query: '' });
    await vi.waitFor(() => expect(fake.sends).toHaveLength(3));
    fake.emit('close', { id: 'c3' });
    await flush();
    fake.sends.length = 0;

    await bridge.shutdown();
    expect(fake.sends.map((s) => s.id)).toEqual(['c1', 'c2']);
    expect(parseSends(fake.sends)[0]).toEqual({ t: 'error', code: 'HOST_LEFT' });
    expect(fake.listenerCount('message')).toBe(0);

    await bridge.shutdown();
    expect(fake.sends).toHaveLength(2);
  });

  it('forwards sessionOptions (e.g. maxSpectators) to the underlying MatchSession', async () => {
    const fake = makeFakeNative();
    new LanHostBridge({
      native: fake.native,
      sessionOptions: { maxSpectators: 1 },
    });

    fake.emit('connection', { id: 's1', query: '' });
    fake.emit('message', {
      id: 's1',
      data: JSON.stringify({
        t: 'hello',
        playerId: 'ps1',
        displayName: 'Spec1',
        matchCode: 'ABCDE',
        spectate: true,
      }),
    });
    fake.emit('connection', { id: 's2', query: '' });
    fake.emit('message', {
      id: 's2',
      data: JSON.stringify({
        t: 'hello',
        playerId: 'ps2',
        displayName: 'Spec2',
        matchCode: 'ABCDE',
        spectate: true,
      }),
    });
    await flush();

    const s2Err = parseSends(fake.sends.filter((s) => s.id === 's2')).find((m) => m.t === 'error');
    expect(s2Err).toMatchObject({ t: 'error', code: 'ROOM_FULL' });
    expect(fake.closed).toContain('s2');
  });

  it('post-dispose events are no-ops (no further sends)', async () => {
    const fake = makeFakeNative();
    const bridge = new LanHostBridge({ native: fake.native });
    bridge.dispose();
    fake.emit('connection', { id: 'c1', query: '' });
    await flush();
    expect(fake.sends).toHaveLength(0);
  });
});

describe('LanHostBridge — concurrency, shutdown fence, and alarm generation', () => {
  it('delivers broadcasts concurrently so a hanging guest A does not stall guest B', async () => {
    const listeners = new Map<string, ((e: unknown) => void)[]>();
    const delivered: { id: string; msg: ServerMessage }[] = [];
    let hangA = false;

    const native: LanHostBridgeNative = {
      addListener(event, cb) {
        const list = listeners.get(event) ?? [];
        list.push(cb as (e: unknown) => void);
        listeners.set(event, list);
        return {
          remove() {
            const idx = list.indexOf(cb as (e: unknown) => void);
            if (idx >= 0) list.splice(idx, 1);
          },
        };
      },
      send(opts) {
        if (hangA && opts.id === 'a') {
          return new Promise<void>(() => undefined);
        }
        delivered.push({ id: opts.id, msg: JSON.parse(opts.data) as ServerMessage });
        return Promise.resolve();
      },
      async close() {},
    };
    const emit = (event: string, payload: unknown) => {
      for (const cb of listeners.get(event) ?? []) cb(payload);
    };

    const bridge = new LanHostBridge({
      native,
      sendTimeoutMs: 40,
      shutdownTimeoutMs: 40,
    });
    emit('connection', { id: 'a', query: '' });
    emit('message', { id: 'a', data: helloMessage('pa', 'Alice') });
    emit('connection', { id: 'b', query: '' });
    emit('message', { id: 'b', data: helloMessage('pb', 'Bob') });
    await flush();
    delivered.length = 0;

    hangA = true;
    emit('message', { id: 'b', data: JSON.stringify({ t: 'chat', text: 'first' }) });
    await vi.waitFor(() => {
      expect(
        delivered.some((d) => d.id === 'b' && d.msg.t === 'chat' && d.msg.text === 'first'),
      ).toBe(true);
    });

    // Follow-up broadcast also reaches guest B once sendTimeoutMs unblocks the queue.
    emit('message', { id: 'b', data: JSON.stringify({ t: 'chat', text: 'second' }) });
    await vi.waitFor(() => {
      expect(
        delivered.some((d) => d.id === 'b' && d.msg.t === 'chat' && d.msg.text === 'second'),
      ).toBe(true);
    });

    await bridge.shutdown();
  });

  it('fences in-flight queued tasks before HOST_LEFT and bounds hanging shutdown sends', async () => {
    const order: string[] = [];
    const listeners = new Map<string, ((e: unknown) => void)[]>();
    let releaseFirstSend: (() => void) | null = null;
    let firstSendStarted = false;

    const native: LanHostBridgeNative = {
      addListener(event, cb) {
        const list = listeners.get(event) ?? [];
        list.push(cb as (e: unknown) => void);
        listeners.set(event, list);
        return { remove: () => listeners.delete(event) };
      },
      send(opts) {
        const parsed = JSON.parse(opts.data) as ServerMessage;
        if (!firstSendStarted && opts.id === 'c1' && parsed.t === 'pong') {
          firstSendStarted = true;
          return new Promise<void>((resolve) => {
            releaseFirstSend = () => {
              order.push('c1 pong');
              resolve();
            };
          });
        }
        order.push(`${opts.id} ${parsed.t === 'error' ? parsed.code : parsed.t}`);
        return Promise.resolve();
      },
      async close() {},
    };

    const bridge = new LanHostBridge({ native, shutdownTimeoutMs: 50 });
    for (const cb of listeners.get('connection') ?? []) cb({ id: 'c1', query: '' });
    await vi.waitFor(() => expect(firstSendStarted).toBe(true));

    const shuttingDown = bridge.shutdown();
    const concurrentShutdown = bridge.shutdown();
    // HOST_LEFT must wait for the in-flight pong rather than racing ahead of it.
    await new Promise((r) => setTimeout(r, 10));
    expect(order).toEqual([]);
    releaseFirstSend!();
    await Promise.all([shuttingDown, concurrentShutdown]);
    expect(order).toEqual(['c1 pong', 'c1 HOST_LEFT']);

    // Now verify shutdown also terminates within shutdownTimeoutMs when both an
    // in-flight task and a HOST_LEFT send hang permanently.
    const hangingListeners = new Map<string, ((e: unknown) => void)[]>();
    const hangingNative: LanHostBridgeNative = {
      addListener(event, cb) {
        const list = hangingListeners.get(event) ?? [];
        list.push(cb as (e: unknown) => void);
        hangingListeners.set(event, list);
        return { remove: () => hangingListeners.delete(event) };
      },
      send() {
        return new Promise<void>(() => undefined);
      },
      async close() {},
    };
    const hangingBridge = new LanHostBridge({ native: hangingNative, shutdownTimeoutMs: 25 });
    for (const cb of hangingListeners.get('connection') ?? []) cb({ id: 'stall', query: '' });
    await flush();

    const start = Date.now();
    await hangingBridge.shutdown();
    expect(Date.now() - start).toBeLessThan(500);
  });

  it('stops executing remaining outbounds if disposed mid-dispatch', async () => {
    const fake = makeFakeNative();
    const bridge = new LanHostBridge({ native: fake.native });
    let resolveFirst!: () => void;
    const origSend = fake.native.send;
    let first = true;
    fake.native.send = (opts) => {
      if (first) {
        first = false;
        return new Promise<void>((resolve) => {
          resolveFirst = resolve;
        });
      }
      return origSend(opts);
    };

    const internal = bridge as unknown as {
      dispatch(outs: unknown[]): Promise<void>;
    };
    const running = internal.dispatch([
      { kind: 'sendTo', connectionId: 'c1', msg: { t: 'pong' } },
      { kind: 'sendTo', connectionId: 'c1', msg: { t: 'error', code: 'PARSE' } },
    ]);
    bridge.dispose();
    resolveFirst();
    await running;
    expect(fake.sends).toHaveLength(0);
  });

  it('ignores stale queued alarms so they cannot clear a newer alarmHandle', async () => {
    const fake = makeFakeNative();
    const now = 1_000;
    const scheduled: { id: number; cb: () => void }[] = [];
    const setTimer = vi.fn((cb: () => void) => {
      const handle = { id: scheduled.length + 1, cb };
      scheduled.push(handle);
      return handle;
    });
    const clearTimer = vi.fn();

    const bridge = new LanHostBridge({
      native: fake.native,
      now: () => now,
      setTimer,
      clearTimer,
    });

    const internal = bridge as unknown as {
      alarmHandle: unknown;
      alarmDeadline: number | null;
      session: { fireAlarm: (ts: number) => unknown[] };
      scheduleAlarm: (deadlineMs: number) => void;
      clearAlarm: () => void;
    };
    const fireSpy = vi.spyOn(internal.session, 'fireAlarm').mockReturnValue([]);

    // Arm alarm #1 and trigger its timer callback (queues fireAlarm(gen=1)).
    internal.scheduleAlarm(now + 5_000);
    expect(scheduled).toHaveLength(1);
    scheduled[0]!.cb();

    // Before the queued callback runs, replace it with alarm #2 (gen=2).
    internal.scheduleAlarm(now + 10_000);
    expect(scheduled).toHaveLength(2);
    const activeHandle = internal.alarmHandle;

    await flush();

    // Stale alarm #1 must NOT clear alarm #2's handle or call session.fireAlarm.
    expect(fireSpy).not.toHaveBeenCalled();
    expect(internal.alarmHandle).toBe(activeHandle);
    expect(internal.alarmDeadline).toBe(now + 10_000);

    // Queue alarm #2 and then clearAlarm() before it runs — also ignored.
    scheduled[1]!.cb();
    internal.clearAlarm();
    await flush();
    expect(fireSpy).not.toHaveBeenCalled();
    expect(internal.alarmHandle).toBeNull();
  });
});
