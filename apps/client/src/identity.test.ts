import { clientMessageSchema } from '@mahjong/protocol';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDisplayName, setDisplayName } from './identity';

describe('getDisplayName', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it.each(['', '   ', 'Ming\t', 'Alice'])('turns %j into a name the server lets in', (typed) => {
    setDisplayName(typed);
    const displayName = getDisplayName();

    const hello = { t: 'hello', playerId: 'p1', displayName, matchCode: 'ABCDE' };
    expect(clientMessageSchema.safeParse(hello).success).toBe(true);
    expect(displayName).toContain(typed.trim());
    expect(getDisplayName()).toBe(displayName);
  });
});
