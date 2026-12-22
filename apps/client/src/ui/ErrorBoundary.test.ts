import { beforeEach, describe, expect, it } from 'vitest';
import { formatRecoveryError, resetClientLocalCache } from './errorRecovery';

describe('errorRecovery helpers', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('clears settings and solo match snapshot while preserving identity and replays', () => {
    localStorage.setItem('mj.settings.v1', '{"renderer":"3d"}');
    localStorage.setItem('mj.activeMatch.solo.v1', '{"version":1}');
    localStorage.setItem('mahjong.playerId', 'p-keep');
    localStorage.setItem('mahjong.displayName', 'Keep Me');
    localStorage.setItem('mj.replay.v1.index', '{"version":1,"headers":[]}');

    resetClientLocalCache();

    expect(localStorage.getItem('mj.settings.v1')).toBeNull();
    expect(localStorage.getItem('mj.activeMatch.solo.v1')).toBeNull();
    expect(localStorage.getItem('mahjong.playerId')).toBe('p-keep');
    expect(localStorage.getItem('mahjong.displayName')).toBe('Keep Me');
    expect(localStorage.getItem('mj.replay.v1.index')).toBe('{"version":1,"headers":[]}');
  });

  it('formats Error instances, strings, and empty/unknown values safely', () => {
    expect(formatRecoveryError(new Error('WebGL boom'))).toBe('WebGL boom');
    expect(formatRecoveryError('string failure')).toBe('string failure');
    expect(formatRecoveryError(new Error(''))).toBe(
      'An unexpected client error interrupted rendering.',
    );
    expect(formatRecoveryError(null)).toBe('An unexpected client error interrupted rendering.');
  });
});
