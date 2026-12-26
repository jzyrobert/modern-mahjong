import { describe, expect, it } from 'vitest';
import {
  isSameActiveMatchTarget,
  isSpectateParam,
  matchRouteAddress,
  matchRouteParamsForJoin,
  normalizeLanHostUrl,
  normalizeSpectateParam,
  shouldHideFullscreenPrompt,
} from './match-route';

describe('normalizeSpectateParam / isSpectateParam', () => {
  it('accepts canonical 1 (including trimmed strings and arrays)', () => {
    expect(normalizeSpectateParam('1')).toBe('1');
    expect(normalizeSpectateParam(' 1 ')).toBe('1');
    expect(normalizeSpectateParam(['1', '0'])).toBe('1');
    expect(isSpectateParam('1')).toBe(true);
    expect(isSpectateParam(' 1 ')).toBe(true);
    expect(isSpectateParam(['1'])).toBe(true);
  });

  it('normalizes absent or non-1 values to undefined / false', () => {
    for (const value of [undefined, '', '0', '2', 'true', 'false', [], ['0']]) {
      expect(normalizeSpectateParam(value)).toBeUndefined();
      expect(isSpectateParam(value)).toBe(false);
    }
  });
});

describe('matchRouteAddress', () => {
  it('distinguishes playing from spectating the same room code', () => {
    const playing = matchRouteAddress({ code: 'ABCD' });
    const spectating = matchRouteAddress({ code: 'ABCD', spectate: '1' });
    expect(playing).not.toBe(spectating);
  });

  it('normalizes equivalent spectate values to identical keys', () => {
    expect(matchRouteAddress({ code: 'ABCD' })).toBe(
      matchRouteAddress({ code: 'ABCD', spectate: '0' }),
    );
    expect(matchRouteAddress({ code: 'ABCD' })).toBe(
      matchRouteAddress({ code: 'ABCD', spectate: '' }),
    );
    expect(matchRouteAddress({ code: 'ABCD', spectate: '1' })).toBe(
      matchRouteAddress({ code: 'ABCD', spectate: ' 1 ' }),
    );
    expect(matchRouteAddress({ code: 'ABCD', spectate: '1' })).toBe(
      matchRouteAddress({ code: 'ABCD', spectate: ['1'] }),
    );
  });

  it('distinguishes host and solo params', () => {
    expect(matchRouteAddress({ code: 'ABCD', host: 'http://192.168.1.42:7777' })).not.toBe(
      matchRouteAddress({ code: 'ABCD' }),
    );
    expect(matchRouteAddress({ solo: '1' })).not.toBe(matchRouteAddress({ code: 'ABCD' }));
  });
});

describe('matchRouteParamsForJoin', () => {
  it('maps solo, lan, online player, and online spectator joins', () => {
    expect(matchRouteParamsForJoin({ kind: 'solo' })).toEqual({
      code: undefined,
      host: undefined,
      spectate: undefined,
      solo: '1',
    });
    expect(
      matchRouteParamsForJoin({ kind: 'lan', code: 'ABCD', hostUrl: 'http://192.168.1.42:7777' }),
    ).toEqual({
      code: 'ABCD',
      host: 'http://192.168.1.42:7777',
      spectate: undefined,
      solo: undefined,
    });
    expect(
      matchRouteParamsForJoin({ kind: 'online', host: 'https://srv.test', code: 'ABCD' }),
    ).toEqual({
      code: 'ABCD',
      host: undefined,
      spectate: undefined,
      solo: undefined,
    });
    expect(
      matchRouteParamsForJoin({
        kind: 'online',
        host: 'https://srv.test',
        code: 'ABCD',
        spectate: true,
      }),
    ).toEqual({
      code: 'ABCD',
      host: undefined,
      spectate: '1',
      solo: undefined,
    });
  });

  it('round-trips through matchRouteAddress with matching keys', () => {
    const spectator = {
      kind: 'online' as const,
      host: 'https://srv.test',
      code: 'ABCD',
      spectate: true,
    };
    const params = matchRouteParamsForJoin(spectator);
    expect(matchRouteAddress(params)).toBe(matchRouteAddress({ code: 'ABCD', spectate: '1' }));
  });
});

describe('isSameActiveMatchTarget', () => {
  const onlinePlay = { kind: 'online' as const, host: 'https://srv.test', code: 'ABCD' };
  const onlineWatch = { ...onlinePlay, spectate: true };
  const lan = { kind: 'lan' as const, hostUrl: 'http://192.168.1.42:7777', code: 'ABCD' };

  it('returns false when there is no active online/lan join or code differs', () => {
    expect(isSameActiveMatchTarget(null, { code: 'ABCD' }, { isLanOrigin: false })).toBe(false);
    expect(
      isSameActiveMatchTarget({ kind: 'solo' }, { code: 'SOLO' }, { isLanOrigin: false }),
    ).toBe(false);
    expect(isSameActiveMatchTarget(onlinePlay, { code: 'WXYZ9' }, { isLanOrigin: false })).toBe(
      false,
    );
  });

  it('requires matching spectate mode for online rooms', () => {
    expect(isSameActiveMatchTarget(onlinePlay, { code: 'ABCD' }, { isLanOrigin: false })).toBe(
      true,
    );
    expect(
      isSameActiveMatchTarget(onlinePlay, { code: 'ABCD', spectate: '0' }, { isLanOrigin: false }),
    ).toBe(true);
    expect(
      isSameActiveMatchTarget(onlinePlay, { code: 'ABCD', spectate: '1' }, { isLanOrigin: false }),
    ).toBe(false);
    expect(isSameActiveMatchTarget(onlineWatch, { code: 'ABCD' }, { isLanOrigin: false })).toBe(
      false,
    );
    expect(
      isSameActiveMatchTarget(onlineWatch, { code: 'ABCD', spectate: '1' }, { isLanOrigin: false }),
    ).toBe(true);
  });

  it('matches transport kind between online and lan targets', () => {
    expect(
      isSameActiveMatchTarget(
        lan,
        { code: 'ABCD', host: 'http://192.168.1.42:7777' },
        { isLanOrigin: false },
      ),
    ).toBe(true);
    expect(
      isSameActiveMatchTarget(
        lan,
        { code: 'ABCD', host: 'http://192.168.1.42:7777', spectate: '1' },
        { isLanOrigin: false },
      ),
    ).toBe(true);
    expect(isSameActiveMatchTarget(lan, { code: 'ABCD' }, { isLanOrigin: true })).toBe(true);
    expect(isSameActiveMatchTarget(lan, { code: 'ABCD' }, { isLanOrigin: false })).toBe(false);
    expect(
      isSameActiveMatchTarget(
        onlinePlay,
        { code: 'ABCD', host: 'http://192.168.1.42:7777' },
        { isLanOrigin: false },
      ),
    ).toBe(false);
    expect(isSameActiveMatchTarget(onlinePlay, { code: 'ABCD' }, { isLanOrigin: true })).toBe(
      false,
    );
  });

  it('compares normalized LAN host URLs so different LAN hosts with the same code do not match', () => {
    expect(
      isSameActiveMatchTarget(
        lan,
        { code: 'ABCD', host: '192.168.1.42:7777' },
        { isLanOrigin: false },
      ),
    ).toBe(true);
    expect(
      isSameActiveMatchTarget(
        lan,
        { code: 'ABCD', host: 'http://192.168.1.42:7777/' },
        { isLanOrigin: false },
      ),
    ).toBe(true);
    expect(
      isSameActiveMatchTarget(
        lan,
        { code: 'ABCD', host: 'ws://192.168.1.42:7777/ws' },
        { isLanOrigin: false },
      ),
    ).toBe(true);
    expect(
      isSameActiveMatchTarget(
        lan,
        { code: 'ABCD', host: 'http://192.168.1.99:7777' },
        { isLanOrigin: false },
      ),
    ).toBe(false);
    expect(
      isSameActiveMatchTarget(
        lan,
        { code: 'ABCD', host: 'http://192.168.1.42:8888' },
        { isLanOrigin: false },
      ),
    ).toBe(false);
    expect(
      isSameActiveMatchTarget(
        lan,
        { code: 'ABCD' },
        { isLanOrigin: true, currentOrigin: 'http://192.168.1.42:7777' },
      ),
    ).toBe(true);
    expect(
      isSameActiveMatchTarget(
        lan,
        { code: 'ABCD' },
        { isLanOrigin: true, currentOrigin: 'http://192.168.1.99:7777' },
      ),
    ).toBe(false);
  });
});

describe('normalizeLanHostUrl', () => {
  it('canonicalizes equivalent LAN host URLs and distinguishes different hosts/ports/schemes', () => {
    const base = normalizeLanHostUrl('http://192.168.1.42:7777');
    expect(normalizeLanHostUrl('192.168.1.42:7777')).toBe(base);
    expect(normalizeLanHostUrl('http://192.168.1.42:7777/')).toBe(base);
    expect(normalizeLanHostUrl('ws://192.168.1.42:7777/ws')).toBe(base);
    expect(normalizeLanHostUrl(' HTTP://192.168.1.42:7777/ws/ ')).toBe(base);

    expect(normalizeLanHostUrl('http://192.168.1.99:7777')).not.toBe(base);
    expect(normalizeLanHostUrl('http://192.168.1.42:8888')).not.toBe(base);
    expect(normalizeLanHostUrl('https://192.168.1.42:7777')).not.toBe(base);
    expect(normalizeLanHostUrl('wss://host.local:8443/ws')).toBe(
      normalizeLanHostUrl('https://HOST.LOCAL:8443'),
    );
    expect(normalizeLanHostUrl('')).toBe('');
  });
});

describe('shouldHideFullscreenPrompt', () => {
  it.each([
    '/learn',
    '/learn/',
    '/learn/basics',
    '/tiles',
    '/tiles/',
    '/tiles/winds',
    '/calculator',
    '/calculator/',
    '/calculator/sandbox',
    '/puzzle',
    '/puzzle/',
    '/puzzle/daily',
  ])('hides the prompt on %s', (pathname) => {
    expect(shouldHideFullscreenPrompt(pathname)).toBe(true);
  });

  it.each([
    undefined,
    null,
    '',
    '/',
    '/match',
    '/match/',
    '/learning',
    '/tileset',
    '/calculators',
    '/puzzles',
    '/replays',
    '/replays/',
    '/replays/abc-123',
    '/replays-archive',
  ])('keeps the prompt enabled on %s', (pathname) => {
    expect(shouldHideFullscreenPrompt(pathname)).toBe(false);
  });
});
