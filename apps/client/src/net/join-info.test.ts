import { describe, expect, it } from 'vitest';
import { type JoinInfo, matchUrlFor } from './join-info';

const host = 'https://server.test';

describe('matchUrlFor', () => {
  it.each<[JoinInfo | null, string]>([
    [null, '/match'],
    [{ kind: 'solo' }, '/match?solo=1'],
    [{ kind: 'online', host, code: 'ABCDE' }, '/match?code=ABCDE'],
    [{ kind: 'online', host, code: 'ABCDE', spectate: true }, '/match?code=ABCDE&spectate=1'],
    [
      { kind: 'lan', hostUrl: 'http://192.168.1.42:7777', code: 'ABCDE' },
      '/match?code=ABCDE&host=http%3A%2F%2F192.168.1.42%3A7777',
    ],
  ])('keeps all that a reload needs to rejoin %j', (info, url) => {
    expect(matchUrlFor(info)).toBe(url);
  });
});
