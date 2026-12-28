import { DEFAULT_RULES } from '@mahjong/game-logic';
import type { LobbySummary } from '@mahjong/protocol';
import { describe, expect, it, vi } from 'vitest';
import { i18nFor } from '../i18n';
import {
  buildLobbyListUrl,
  buildLobbySummaryUrl,
  fetchLobbySummary,
  formatLiveActivityLabel,
  lobbyRuleBadges,
} from './lobby-filters';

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

  const en = i18nFor('en', 'cantonese');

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
    expect(lobbyRuleBadges(base, en)).toEqual([]);

    expect(
      lobbyRuleBadges(
        {
          ...base,
          matchLength: 'east',
          payoutMode: 'hk-exponential',
          extendedYaku: true,
        },
        en,
      ),
    ).toEqual(['East', 'HK doubling', 'Extended patterns']);

    expect(
      lobbyRuleBadges(
        {
          ...base,
          rules: {
            ...DEFAULT_RULES,
            matchLength: 'full',
            payoutMode: 'linear',
            extendedYaku: false,
          },
        },
        en,
      ),
    ).toEqual(['4-Wind']);
  });

  it('builds /lobbies/summary URL and fetches validated aggregate counts with silent offline fallback', async () => {
    expect(buildLobbySummaryUrl('wss://mahjong.example.com')).toBe(
      'https://mahjong.example.com/lobbies/summary',
    );
    expect(buildLobbySummaryUrl('ws://127.0.0.1:8787')).toBe(
      'http://127.0.0.1:8787/lobbies/summary',
    );

    const okFetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ openLobbies: 2, activeMatches: 3, totalPlayers: 9, totalViewers: 4 }),
    })) as unknown as typeof fetch;
    const summary = await fetchLobbySummary('https://mahjong.example.com', { fetchImpl: okFetch });
    expect(summary).toEqual({
      openLobbies: 2,
      activeMatches: 3,
      totalPlayers: 9,
      totalViewers: 4,
    });

    // Non-OK status returns null cleanly.
    const errFetch = vi.fn(async () => ({ ok: false })) as unknown as typeof fetch;
    expect(
      await fetchLobbySummary('https://mahjong.example.com', { fetchImpl: errFetch }),
    ).toBeNull();

    // Schema mismatch returns null cleanly.
    const badSchemaFetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ openLobbies: 'not-a-number' }),
    })) as unknown as typeof fetch;
    expect(
      await fetchLobbySummary('https://mahjong.example.com', { fetchImpl: badSchemaFetch }),
    ).toBeNull();

    // Network/offline error returns null silently.
    const offlineFetch = vi.fn(async () => {
      throw new Error('network down');
    }) as unknown as typeof fetch;
    expect(
      await fetchLobbySummary('https://mahjong.example.com', { fetchImpl: offlineFetch }),
    ).toBeNull();
  });

  it('formats live activity labels and hides when zero lobbies/matches or offline', () => {
    const labels = { open: 'open', playing: 'playing', watching: 'watching' };
    expect(formatLiveActivityLabel(null, labels)).toBeNull();
    expect(
      formatLiveActivityLabel(
        { openLobbies: 0, activeMatches: 0, totalPlayers: 0, totalViewers: 0 },
        labels,
      ),
    ).toBeNull();
    expect(
      formatLiveActivityLabel(
        { openLobbies: 2, activeMatches: 1, totalPlayers: 6, totalViewers: 0 },
        labels,
      ),
    ).toBe('2 open · 6 playing');
    expect(
      formatLiveActivityLabel(
        { openLobbies: 1, activeMatches: 2, totalPlayers: 8, totalViewers: 3 },
        labels,
      ),
    ).toBe('1 open · 8 playing · 3 watching');
  });
});
