import {
  type Claim,
  type GameState,
  SEATS,
  type Seat,
  type Tile,
  canChi,
  canScoredHu,
  isYakuhaiFace,
  legalClaimsFor,
  mulberry32,
  rankDiscards,
  sameFace,
  shanten,
  specialShapeOptionsFromRules,
  tileId,
  ukeire,
} from '@mahjong/game-logic';
import { type BotTurnAction, strongBot } from './strong.js';
import { type PublicPlayerView, publicViewOf, visibleTilesFromView } from './view.js';

/**
 * Input passed to bot decision hooks. Bots should rely only on the seat's
 * own hand and publicly visible table fields (see `publicViewOf`).
 */
export interface PlayerView {
  state: GameState;
  seat: Seat;
}

export type BotKind = 'simple' | 'heuristic' | 'passive';
export type AnyBotKind = BotKind | 'strong';

export interface Bot<K extends AnyBotKind = BotKind> {
  kind: K;
  /**
   * Optional pre-discard turn action (e.g. concealed or promoted gang) after
   * drawing when no self-draw win is available. Returning `null` proceeds to
   * normal `pickDiscard`.
   */
  pickTurnAction?(view: PlayerView): BotTurnAction | null;
  /** Pick a discard tile from the player's hand (called when it's their turn after drawing). */
  pickDiscard(view: PlayerView): Tile;
  /**
   * React to a discard during the claim window. Default response is `pass`
   * unless the bot affirmatively wants to claim.
   */
  pickClaim(view: PlayerView): Claim;
}

/**
 * `simple`: discards the most "isolated" tile — no neighbors of same suit
 * within ±2 ranks; no other copies of same honor. Falls through to first
 * tile if every tile is connected. Claims `peng`/`gang` only if it
 * completes a meld (i.e. always — those are valid melds by definition).
 * Never claims `chi`. Declares `hu` whenever isWinning is true and the
 * declared faan would meet the lobby minimum.
 */
export const simpleBot: Bot = {
  kind: 'simple',
  pickDiscard(view) {
    const hand = view.state.hands[view.seat];
    let best: Tile = hand[0]!;
    let bestScore = -1;
    for (const t of hand) {
      const score = isolationScore(t, hand);
      if (score > bestScore) {
        bestScore = score;
        best = t;
      }
    }
    return best;
  },
  pickClaim(view) {
    const { state, seat } = view;
    if (!state.lastDiscard) return { kind: 'pass' };
    // Win first.
    if (canDeclareWin(state, seat)) return { kind: 'hu' };
    const legal = legalClaimsFor(state, seat);
    if (legal.includes('gang')) return { kind: 'gang' };
    if (legal.includes('peng')) return { kind: 'peng' };
    return { kind: 'pass' };
  },
};

/**
 * `heuristic`: discard chosen by the shared `rankDiscards` scorer in
 * `@mahjong/game-logic`. Lexicographic order:
 *
 *   1. lowest resulting shanten (the original heuristic)
 *   2. highest ukeire (count of distinct accepting faces) — keeps a
 *      flexible wait when two candidates leave the same shanten
 *   3. yakuhai-pair retention — don't break a dragon / round-wind /
 *      seat-wind pair if you don't have to
 *   4. tile safety (how many copies of this face are already in the
 *      discard pool — proxy for deal-in risk)
 *
 * Claims `chi` only if it strictly reduces shanten.
 */
export const heuristicBot: Bot = {
  kind: 'heuristic',
  pickDiscard(view) {
    const { state, seat } = view;
    const hand = state.hands[seat];
    const exposed = state.melds[seat].length;
    const ranked = rankDiscards({
      hand,
      exposedMelds: exposed,
      ...specialShapeOptionsFromRules(state.rules),
      yakuhai: {
        dealer: state.dealer,
        prevailingWind: state.prevailingWind,
        seat,
      },
      visible: collectVisibleTiles(state, seat),
      safety: (face) => countDiscardedFace(state, face),
    });
    return ranked[0]?.tile ?? hand[0]!;
  },
  pickClaim(view) {
    const { state, seat } = view;
    if (!state.lastDiscard) return { kind: 'pass' };
    if (canDeclareWin(state, seat)) return { kind: 'hu' };
    const legal = legalClaimsFor(state, seat);

    if (legal.includes('gang') && shouldClaimGang(state, seat)) return { kind: 'gang' };
    if (legal.includes('peng') && shouldClaimPeng(state, seat)) return { kind: 'peng' };

    if (legal.includes('chi')) {
      const chi = pickChiIfImproving(state, seat);
      if (chi) return chi;
    }
    return { kind: 'pass' };
  },
};

/**
 * `passive`: the disconnect stand-in. Discards the most recently drawn
 * tile (the last one in the hand). Designed to do as little harm as
 * possible to the absent player's hand.
 *
 * Claims behaviour: flips a coin. ~50 % of the time it walks the
 * standard priority chain (hu > gang > peng), otherwise it passes. A
 * pure-pass policy made claim windows feel dead for the user — the
 * surfaces "is anyone going to do anything?" tension never materialised
 * — so the bot now exercises the claim path roughly half the time it
 * has a legal option. Chi is intentionally excluded: it's the most
 * tactical claim and feels out of character for the "easy" strategy
 * label. Per the solo transport's claim-stagger optimization, when
 * this returns a pass the transport submits it instantly without the
 * 2-6 s delay; only the meaningful claims pay the stagger cost.
 *
 * Deterministic via a seeded `mulberry32` coin flip keyed off
 * `(state.seed, state.discardOrder.length, seat, tileId(discard))`, so
 * replays and snapshot/restore cycles produce identical bot choices.
 */
export const passiveBot: Bot = {
  kind: 'passive',
  pickDiscard(view) {
    const hand = view.state.hands[view.seat];
    return hand[hand.length - 1]!;
  },
  pickClaim(view) {
    const { state, seat } = view;
    if (!state.lastDiscard) return { kind: 'pass' };
    if (passiveCoinFlip(state, seat, state.lastDiscard.tile) < 0.5) return { kind: 'pass' };
    if (canDeclareWin(state, seat)) return { kind: 'hu' };
    const legal = legalClaimsFor(state, seat);
    if (legal.includes('gang')) return { kind: 'gang' };
    if (legal.includes('peng')) return { kind: 'peng' };
    return { kind: 'pass' };
  },
};

/**
 * Plays for a person who left or lost their connection. The hand is theirs, so
 * it takes any win but never opens the hand, and discards what it just drew.
 * To clients and snapshots it is a 'passive' bot like the Easy opponent.
 */
export const standInBot: Bot = {
  ...passiveBot,
  pickClaim: ({ state, seat }) => ({ kind: canDeclareWin(state, seat) ? 'hu' : 'pass' }),
};

export const bots: Record<BotKind, Bot> = {
  simple: simpleBot,
  heuristic: heuristicBot,
  passive: passiveBot,
};

export const allBots: Record<AnyBotKind, Bot<AnyBotKind>> = {
  ...bots,
  strong: strongBot,
};

export { type BotTurnAction, strongBot, type PublicPlayerView, publicViewOf, visibleTilesFromView };
export { runBotTurns } from './run.js';

// --- helpers -----------------------------------------------------------

function isolationScore(t: Tile, hand: readonly Tile[]): number {
  let neighbors = 0;
  for (const o of hand) {
    if (o === t) continue;
    if (t.kind === 'suit' && o.kind === 'suit' && o.suit === t.suit) {
      const d = Math.abs(o.rank - t.rank);
      if (d <= 2) neighbors++;
    } else if (t.kind === 'honor' && o.kind === 'honor' && o.honor === t.honor) {
      neighbors++;
    }
  }
  // Higher score = more isolated = better discard candidate.
  return -neighbors;
}

function canDeclareWin(state: GameState, seat: Seat): boolean {
  if (!state.lastDiscard) return false;
  return canScoredHu(state, seat, state.lastDiscard.tile);
}

function removeOneFace(hand: readonly Tile[], target: Tile): Tile[] {
  const out = [...hand];
  const i = out.findIndex((t) => sameFace(t, target));
  if (i >= 0) out.splice(i, 1);
  return out;
}

function passiveCoinFlip(state: GameState, seat: Seat, discard: Tile): number {
  const mixed =
    (state.seed ^
      Math.imul(state.discardOrder.length + 1, 0x9e3779b1) ^
      Math.imul(seat + 1, 0x85ebca6b) ^
      Math.imul(tileId(discard) + 1, 0xc2b2ae35) ^
      0x27d4eb2d) >>>
    0;
  return mulberry32(mixed)();
}

function collectVisibleTiles(state: GameState, seat: Seat): Tile[] {
  const visible: Tile[] = [];
  for (const s of SEATS) {
    for (const d of state.discards[s]) visible.push(d);
    for (const m of state.melds[s]) {
      if (m.kind === 'gang-concealed' && s !== seat) continue;
      for (const t of m.tiles) visible.push(t);
    }
  }
  return visible;
}

function countDiscardedFace(state: GameState, t: Tile): number {
  let n = 0;
  for (const seat of SEATS) {
    for (const d of state.discards[seat]) if (sameFace(d, t)) n++;
  }
  return n;
}

/**
 * Evaluate the best 13-effective-tile shanten + live ukeire achievable after
 * claiming a meld (`chi` or `peng`) and making the mandatory subsequent discard.
 */
function bestPostDiscardEval(
  handAfterClaim: readonly Tile[],
  exposedAfter: number,
  specialRules: ReturnType<typeof specialShapeOptionsFromRules>,
  visible: readonly Tile[],
): { shanten: number; ukeire: number } {
  const seen = new Set<string>();
  let bestShanten = Number.POSITIVE_INFINITY;
  let bestUkeire = -1;
  for (const t of handAfterClaim) {
    const k = t.kind === 'suit' ? `s:${t.suit}:${t.rank}` : `h:${t.honor}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const remaining = removeOneFace(handAfterClaim, t);
    const sh = shanten({ hand: remaining, exposedMelds: exposedAfter, ...specialRules });
    if (sh < bestShanten) {
      bestShanten = sh;
      bestUkeire = ukeire({
        hand: remaining,
        exposedMelds: exposedAfter,
        ...specialRules,
        visible,
      });
    } else if (sh === bestShanten) {
      const uk = ukeire({ hand: remaining, exposedMelds: exposedAfter, ...specialRules, visible });
      if (uk > bestUkeire) bestUkeire = uk;
    }
  }
  return { shanten: bestShanten, ukeire: Math.max(0, bestUkeire) };
}

/**
 * Check whether opening the hand with `claimKind` on `claimedTile` still keeps
 * `state.rules.faanMin` realistically reachable. When `faanMin === 0`, any
 * open hand can win. When `faanMin > 0`, opening forfeits `門前清` (+1) and
 * concealed-only special shapes, so we require either guaranteed yakuhai faan
 * or a coherent open yaku path (flush / all-triplets / all-sequences).
 */
function openClaimMeetsFaanStrategy(
  state: GameState,
  seat: Seat,
  claimKind: 'chi' | 'peng' | 'gang',
  claimedTile: Tile,
  remainingHand: readonly Tile[],
): boolean {
  const faanMin = state.rules.faanMin;
  if (faanMin === 0) return true;

  const yakuhaiCtx = {
    dealer: state.dealer,
    prevailingWind: state.prevailingWind,
    seat,
  };
  const melds = state.melds[seat];
  let guaranteedFaan = 0;
  for (const m of melds) {
    if (m.kind !== 'chi' && m.tiles[0] && isYakuhaiFace(m.tiles[0], yakuhaiCtx)) {
      guaranteedFaan += 1;
    }
  }
  const newIsYakuhai = claimKind !== 'chi' && isYakuhaiFace(claimedTile, yakuhaiCtx);
  if (newIsYakuhai) guaranteedFaan += 1;
  if (guaranteedFaan >= faanMin) return true;

  // Flush (混一色 3 / 清一色 7): all melds + claimed tile share at most one suit,
  // and the remaining concealed hand is predominantly that suit + honors.
  const meldTiles = [...melds.flatMap((m) => m.tiles), claimedTile];
  const meldSuits = new Set(
    meldTiles.filter((t) => t.kind === 'suit').map((t) => (t as { suit: string }).suit),
  );
  if (meldSuits.size <= 1) {
    const targetSuit = [...meldSuits][0];
    const suitMatches = remainingHand.filter(
      (t) => t.kind === 'honor' || (targetSuit !== undefined && t.suit === targetSuit),
    ).length;
    if (
      remainingHand.length === 0 ||
      (targetSuit !== undefined && suitMatches >= Math.ceil(remainingHand.length * 0.7)) ||
      (targetSuit === undefined && remainingHand.every((t) => t.kind === 'honor'))
    ) {
      return true;
    }
  }

  // 對對和 (3 faan): only compatible when no chi exists and this isn't chi.
  if (claimKind !== 'chi' && melds.every((m) => m.kind !== 'chi') && faanMin <= 3) {
    // Require at least 2 pairs/triplets remaining or an existing peng/gang so
    // we don't chase 對對和 from a pure-sequence hand.
    const counts = new Map<string, number>();
    for (const t of remainingHand) {
      const k = t.kind === 'suit' ? `s:${t.suit}:${t.rank}` : `h:${t.honor}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    let pairsOrTrips = 0;
    for (const c of counts.values()) if (c >= 2) pairsOrTrips++;
    if (melds.length > 0 || pairsOrTrips >= 2) return true;
  }

  // 平和 (1 faan): only compatible with chi when faanMin === 1.
  if (claimKind === 'chi' && faanMin === 1 && melds.every((m) => m.kind === 'chi')) {
    return true;
  }

  return false;
}

function shouldClaimPeng(state: GameState, seat: Seat): boolean {
  if (!state.lastDiscard) return false;
  const tile = state.lastDiscard.tile;
  const hand = state.hands[seat];
  const exposed = state.melds[seat].length;
  const specialRules = specialShapeOptionsFromRules(state.rules);
  const before = shanten({ hand, exposedMelds: exposed, ...specialRules });

  const after = removeOneFace(removeOneFace(hand, tile), tile);
  if (!openClaimMeetsFaanStrategy(state, seat, 'peng', tile, after)) return false;

  const visible = collectVisibleTiles(state, seat);
  const evalAfter = bestPostDiscardEval(after, exposed + 1, specialRules, visible);
  if (evalAfter.shanten < before) return true;
  // Allow equal-shanten peng for a yakuhai triplet (secures +1/+2 faan),
  // provided it keeps a live wait and doesn't break tenpai.
  const isYakuhai = isYakuhaiFace(tile, {
    dealer: state.dealer,
    prevailingWind: state.prevailingWind,
    seat,
  });
  return isYakuhai && evalAfter.shanten === before && evalAfter.ukeire > 0;
}

function shouldClaimGang(state: GameState, seat: Seat): boolean {
  if (!state.lastDiscard) return false;
  const tile = state.lastDiscard.tile;
  const hand = state.hands[seat];
  const exposed = state.melds[seat].length;
  const specialRules = specialShapeOptionsFromRules(state.rules);
  const before = shanten({ hand, exposedMelds: exposed, ...specialRules });

  const after = removeOneFace(removeOneFace(removeOneFace(hand, tile), tile), tile);
  if (!openClaimMeetsFaanStrategy(state, seat, 'gang', tile, after)) return false;

  // Exposed gang removes 3 tiles and draws 1 replacement from the dead wall,
  // leaving `after` (effective 13 tiles before replacement). Avoid breaking a
  // stronger shanten (e.g. seven-pairs / sequence overlap).
  const shAfter = shanten({ hand: after, exposedMelds: exposed + 1, ...specialRules });
  return shAfter <= before;
}

function pickChiIfImproving(state: GameState, seat: Seat): Claim | undefined {
  if (!state.lastDiscard) return undefined;
  const tile = state.lastDiscard.tile;
  if (tile.kind !== 'suit') return undefined;
  const hand = state.hands[seat];
  if (!canChi(hand, tile)) return undefined;

  const r = tile.rank;
  const exposed = state.melds[seat].length;
  const specialRules = specialShapeOptionsFromRules(state.rules);
  const before = shanten({ hand, exposedMelds: exposed, ...specialRules });
  const visible = collectVisibleTiles(state, seat);

  const candidates: [number, number][] = [
    [r - 2, r - 1],
    [r - 1, r + 1],
    [r + 1, r + 2],
  ];
  let bestClaim: Claim | undefined;
  let bestShanten = before;
  let bestUkeire = -1;

  for (const [a, b] of candidates) {
    if (a < 1 || b > 9) continue;
    const aTile = hand.find((t) => t.kind === 'suit' && t.suit === tile.suit && t.rank === a);
    const bTile = hand.find((t) => t.kind === 'suit' && t.suit === tile.suit && t.rank === b);
    if (!aTile || !bTile) continue;
    const after = removeOneFace(removeOneFace(hand, aTile), bTile);
    if (!openClaimMeetsFaanStrategy(state, seat, 'chi', tile, after)) continue;
    // Simulate the mandatory discard after chi so we compare 13-effective-tile
    // post-discard shanten against 13-effective-tile pre-claim shanten.
    const evalAfter = bestPostDiscardEval(after, exposed + 1, specialRules, visible);
    if (
      evalAfter.shanten < bestShanten ||
      (evalAfter.shanten === bestShanten &&
        bestClaim !== undefined &&
        evalAfter.ukeire > bestUkeire)
    ) {
      bestShanten = evalAfter.shanten;
      bestUkeire = evalAfter.ukeire;
      bestClaim = { kind: 'chi', with: [aTile, bTile] };
    }
  }
  return bestClaim;
}
