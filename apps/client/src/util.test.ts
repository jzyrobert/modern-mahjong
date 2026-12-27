import { describe, expect, it } from 'vitest';
import { computeInitials } from './util';

describe('avatar initials', () => {
  it.each([
    ['  ', '?'],
    ['a', 'A'],
    ['Alexandria Bartholomew-Chen III', 'AI'],
    [' e\u0301lodie  lee ', 'ÉL'],
    ['Maya', 'MA'],
    ['東風竹韻', '東'],
    ['清风明月', '清'],
    ['🀄 Lee', '🀄'],
    ['👩‍💻 Jade', '👩‍💻'],
  ])('fits %s into a small avatar', (name, initials) => {
    expect(computeInitials(name)).toBe(initials);
  });
});
