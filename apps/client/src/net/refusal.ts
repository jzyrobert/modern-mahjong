import type { MessageCatalog } from '../i18n';

/**
 * What to tell a player whom the server turned away: the reason, and the label
 * of the button that can get them in (null when nothing but another room will).
 */
export function describeRefusal(
  code: string,
  t: MessageCatalog,
): { message: string; retry: string | null } {
  switch (code) {
    case 'SUPERSEDED':
      return { message: t.refusedSuperseded, retry: t.playHere };
    case 'SEAT_TAKEN':
      return { message: t.refusedSeatTaken, retry: t.tryAgain };
    case 'ROOM_FULL':
      return { message: t.refusedRoomFull, retry: t.tryAgain };
    case 'AUTH':
      return { message: t.refusedAuth, retry: t.tryAgain };
    case 'MATCH_CODE':
      return { message: t.refusedMatchCode, retry: null };
    case 'VERSION':
      return { message: t.refusedVersion, retry: t.refreshNow };
    default:
      return { message: t.refusedOther, retry: t.tryAgain };
  }
}

/** The lobby notice for an error that ends the room for this client, else null. */
export function roomClosedNotice(code: string, t: MessageCatalog): string | null {
  switch (code) {
    case 'HOST_LEFT':
      return t.hostLeftNotice;
    case 'KICKED':
      return t.kickedNotice;
    case 'ROOM_EXPIRED':
      return t.roomExpiredNotice;
    default:
      return null;
  }
}
