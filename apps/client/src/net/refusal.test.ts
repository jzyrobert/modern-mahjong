import { describe, expect, it } from 'vitest';
import { LOCALE_OPTIONS, getMessages } from '../i18n';
import { describeRefusal } from './refusal';

describe.each(LOCALE_OPTIONS.map((o) => o.value))('describeRefusal in %s', (locale) => {
  const t = getMessages(locale);

  it('gives every answer to hello its own explanation', () => {
    const codes = ['SUPERSEDED', 'SEAT_TAKEN', 'ROOM_FULL', 'AUTH', 'MATCH_CODE', 'VERSION'];
    const messages = [...codes, 'SCHEMA'].map((code) => describeRefusal(code, t).message);
    expect(new Set(messages).size).toBe(messages.length);
  });

  it('offers a retry unless only another code can work', () => {
    expect(describeRefusal('MATCH_CODE', t).retry).toBeNull();
    expect(describeRefusal('SUPERSEDED', t).retry).toBe(t.playHere);
    expect(describeRefusal('SEAT_TAKEN', t).retry).toBe(t.tryAgain);
  });
});
