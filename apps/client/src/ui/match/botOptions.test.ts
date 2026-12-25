import { describe, expect, it } from 'vitest';
import { MATCH_MESSAGES } from '../../i18n/match';
import { BOT_KINDS } from './botOptions';

describe('botOptions', () => {
  it('offers all four tiers, easiest first', () => {
    expect(BOT_KINDS.map((kind) => MATCH_MESSAGES.en.botName[kind])).toEqual([
      'Easy',
      'Standard',
      'Smart',
      'Master',
    ]);
  });
});
