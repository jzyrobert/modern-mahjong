import { getMessages } from '../i18n';
import { useGame } from '../state/game';

/**
 * Tell the player, back in the lobby, that the match they left could not be saved,
 * or only the part of it that they had saved while playing.
 * A match that ends because the room closed sets a notice of its own right after
 * its recording is finalised, so this waits for that one and adds to it.
 */
export function announceUnsavedReplay(partSaved: boolean): void {
  queueMicrotask(() => {
    const { roomNotice, setRoomNotice, settings } = useGame.getState();
    const t = getMessages(settings.locale);
    const unsaved = partSaved ? t.replayPartlySavedNotice : t.replayNotSavedNotice;
    setRoomNotice(roomNotice ? `${roomNotice}\n${unsaved}` : unsaved);
  });
}
