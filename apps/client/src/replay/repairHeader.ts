import { SEATS, type Seat } from '@mahjong/game-logic';
import { REPLAY_MODES } from '@mahjong/protocol';
import type { ReplayHeader, ReplayPlayerMeta } from './types';

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const number = (value: unknown): number => (Number.isFinite(value) ? (value as number) : 0);

function bySeat<T>(value: unknown, read: (item: unknown) => T): Record<Seat, T> {
  const seats = (value ?? {}) as Partial<Record<Seat, unknown>>;
  return { 0: read(seats[0]), 1: read(seats[1]), 2: read(seats[2]), 3: read(seats[3]) };
}

function player(value: unknown): ReplayPlayerMeta | null {
  const { displayName, isBot } = (value ?? {}) as Partial<ReplayPlayerMeta>;
  return typeof displayName === 'string' ? { displayName, isBot: isBot === true } : null;
}

/**
 * Fill in what a stored replay header lacks. Headers also come from shared
 * replays and imported files, and the home screen and the library render every
 * one of them, so a single incomplete header would keep both from opening.
 */
export function repairHeader(header: ReplayHeader): ReplayHeader {
  return {
    ...header,
    // A replay is stored under its id as text, whatever the id is.
    id: String(header.id),
    matchCode: text(header.matchCode),
    joinKind: REPLAY_MODES.find((kind) => kind === header.joinKind) ?? 'solo',
    startedAt: number(header.startedAt),
    endedAt: number(header.endedAt),
    durationMs: number(header.durationMs),
    localSeat: SEATS.find((seat) => seat === header.localSeat) ?? 'spectator',
    localDisplayName: text(header.localDisplayName),
    players: bySeat(header.players, player),
    finalScoreboard: bySeat(header.finalScoreboard, number),
    handsPlayed: number(header.handsPlayed),
  };
}
