import type { Event as EngineEvent, Seat } from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { type Locale, i18nFor } from '../../i18n';
import { describeEvent, playerName } from './events';

describe('describeEvent', () => {
  const header = { players: [{ displayName: 'Siu Yin' }, null, null, null] };
  const nameFor = (seat: Seat) => playerName(header as never, seat);
  const describeFor = (e: Partial<EngineEvent>, locale: Locale = 'en') =>
    describeEvent(e as EngineEvent, nameFor, i18nFor(locale, 'cantonese'));

  it('names the player who acted', () => {
    const tile = { kind: 'suit', suit: 'sou', rank: 2, copy: 0 } as const;
    expect(describeFor({ t: 'discarded', seat: 0, tile })).toBe('Siu Yin discarded 2 sou');
    expect(describeFor({ t: 'won', seat: 0, faan: 3, selfDraw: true })).toBe(
      'Siu Yin won 3 faan (self-draw)',
    );
  });

  it('says it in the language of the app', () => {
    const tile = { kind: 'suit', suit: 'sou', rank: 2, copy: 0 } as const;
    expect(describeFor({ t: 'discarded', seat: 0, tile }, 'zh-HK')).toBe('Siu Yin 打出 二索');
    expect(describeFor({ t: 'won', seat: 0, faan: 3, selfDraw: true }, 'zh-HK')).toMatch(
      /^Siu Yin.*自摸.*3 番/,
    );
    expect(describeFor({ t: 'gangDeclared', seat: 0, kind: 'concealed' }, 'zh-Hans')).toBe(
      'Siu Yin 暗杠',
    );
    expect(describeFor({ t: 'drawn-game' }, 'zh-Hans')).toMatch(/^流局/);
  });

  it('falls back to the seat, counted from 1, when the recording has no name', () => {
    expect(describeFor({ t: 'drew', seat: 1 })).toBe('Seat 2 drew a tile');
  });

  it('says who the dice were for', () => {
    const rolls = (fullRoll: boolean) => ({ t: 'opened', rolls: { fullRoll } }) as never;
    expect(describeFor(rolls(true))).toBe('Opening rolls — all four seats rolled');
    expect(describeFor(rolls(false))).toBe('Dealer rolled to break the wall');
  });
});
