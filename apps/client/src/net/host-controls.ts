import type { Seat } from '@mahjong/game-logic';
import type { ClientMessage, PublicPlayer } from '@mahjong/protocol';

/** Build the host-only `transferHost` wire message. */
export function buildTransferHostMessage(
  seat: Seat,
): Extract<ClientMessage, { t: 'transferHost' }> {
  return { t: 'transferHost', seat };
}

/** Build the host-only `kickSeat` wire message. */
export function buildKickSeatMessage(seat: Seat): Extract<ClientMessage, { t: 'kickSeat' }> {
  return { t: 'kickSeat', seat };
}

/**
 * True iff the local player is the host of a multiplayer (non-solo) room and
 * `player` is another connected human guest eligible for `"Make host"` / `"Kick"`.
 */
export function canModerateGuestSeat(args: {
  isHost: boolean;
  isSolo: boolean;
  mySeat: Seat | null;
  player: PublicPlayer | null | undefined;
}): boolean {
  const { isHost, isSolo, mySeat, player } = args;
  if (!isHost || isSolo || mySeat === null || !player) return false;
  if (player.seat === null || player.seat === mySeat) return false;
  if (player.isBot || !player.connected) return false;
  return true;
}
