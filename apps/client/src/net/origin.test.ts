import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildReplayShareUrl } from '../replay/cloud';
import { buildCalculatorShareUrl } from '../ui/calculator/calculatorHelpers';
import { buildInviteUrl, buildOnlineInviteUrl } from './invite-url';
import { isLanHostname, isLanOrigin } from './origin';

const servedFrom = (origin: string) =>
  vi.stubGlobal('location', { origin, hostname: new URL(origin).hostname });

afterEach(() => vi.unstubAllGlobals());

describe('links to pass on', () => {
  const links = () => [
    buildReplayShareUrl('abcDEF_123'),
    buildCalculatorShareUrl('123m'),
    buildOnlineInviteUrl('ABCDE'),
  ];
  const at = (origin: string) => [
    `${origin}/replays?share=abcDEF_123`,
    `${origin}/calculator?h=123m`,
    `${origin}/?join=ABCDE`,
  ];

  it('point at the site they were made on', () => {
    servedFrom('https://play.example.com');
    expect(links()).toEqual(at('https://play.example.com'));
  });

  it('point at the public site from a page served by a LAN host', () => {
    servedFrom('http://192.168.1.42:7777');
    expect(links()).toEqual(at('https://modern-mahjong.pages.dev'));
    // The way into a LAN room is still through its host.
    const room = { kind: 'lan', hostUrl: 'http://192.168.1.42:7777', code: 'ABCDE' } as const;
    expect(buildInviteUrl(room, 'ABCDE')).toBe('http://192.168.1.42:7777/match?code=ABCDE');
  });

  it('point at the public site from the native app, which has no address', () => {
    vi.stubGlobal('location', undefined);
    expect(isLanOrigin()).toBe(false);
    expect(links()).toEqual(at('https://modern-mahjong.pages.dev'));
  });
});

it('knows a machine on this network from a site that only looks like one', () => {
  for (const host of ['10.0.0.7', '172.16.0.1', '172.31.255.1', '192.168.1.42', 'phone.local']) {
    expect(isLanHostname(host), host).toBe(true);
  }
  for (const host of [
    '10.0.0.7.example.com',
    '192.168.example.com',
    '172.32.0.1',
    '11.0.0.1',
    'localhost',
    'play.example.com',
  ]) {
    expect(isLanHostname(host), host).toBe(false);
  }
});
