import { beforeEach, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => [] as string[]);
const listeners = vi.hoisted(() => new Map<string, (e: unknown) => void>());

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
