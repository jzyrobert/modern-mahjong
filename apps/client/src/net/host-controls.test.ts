import type { PublicPlayer } from '@mahjong/protocol';
import { describe, expect, it } from 'vitest';
import {
  buildKickSeatMessage,
  buildTransferHostMessage,
  canModerateGuestSeat,
} from './host-controls';

describe('host-controls', () => {
  it('builds transferHost and kickSeat wire messages', () => {
    expect(buildTransferHostMessage(2)).toEqual({ t: 'transferHost', seat: 2 });
    expect(buildKickSeatMessage(3)).toEqual({ t: 'kickSeat', seat: 3 });
  });

  it('allows moderation strictly for host on connected non-self human guests in multiplayer', () => {
    const guest: PublicPlayer = {
      playerId: 'p2',
      displayName: 'Bob',
      seat: 1,
      connected: true,
      isBot: false,
    };
    const bot: PublicPlayer = {
      playerId: 'b1',
      displayName: 'Aiko',
      seat: 2,
      connected: true,
      isBot: true,
      botKind: 'heuristic',
    };
    const offlineGuest: PublicPlayer = { ...guest, connected: false };

    expect(canModerateGuestSeat({ isHost: true, isSolo: false, mySeat: 0, player: guest })).toBe(
      true,
    );
    expect(canModerateGuestSeat({ isHost: true, isSolo: true, mySeat: 0, player: guest })).toBe(
      false,
    );
    expect(canModerateGuestSeat({ isHost: false, isSolo: false, mySeat: 0, player: guest })).toBe(
      false,
    );
    expect(canModerateGuestSeat({ isHost: true, isSolo: false, mySeat: 1, player: guest })).toBe(
      false,
    );
    expect(canModerateGuestSeat({ isHost: true, isSolo: false, mySeat: 0, player: bot })).toBe(
      false,
    );
    expect(
      canModerateGuestSeat({ isHost: true, isSolo: false, mySeat: 0, player: offlineGuest }),
    ).toBe(false);
    expect(canModerateGuestSeat({ isHost: true, isSolo: false, mySeat: 0, player: null })).toBe(
      false,
    );
  });
});
