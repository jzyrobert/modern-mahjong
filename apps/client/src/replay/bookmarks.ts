import type { Seat } from '@mahjong/game-logic';
import type { Locale } from '../i18n';
import { MATCH_MESSAGES } from '../i18n/match';
import { REPLAY_MESSAGES } from '../i18n/replay';
import type { ReplayBookmark, ReplayFrame, ReplayPlayerMeta } from './types';

/**
 * Walk a finalised frame list and surface key moments as bookmarks for
 * the scrubber strip. Single pass, O(N) over frames × events.
 *
 * "Robbed gang" detection: a `won` event in the same frame whose
 * preceding state had `pendingPromotedGang` set indicates 搶槓. We
 * special-case the bookmark label so the scrubber pip reads as the
 * dramatic moment it is rather than a plain win.
 *
 * A recording keeps its labels in English; the player derives them again in
 * the language of the app.
 */
export function deriveBookmarks(
  frames: readonly ReplayFrame[],
  players: Record<Seat, ReplayPlayerMeta | null>,
  locale: Locale = 'en',
): ReplayBookmark[] {
  const words = REPLAY_MESSAGES[locale].bookmark;
  const nameFor = (seat: Seat) => players[seat]?.displayName ?? MATCH_MESSAGES[locale].seat(seat);
  const bookmarks: ReplayBookmark[] = [];
  let handIndex = 0;
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i]!;
    const prevState = i > 0 ? frames[i - 1]!.state : null;
    for (const event of frame.events) {
      switch (event.t) {
        case 'handStarted': {
          handIndex++;
          bookmarks.push({
            seq: i,
            kind: 'hand-start',
            label: words['hand-start'](handIndex, nameFor(frame.state.dealer)),
          });
          break;
        }
        case 'gangDeclared': {
          bookmarks.push({
            seq: i,
            kind: 'gang',
            label: words.gang(nameFor(event.seat), event.kind),
          });
          break;
        }
        case 'won': {
          const robbed = prevState?.pendingPromotedGang !== undefined;
          if (robbed && prevState) {
            bookmarks.push({
              seq: i,
              kind: 'robbed-gang',
              label: words['robbed-gang'](
                nameFor(event.seat),
                nameFor(prevState.pendingPromotedGang!.seat),
                event.faan,
              ),
            });
          } else {
            bookmarks.push({
              seq: i,
              kind: 'win',
              label: words.win(nameFor(event.seat), event.faan, event.selfDraw),
            });
          }
          break;
        }
        case 'drawn-game': {
          bookmarks.push({
            seq: i,
            kind: 'draw',
            label: words.draw,
          });
          break;
        }
      }
    }
  }
  return bookmarks;
}
