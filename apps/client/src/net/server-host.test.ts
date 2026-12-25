import { afterEach, expect, it, vi } from 'vitest';
import { resolveServerHost } from './server-host';

vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { serverUrl: 'https://server.example.com' } } },
}));

const openedWith = (serverUrl: string) => {
  vi.stubGlobal('location', { search: `?serverUrl=${encodeURIComponent(serverUrl)}` });
  return resolveServerHost();
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('lets a link choose a server on this machine or its network, and no other', () => {
  vi.stubEnv('EXPO_PUBLIC_SERVER_URL', '');
  for (const local of [
    'ws://127.0.0.1:4801',
    'http://localhost:8787',
    'http://192.168.1.5:8787',
    'http://devbox.local:8787',
  ]) {
    expect(openedWith(local)).toBe(local);
  }
  for (const other of [
    'https://evil.test',
    'https://127.0.0.1@evil.test',
    'https://192.168.1.5.evil.test',
    'evil.test',
    '',
  ]) {
    expect(openedWith(other), other).toBe('https://server.example.com');
  }
});
