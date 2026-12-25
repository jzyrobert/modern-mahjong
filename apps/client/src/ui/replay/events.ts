import type { Event as EngineEvent, Seat, Tile } from '@mahjong/game-logic';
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

/** Spoken tile name — "5 pin", "East wind", "Red dragon" (the glass player's copy). */
export function readableTile(t: Tile): string {
  if (t.kind === 'suit') return `${t.rank} ${t.suit}`;
  switch (t.honor) {
    case 'E':
      return 'East wind';
    case 'S':
      return 'South wind';
    case 'W':
      return 'West wind';
    case 'N':
      return 'North wind';
    case 'Z':
      return 'Red dragon';
    case 'F':
      return 'Green dragon';
    default:
      return 'White dragon';
  }
}

/** The player's name, or the seat's when the recording has none. */
export function playerName(header: Pick<ReplayHeader, 'players'>, seat: Seat): string {
  return header.players[seat]?.displayName ?? seatLabel(seat);
}

/** One line of the event log: "Siu Yin discarded 2 sou". */
export function describeEvent(e: EngineEvent, nameFor: (seat: Seat) => string): string {
  switch (e.t) {
    case 'handStarted':
      return `Hand started (seed ${e.seed})`;
    case 'opened':
      return e.rolls.fullRoll
        ? 'Opening rolls — all four seats rolled'
        : 'Dealer rolled to break the wall';
    case 'rulesChanged':
      return 'Rules updated';
    case 'drew':
      return `${nameFor(e.seat)} drew a tile`;
    case 'discarded':
      return `${nameFor(e.seat)} discarded ${readableTile(e.tile)}`;
    case 'claimsOpened':
      return 'Claim window open';
    case 'claimsResolved':
      if (e.result.kind === 'pass') return 'All passed';
      return `${nameFor(e.result.seat)} called ${e.result.claim.kind}`;
    case 'gangDeclared':
      return `${nameFor(e.seat)} declared ${e.kind} gang`;
    case 'won':
      return `${nameFor(e.seat)} won ${e.faan} faan${e.selfDraw ? ' (self-draw)' : ''}`;
    case 'drawn-game':
      return 'Drawn game — wall empty';
    default:
      return JSON.stringify(e);
  }
}
