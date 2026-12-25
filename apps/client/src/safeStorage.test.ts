import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
vi.mock('expo-constants', () => ({ default: {} }));

const STORES = ['localStorage', 'sessionStorage'] as const;
const originals = STORES.map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)!] as const,
);

/** What a browser does when site data is blocked: merely naming the store throws. */
function blockSiteData(): void {
  for (const name of STORES) {
    Object.defineProperty(globalThis, name, {
      configurable: true,
      get() {
        throw new DOMException('Access is denied for this document.', 'SecurityError');
      },
    });
  }
}

beforeEach(() => {
  // Every test is a fresh page: the stores read their saved values as the modules load.
  vi.resetModules();
});

afterEach(() => {
  for (const [name, original] of originals) Object.defineProperty(globalThis, name, original);
  localStorage.clear();
});

describe('a browser that blocks site data', () => {
  it.each([
    ['settings', () => import('./state/game')],
    ['personal stats', () => import('./state/personal-stats')],
    ['puzzle streak', () => import('./state/puzzle-streak')],
    ['course progress', () => import('./ui/learn/progress')],
  ])('still loads the app: %s', async (_name, load) => {
    blockSiteData();
    await expect(load()).resolves.toBeDefined();
  });

  it('keeps one identity until the page closes', async () => {
    blockSiteData();
    const { getDisplayName, getPlayerId, setDisplayName } = await import('./identity');
    expect(getPlayerId()).toBe(getPlayerId());
    expect(getDisplayName()).not.toBe('');
    expect(getDisplayName()).toBe(getDisplayName());
    setDisplayName('Mei Ling');
    expect(getDisplayName()).toBe('Mei Ling');
  });

  it('keeps a seat token and the running solo match until the page closes', async () => {
    blockSiteData();
    const tokens = await import('./net/reconnect-token');
    const room = { kind: 'online', host: 'https://server.test', code: 'ABCDE' } as const;
    tokens.setReconnectToken(room, 'secret');
    expect(tokens.getReconnectToken(room)).toBe('secret');
    tokens.clearReconnectToken(room);
    expect(tokens.getReconnectToken(room)).toBeUndefined();

    const solo = await import('./state/solo-persist');
    const { emptyState } = await import('@mahjong/game-logic');
    const state = emptyState();
    const lobby = { players: [], host: null, rules: state.rules };
    solo.saveSoloSnapshot({ state, lobby, you: 0 });
    expect(solo.readSoloSnapshot()?.state).toEqual(state);
    solo.clearSoloSnapshot();
    expect(solo.readSoloSnapshot()).toBeNull();
  });

  it('says that a replay was not saved', async () => {
    blockSiteData();
    const { buildReplayFixture } = await import('./replay/fixture');
    const { approximateStorageBytes, listHeaders, saveRecord } = await import('./replay/storage');
    expect(saveRecord(buildReplayFixture({ hands: 1 }), 50)).toBe(false);
    expect(listHeaders()).toEqual([]);
    expect(approximateStorageBytes()).toBe(0);
  });

  it('counts no visit, since it could not tell the next one apart', async () => {
    blockSiteData();
    const fetchMock = vi.fn(async () => new Response());
    vi.stubGlobal('fetch', fetchMock);
    const { reportVisit } = await import('./net/stats');
    reportVisit();
    vi.unstubAllGlobals();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('the static render, where there is no store', () => {
  it('bakes no identity into the HTML', async () => {
    vi.stubGlobal('localStorage', undefined);
    const { getDisplayName, getPlayerId } = await import('./identity');
    const ids = [getPlayerId(), getPlayerId()];
    const name = getDisplayName();
    vi.unstubAllGlobals();
    expect(name).toBe('');
    expect(ids[0]).not.toBe(ids[1]);
  });
});
