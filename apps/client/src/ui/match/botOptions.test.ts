import { describe, expect, it } from 'vitest';
import { BOT_DIFFICULTY_OPTIONS, labelForBotKind } from './botOptions';

describe('botOptions', () => {
  it('exposes all four bot tiers including strong (Master)', () => {
    expect(BOT_DIFFICULTY_OPTIONS.map((o) => o.kind)).toEqual([
      'passive',
      'simple',
      'heuristic',
      'strong',
    ]);
    expect(BOT_DIFFICULTY_OPTIONS.find((o) => o.kind === 'strong')?.label).toBe('Master');
  });

  it('maps every SessionBotKind to a readable label', () => {
    expect(labelForBotKind('passive')).toBe('Easy');
    expect(labelForBotKind('simple')).toBe('Standard');
    expect(labelForBotKind('heuristic')).toBe('Smart');
    expect(labelForBotKind('strong')).toBe('Master');
  });
});
