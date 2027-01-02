// @vitest-environment jsdom
import { type Event, emptyState } from '@mahjong/game-logic';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JoinInfo } from './join-info';
import { reportVisit, statsLeaveMatch, statsOnEvents, statsOnTable } from './stats';

const server = vi.hoisted(() => ({ host: 'https://live.example' }));
vi.mock('react-native', () => ({ Platform: { OS: 'web' } }));
vi.mock('./server-host', () => ({ resolveServerHost: () => server.host }));

const SOLO: JoinInfo = { kind: 'solo' };
const TILE = { kind: 'suit', suit: 'man', rank: 1, copy: 0 } as const;
const drew = (seat: 0 | 1) => ({ t: 'drew', seat, tile: TILE }) as unknown as Event;
const discarded = (seat: 0 | 1) => ({ t: 'discarded', seat, tile: TILE }) as unknown as Event;

const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response());
const sent = () =>
  fetchMock.mock.calls.map(([, init]) => {
    const { k, step } = JSON.parse(String(init.body));
    return step ? `${k}:${step}` : k;
  });
const openedAt = (hostname: string) => vi.stubGlobal('window', { location: { hostname } });
const play = (...events: Event[]) => statsOnEvents(SOLO, events, emptyState(), 0, []);

beforeEach(() => {
  localStorage.clear();
  fetchMock.mockClear();
  server.host = 'https://live.example';
  vi.stubGlobal('fetch', fetchMock);
  openedAt('game.example');
  statsLeaveMatch();
});
afterEach(() => vi.unstubAllGlobals());

describe('which pages report', () => {
  it.each(['localhost', '127.0.0.1', 'mj.localhost'])(
    'a page on %s leaves the live statistics alone',
    (hostname) => {
      openedAt(hostname);
      reportVisit();
      play({ t: 'handStarted' } as unknown as Event);
      expect(sent()).toEqual([]);
      // Nor does it use up the day's visit for when it may report.
      openedAt('game.example');
      reportVisit();
      expect(sent()).toEqual(['visit']);
    },
  );

  it.each(['http://localhost:8787', 'http://192.168.1.5:8787'])(
    'a page on this machine still reports to %s',
    (host) => {
      openedAt('localhost');
      server.host = host;
      reportVisit();
      expect(sent()).toEqual(['visit']);
    },
  );
});

describe('steps on the way to a finished hand', () => {
  it('reports the waiting room and the first own discard once per match', () => {
    statsOnTable(SOLO, 0);
    statsOnTable(SOLO, 0);
    play({ t: 'handStarted' } as unknown as Event);
    play(discarded(1));
    play(discarded(0));
    play(discarded(0));
    expect(sent()).toEqual(['progress:table', 'handStart', 'progress:discard']);

    statsLeaveMatch();
    statsOnTable(SOLO, 0);
    expect(sent().at(-1)).toBe('progress:table');
    expect(sent()).toHaveLength(4);
  });

  it('does not take a tile the timer threw away for play', () => {
    play(drew(0), discarded(0));
    expect(sent()).toEqual([]);
  });

  it('skips spectators and lessons', () => {
    statsOnTable({ kind: 'online', code: 'ABCDE' } as JoinInfo, 'spectator');
    statsOnTable({ kind: 'solo', lesson: true }, 0);
    statsOnTable(null, 0);
    expect(sent()).toEqual([]);
  });
});
