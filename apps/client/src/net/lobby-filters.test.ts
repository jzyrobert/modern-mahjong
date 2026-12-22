import { DEFAULT_RULES } from '@mahjong/game-logic';
import type { LobbySummary } from '@mahjong/protocol';
import { describe, expect, it } from 'vitest';
import { buildLobbyListUrl, lobbyRuleBadges } from './lobby-filters';

describe('lobby-filters', () => {
  it('builds /lobbies URL with ws->http rewrite and optional filter params', () => {
    expect(buildLobbyListUrl('ws://127.0.0.1:8787')).toBe('http://127.0.0.1:8787/lobbies');
    expect(
      buildLobbyListUrl('wss://mahjong.example.com', {
        faanMin: 3,
        matchLength: 'east',
        hasOpenSeat: true,
      }),
    ).toBe('https://mahjong.example.com/lobbies?faanMin=3&matchLength=east&hasOpenSeat=true');
    expect(buildLobbyListUrl('https://mahjong.example.com', { hasOpenSeat: false })).toBe(
      'https://mahjong.example.com/lobbies',
    );
  });

  it('extracts compact rule badges from enriched metadata or rules fallback', () => {
    const base: LobbySummary = {
      code: 'ABCDE',
      hostName: 'Host',
      humanCount: 1,
      botCount: 0,
      totalSeats: 4,
      isInProgress: false,
      rules: DEFAULT_RULES,
    };
    expect(lobbyRuleBadges(base)).toEqual([]);

    expect(
      lobbyRuleBadges({
        ...base,
        matchLength: 'east',
        payoutMode: 'hk-exponential',
        extendedYaku: true,
      }),
    ).toEqual(['East', 'HK 2^faan', 'Ext. Yaku']);

    expect(
      lobbyRuleBadges({
        ...base,
        rules: { ...DEFAULT_RULES, matchLength: 'full', payoutMode: 'linear', extendedYaku: false },
      }),
    ).toEqual(['4-Wind']);
  });
});
