import {
  type Event,
  type GameState,
  SEATS,
  type Seat,
  TOTAL_TILES,
  type Tile,
  tileFromId,
  tileId,
} from '@mahjong/game-logic';

/**
 * Placeholder tile used when redacting another seat's `drew` event.
 * Never reveals the actual tile drawn; consumers (`GameLog`, `events.ts`,
 * `auto-discard.ts`) only inspect `event.seat` for opponent draws.
 */
export const REDACTED_DRAW_TILE: Tile = { kind: 'honor', honor: 'E', copy: 0 };

/**
 * Project authoritative `GameState` for a specific viewer (`Seat` or
 * `'spectator'`) so no hidden information leaks over the wire:
 *
 * - During active play (`turn`, `awaitingClaims`, `dealing`):
 *   - Opponents' concealed `hands` (all 4 hands for spectators), the
 *     remaining `wall`, and `deadWall` are replaced with deterministic
 *     canonical placeholder tiles drawn from `0..135 \ visibleIds`.
 *     Every array keeps its exact length and every tile keeps a unique
 *     `tileId` in `0..135`, so the 3D table and classic shells render
 *     face-down stacks/racks identically without colliding IDs or
 *     leaking real tile identities/order.
 *   - `pendingClaims.submitted` is filtered to only the viewer's own
 *     submission (empty for spectators), hiding opponents' pending claims.
 *   - `seed` is replaced with `publicHandSeed` (an opaque per-hand ID)
 *     so nobody can reconstruct the shuffled wall via `shuffle(wall, seed)`.
 * - At showdown (`resolved`):
 *   - All 4 hands are revealed so clients can display winning / final
 *     hands, while `wall`, `deadWall`, and `seed` remain redacted.
 * - In `waiting`:
 *   - Hands/walls are empty; only `seed` is mapped to `publicHandSeed`.
 */
export function projectStateFor(
  state: GameState,
  viewer: Seat | 'spectator',
  publicHandSeed?: number,
): GameState {
  const projectedSeed = publicHandSeed ?? state.seed;
  if (state.phase === 'waiting') {
    return { ...state, seed: projectedSeed };
  }

  const revealAllHands = state.phase === 'resolved';
  const visibleIds = new Set<number>();
  for (const s of SEATS) {
    for (const t of state.discards[s]) visibleIds.add(tileId(t));
    for (const m of state.melds[s]) {
      // Concealed gangs remain hidden from opponents and spectators until showdown.
      if (revealAllHands || s === viewer || m.kind !== 'gang-concealed') {
        for (const t of m.tiles) visibleIds.add(tileId(t));
      }
    }
    if (revealAllHands || s === viewer) {
      for (const t of state.hands[s]) visibleIds.add(tileId(t));
    }
  }
  const robbable = state.pendingPromotedGang;
  if (robbable) visibleIds.add(tileId(robbable.tile));

  // Deterministic canonical pool of all 136 tile IDs not already publicly visible.
  // Depends ONLY on public information, revealing zero bits about hidden hands/wall.
  const hiddenPool: Tile[] = [];
  for (let id = 0; id < TOTAL_TILES; id++) {
    if (!visibleIds.has(id)) hiddenPool.push(tileFromId(id));
  }
  let poolIdx = 0;
  const takeHidden = (count: number): Tile[] => {
    const out: Tile[] = new Array(count);
    for (let i = 0; i < count; i++) {
      out[i] = hiddenPool[poolIdx++] ?? tileFromId(i % TOTAL_TILES);
    }
    return out;
  };

  const projectMelds = (seat: Seat) =>
    revealAllHands || viewer === seat
      ? state.melds[seat]
      : state.melds[seat].map((m) =>
          m.kind === 'gang-concealed' ? { ...m, tiles: takeHidden(m.tiles.length) } : m,
        );

  const projectHand = (seat: Seat): Tile[] => {
    const hand = state.hands[seat];
    if (revealAllHands || viewer === seat) return hand;
    // A kong tile that can be robbed is public, but where it stands in the hand is not.
    if (robbable?.seat === seat) return [...takeHidden(hand.length - 1), robbable.tile];
    return takeHidden(hand.length);
  };

  const deadWall = takeHidden(state.deadWall.length);
  const wall = takeHidden(state.wall.length);
  const melds: Record<Seat, GameState['melds'][Seat]> = {
    0: projectMelds(0),
    1: projectMelds(1),
    2: projectMelds(2),
    3: projectMelds(3),
  };
  const hands: Record<Seat, Tile[]> = {
    0: projectHand(0),
    1: projectHand(1),
    2: projectHand(2),
    3: projectHand(3),
  };

  let pendingClaims = state.pendingClaims;
  if (pendingClaims) {
    const ownSubmission = viewer !== 'spectator' ? pendingClaims.submitted[viewer] : undefined;
    pendingClaims = {
      ...pendingClaims,
      submitted:
        viewer !== 'spectator' && ownSubmission !== undefined ? { [viewer]: ownSubmission } : {},
    };
  }

  return {
    ...state,
    seed: projectedSeed,
    wall,
    deadWall,
    melds,
    hands,
    pendingClaims,
  };
}

/**
 * Redact hidden information from engine `Event[]` before sending to a
 * specific viewer:
 * - `drew`: replaces `tile` with `REDACTED_DRAW_TILE` unless `viewer === ev.seat`.
 * - `handStarted`: replaces `seed` with `publicHandSeed` when provided.
 */
export function redactEventsFor(
  events: readonly Event[],
  viewer: Seat | 'spectator',
  publicHandSeed?: number,
): Event[] {
  return events.map((ev) => {
    if (ev.t === 'handStarted' && publicHandSeed !== undefined) {
      return { ...ev, seed: publicHandSeed };
    }
    if (ev.t === 'drew' && viewer !== ev.seat) {
      return { t: 'drew', seat: ev.seat, tile: REDACTED_DRAW_TILE };
    }
    return ev;
  });
}
