import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { serverUrl: 'https://server.example.com' } } },
}));

const goTo = (search: string) => vi.stubGlobal('location', { search });

/** Opens the page anew at a link that names this server. */
const openedWith = async (serverUrl: string) => {
  vi.resetModules();
  goTo(`?serverUrl=${encodeURIComponent(serverUrl)}`);
  return (await import('./server-host')).resolveServerHost();
};

beforeEach(() => vi.stubEnv('EXPO_PUBLIC_SERVER_URL', ''));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('lets a link choose a server on this machine or its network, and no other', async () => {
  for (const local of [
    'ws://127.0.0.1:4801',
    'http://localhost:8787',
    'http://192.168.1.5:8787',
    'http://devbox.local:8787',
  ]) {
    expect(await openedWith(local)).toBe(local);
  }
  for (const other of [
    'https://evil.test',
    'https://127.0.0.1@evil.test',
    'https://192.168.1.5.evil.test',
    'evil.test',
    '',
  ]) {
    expect(await openedWith(other), other).toBe('https://server.example.com');
  }
});

it('stays with that server on pages whose address no longer names it', async () => {
  const server = 'http://192.168.1.5:8787';
  await openedWith(server);
  const { resolveServerHost } = await import('./server-host');
  const { matchUrlFor } = await import('./join-info');
  goTo('?code=ABCDE');
  expect(resolveServerHost()).toBe(server);
  expect(matchUrlFor({ kind: 'online', host: server, code: 'ABCDE' })).toBe(
    `/match?code=ABCDE&serverUrl=${encodeURIComponent(server)}`,
  );
});
