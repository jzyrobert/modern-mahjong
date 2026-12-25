import type { Event as EngineEvent, Seat } from '@mahjong/game-logic';
import { describe, expect, it } from 'vitest';
import { describeEvent, playerName } from './events';

describe('describeEvent', () => {
  const header = { players: [{ displayName: 'Siu Yin' }, null, null, null] };
  const nameFor = (seat: Seat) => playerName(header as never, seat);
  const describeFor = (e: Partial<EngineEvent>) => describeEvent(e as EngineEvent, nameFor);

  it('names the player who acted', () => {
    const tile = { kind: 'suit', suit: 'sou', rank: 2, copy: 0 } as const;
    expect(describeFor({ t: 'discarded', seat: 0, tile })).toBe('Siu Yin discarded 2 sou');
    expect(describeFor({ t: 'won', seat: 0, faan: 3, selfDraw: true })).toBe(
      'Siu Yin won 3 faan (self-draw)',
    );
  });

  it('falls back to the seat when the recording has no name', () => {
    expect(describeFor({ t: 'drew', seat: 1 })).toBe('Seat 1 drew a tile');
  });
});
