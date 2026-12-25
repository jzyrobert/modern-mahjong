import type { Event as EngineEvent, Seat } from '@mahjong/game-logic';
import type { I18n } from '../../i18n';
import { tileName } from '../../i18n/tiles';
import type { ReplayHeader } from '../../replay/types';
import { seatLabel } from '../../state/game';
import { COLORS } from '../colors';

export type EventKindBucket = 'gang' | 'claim' | 'draw' | 'discard' | 'other';
export const EVENT_BORDER: Record<EventKindBucket, string> = {
  gang: '#a64ad9',
  claim: COLORS.gold,
  draw: COLORS.success,
  discard: COLORS.creamLow,
  other: COLORS.creamLow,
};

export function eventKind(e: EngineEvent): EventKindBucket {
  switch (e.t) {
    case 'gangDeclared':
      return 'gang';
    case 'claimsOpened':
    case 'claimsResolved':
      return 'claim';
    case 'drew':
      return 'draw';
    case 'discarded':
      return 'discard';
    default:
      return 'other';
  }
}

/** The player's name, or the seat's when the recording has none. */
export function playerName(header: Pick<ReplayHeader, 'players'>, seat: Seat): string {
  return header.players[seat]?.displayName ?? seatLabel(seat);
}

/** One line of the event log: "Siu Yin discarded 2 sou". */
export function describeEvent(
  e: EngineEvent,
  nameFor: (seat: Seat) => string,
  { r, locale, claims }: Pick<I18n, 'r' | 'locale' | 'claims'>,
): string {
  switch (e.t) {
    case 'handStarted':
      return r.event.handStarted(e.seed);
    case 'opened':
      return r.event.openingRolls(e.rolls.fullRoll);
    case 'rulesChanged':
      return r.event.rulesUpdated;
    case 'drew':
      return r.event.drew(nameFor(e.seat));
    case 'discarded':
      return r.event.discarded(nameFor(e.seat), tileName(e.tile, locale));
    case 'claimsOpened':
      return r.event.claimsOpen;
    case 'claimsResolved':
      if (e.result.kind === 'pass') return r.event.allPassed;
      return r.event.called(nameFor(e.result.seat), e.result.claim.kind, claims);
    case 'gangDeclared':
      return r.event.gang(nameFor(e.seat), e.kind);
    case 'won':
      return r.event.won(nameFor(e.seat), e.faan, e.selfDraw);
    case 'drawn-game':
      return r.event.drawnGame;
    default:
      return JSON.stringify(e);
  }
}
