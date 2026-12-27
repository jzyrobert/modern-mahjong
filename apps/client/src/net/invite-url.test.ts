import { describe, expect, test } from 'vitest';
import {
  buildInviteUrl,
  buildLanInviteUrl,
  buildOnlineInviteUrl,
  parseInviteFromLocation,
  parseInviteQuery,
  stripInviteFromUrl,
} from './invite-url';

describe('invite-url', () => {
  test('parses valid ?join=<CODE> and normalizes to uppercase', () => {
    expect(parseInviteQuery('?join=abcde')).toEqual({ kind: 'join', code: 'ABCDE' });
    expect(parseInviteQuery('join=23456')).toEqual({ kind: 'join', code: '23456' });
    expect(parseInviteQuery('?foo=1&join=%20hkmnp%20')).toEqual({ kind: 'join', code: 'HKMNP' });
  });

  test('parses valid ?spectate=<CODE>', () => {
    expect(parseInviteQuery('?spectate=wxyz9')).toEqual({ kind: 'spectate', code: 'WXYZ9' });
  });

  test('prefers ?join when both join and spectate are present and valid', () => {
    expect(parseInviteQuery('?join=ABCDE&spectate=WXYZ9')).toEqual({
      kind: 'join',
      code: 'ABCDE',
    });
  });

  test('rejects invalid, ambiguous-alphabet (0/O/1/I/L), or wrong-length codes', () => {
    expect(parseInviteQuery('')).toBeNull();
    expect(parseInviteQuery('?join=ABCD')).toBeNull();
    expect(parseInviteQuery('?join=ABCDEF')).toBeNull();
    expect(parseInviteQuery('?join=00000')).toBeNull();
    expect(parseInviteQuery('?join=OOOOO')).toBeNull();
    expect(parseInviteQuery('?spectate=11111')).toBeNull();
    expect(parseInviteQuery('?other=ABCDE')).toBeNull();
  });

  test('builds canonical online invite URLs', () => {
    expect(buildOnlineInviteUrl('abcde', { origin: 'https://play.example.com/' })).toBe(
      'https://play.example.com/?join=ABCDE',
    );
    expect(
      buildOnlineInviteUrl('wxyz9', { origin: 'https://play.example.com', spectate: true }),
    ).toBe('https://play.example.com/?spectate=WXYZ9');
  });

  test('a LAN room is reached through its host, whoever shares the link', () => {
    const hostUrl = 'http://192.168.1.42:7777/';
    expect(buildInviteUrl({ kind: 'lan', hostUrl, code: 'ABCDE' }, 'ABCDE')).toBe(
      'http://192.168.1.42:7777/match?code=ABCDE',
    );
    const online = { kind: 'online', host: 'https://server.test', code: 'ABCDE' } as const;
    expect(buildInviteUrl(online, 'ABCDE')).toMatch(/\/\?join=ABCDE$/);
    expect(buildLanInviteUrl(' ', 'ABCDE')).toBe('');
  });

  test('parseInviteFromLocation checks search first and falls back to hash-relocated params', () => {
    expect(parseInviteFromLocation('?join=abcde', '#top?join=wxyz9')).toEqual({
      kind: 'join',
      code: 'ABCDE',
    });
    expect(parseInviteFromLocation('', '#section?join=abcde')).toEqual({
      kind: 'join',
      code: 'ABCDE',
    });
    expect(parseInviteFromLocation('', '#top?join=ABCDE&renderer=classic')).toEqual({
      kind: 'join',
      code: 'ABCDE',
    });
    expect(parseInviteFromLocation('?renderer=classic', '#top?spectate=wxyz9')).toEqual({
      kind: 'spectate',
      code: 'WXYZ9',
    });
    expect(parseInviteFromLocation('', '#?join=HKMNP')).toEqual({
      kind: 'join',
      code: 'HKMNP',
    });
    expect(parseInviteFromLocation('', '#top')).toBeNull();
    expect(parseInviteFromLocation('', '#top?join=00000')).toBeNull();
  });

  test('stripInviteFromUrl removes search and hash-relocated invite params while keeping fragment and safe params', () => {
    expect(stripInviteFromUrl('/#top?join=ABCDE&renderer=classic')).toBe('/#top?renderer=classic');
    expect(stripInviteFromUrl('/#top?join=ABCDE')).toBe('/#top');
    expect(stripInviteFromUrl('/#top?spectate=WXYZ9')).toBe('/#top');
    expect(stripInviteFromUrl('/#?join=ABCDE')).toBe('/');
    expect(stripInviteFromUrl('/?join=ABCDE&renderer=classic#top')).toBe('/?renderer=classic#top');
    expect(
      stripInviteFromUrl('/?join=ABCDE&serverUrl=http%3A%2F%2F127.0.0.1%3A8787&spectate=WXYZ9#top'),
    ).toBe('/?serverUrl=http%3A%2F%2F127.0.0.1%3A8787#top');
    expect(stripInviteFromUrl('/?renderer=classic#top?join=ABCDE&spectate=WXYZ9')).toBe(
      '/?renderer=classic#top',
    );
    expect(stripInviteFromUrl('https://play.example.com/#top?join=ABCDE&renderer=classic')).toBe(
      'https://play.example.com/#top?renderer=classic',
    );
    expect(stripInviteFromUrl('/?renderer=classic#top')).toBe('/?renderer=classic#top');
    expect(stripInviteFromUrl('/#top')).toBe('/#top');
    expect(stripInviteFromUrl('/')).toBe('/');
  });
});
