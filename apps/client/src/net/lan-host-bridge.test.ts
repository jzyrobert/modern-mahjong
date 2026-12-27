import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => [] as string[]);
const listeners = vi.hoisted(() => new Map<string, (e: unknown) => void>());
const state = vi.hoisted(() => ({ hangSend: false }));

vi.mock('../native/lan-server', () => {
  const later = (label: string) => async () => {
    await new Promise((r) => setTimeout(r, 1));
    calls.push(label);
  };
  return {
    addListener: (event: string, cb: (e: unknown) => void) => {
      listeners.set(event, cb);
      return { remove: () => listeners.delete(event) };
    },
    send: async (opts: { id: string; data: string }) => {
      if (state.hangSend) {
        return new Promise<void>(() => undefined);
      }
      await new Promise((r) => setTimeout(r, 1));
      calls.push(`${opts.id} ${JSON.parse(opts.data).code ?? 'hello'}`);
    },
    close: later('close'),
    stop: later('stop'),
    unadvertise: later('unadvertise'),
  };
});
vi.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: async () => void calls.push('awake'),
  deactivateKeepAwake: async () => void calls.push('sleep'),
}));

import { getActiveLanHostBridge, startLanHostBridge, stopLanHosting } from './lan-host-bridge';

beforeEach(() => {
  calls.length = 0;
  state.hangSend = false;
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('keeps the screen on while hosting, and tells guests before the server stops', async () => {
  startLanHostBridge();
  listeners.get('connection')?.({ id: 'guest', query: '' });
  await vi.waitFor(() => expect(calls).toEqual(['awake', 'guest hello']));

  const stopped = stopLanHosting();
  expect(getActiveLanHostBridge()).toBeNull();
  await stopped;
  expect(calls.slice(2)).toEqual(['guest HOST_LEFT', 'sleep', 'unadvertise', 'stop']);
});

it('finishes one stop before the next, so a new match can wait for the port', async () => {
  startLanHostBridge();
  void stopLanHosting();
  await stopLanHosting();
  expect(calls).toEqual(['awake', 'sleep', 'unadvertise', 'stop', 'unadvertise', 'stop']);
});

it('does not hang when a guest send stalls during stopLanHosting', async () => {
  vi.useFakeTimers();
  startLanHostBridge();
  state.hangSend = true;
  listeners.get('connection')?.({ id: 'stalled', query: '' });
  await vi.advanceTimersByTimeAsync(0);

  let settled = false;
  const stopped = stopLanHosting().then(() => {
    settled = true;
  });

  await vi.advanceTimersByTimeAsync(2_500);
  await stopped;
  expect(settled).toBe(true);
  expect(calls).toEqual(['awake', 'sleep', 'unadvertise', 'stop']);
});

it('recovers and still tears down when bridge.shutdown rejects unexpectedly', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const bridge = startLanHostBridge();
  vi.spyOn(bridge, 'shutdown').mockRejectedValueOnce(new Error('boom'));

  await stopLanHosting();
  expect(warn).toHaveBeenCalledWith('stopLanHosting: shutdown failed', expect.any(Error));
  expect(calls).toEqual(['awake', 'sleep', 'unadvertise', 'stop']);

  // The stopping chain remains healthy for subsequent stop calls.
  calls.length = 0;
  startLanHostBridge();
  await stopLanHosting();
  expect(calls).toEqual(['awake', 'sleep', 'unadvertise', 'stop']);
});
