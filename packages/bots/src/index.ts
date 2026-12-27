import {
  type Claim,
  canChi,
  canScoredHu,
  type GameState,
  isYakuhaiFace,
  legalClaimsFor,
  mulberry32,
  rankDiscards,
  SEATS,
  type Seat,
  sameFace,
  seatWindFor,
  shanten,
  specialShapeOptionsFromRules,
  type Tile,
  tileId,
  ukeire,
} from '@mahjong/game-logic';
import { nearestClaim, nearestDiscard } from './nearest.js';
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
 * `heuristic`: heads for the nearest win. When the table asks for a minimum, that is the nearest
 * hand worth enough faan (`nearestDiscard`, `nearestClaim`). Otherwise the discard comes from
 * the shared `rankDiscards` scorer in `@mahjong/game-logic`, in lexicographic order:
 *
 *   1. lowest resulting shanten (the original heuristic)
 *   2. highest ukeire (count of distinct accepting faces) — keeps a
 *      flexible wait when two candidates leave the same shanten
 *   3. yakuhai-pair retention — don't break a dragon / round-wind /
 *      seat-wind pair if you don't have to
 *   4. tile safety (how many copies of this face are already in the
 *      discard pool — proxy for deal-in risk)
 *
 * and it claims `chi` only if that strictly reduces shanten.
 */
export const heuristicBot: Bot = {
  kind: 'heuristic',
  pickDiscard(view) {
    const { state, seat } = view;
    if (state.rules.faanMin > 0) return nearestDiscard(state, seat);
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
    if (state.rules.faanMin > 0) return nearestClaim(state, seat);
    const legal = legalClaimsFor(state, seat);

    if (legal.includes('gang') && shouldClaimGang(state, seat)) return { kind: 'gang' };
    // Never claim peng/chi on an empty wall: it forces a 0%-win discard into 河底撈魚 risk.
    if (state.wall.length === 0) return { kind: 'pass' };
    if (legal.includes('peng') && shouldClaimPeng(state, seat)) return { kind: 'peng' };

    if (legal.includes('chi')) {
      const chi = pickChiIfImproving(state, seat);
      if (chi) return chi;
    }
    return { kind: 'pass' };
  },
};

/**
 * Discards the most recently drawn tile (the last one in the hand), as for
 * a player whose turn ran out. `easyBot` and `standInBot` build on it.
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

/**
 * The Easy level. One turn in three it throws the tile it just drew, like `passiveBot`, and
 * otherwise the most isolated one, so its hand comes together slowly. It never misses a win.
 */
export const easyBot: Bot = {
  kind: 'passive',
  pickDiscard(view) {
    const { state, seat } = view;
    const drawn = passiveBot.pickDiscard(view);
    return passiveCoinFlip(state, seat, drawn) < 1 / 3 ? drawn : simpleBot.pickDiscard(view);
  },
  pickClaim(view) {
    if (canDeclareWin(view.state, view.seat)) return { kind: 'hu' };
    return passiveBot.pickClaim(view);
  },
};

export const bots: Record<BotKind, Bot> = {
  simple: simpleBot,
  heuristic: heuristicBot,
  passive: easyBot,
};

export const allBots: Record<AnyBotKind, Bot<AnyBotKind>> = {
  ...bots,
  strong: strongBot,
};

export { runBotTurns } from './run.js';
export { type BotTurnAction, type PublicPlayerView, publicViewOf, strongBot, visibleTilesFromView };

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

function claimBaseVisible(state: GameState, seat: Seat, discardedTile: Tile): Tile[] {
  const visible = collectVisibleTiles(state, seat);
  const from = state.lastDiscard?.from;
  const alreadyInPile =
    from !== undefined && state.discards[from].some((d) => sameFace(d, discardedTile));
  return alreadyInPile ? visible : [...visible, discardedTile];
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
  let bestLive = false;
  for (const t of handAfterClaim) {
    const k = t.kind === 'suit' ? `s:${t.suit}:${t.rank}` : `h:${t.honor}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const remaining = removeOneFace(handAfterClaim, t);
    const sh = shanten({ hand: remaining, exposedMelds: exposedAfter, ...specialRules });
    let uk = 0;
    if (!bestLive || sh <= bestShanten) {
      uk = ukeire({
        hand: remaining,
        exposedMelds: exposedAfter,
        ...specialRules,
        visible: [...visible, t],
      });
    }
    const live = sh < 0 || uk > 0;
    if (
      (live && !bestLive) ||
      (live === bestLive && (sh < bestShanten || (sh === bestShanten && uk > bestUkeire)))
    ) {
      bestLive = live;
      bestShanten = sh;
      bestUkeire = uk;
    }
  }
  return { shanten: bestShanten, ukeire: Math.max(0, bestUkeire) };
}

function shouldClaimPeng(state: GameState, seat: Seat): boolean {
  if (!state.lastDiscard) return false;
  const tile = state.lastDiscard.tile;
  const hand = state.hands[seat];
  const exposed = state.melds[seat].length;
  const specialRules = specialShapeOptionsFromRules(state.rules);
  const before = shanten({ hand, exposedMelds: exposed, ...specialRules });

  const after = removeOneFace(removeOneFace(hand, tile), tile);

  const claimVisible = [...claimBaseVisible(state, seat, tile), tile, tile];
  const evalAfter = bestPostDiscardEval(after, exposed + 1, specialRules, claimVisible);
  if (evalAfter.shanten < before && evalAfter.ukeire > 0) return true;
  // Allow equal-shanten peng for a yakuhai triplet (secures +1/+2 faan),
  // provided it keeps a live wait and doesn't break tenpai or degrade a closed
  // tenpai's wait quality for zero net faan gain (+1 yakuhai vs -1 門前清).
  const isYakuhai = isYakuhaiFace(tile, {
    dealer: state.dealer,
    prevailingWind: state.prevailingWind,
    seat,
  });
  if (!isYakuhai || evalAfter.shanten !== before || evalAfter.ukeire <= 0) return false;
  const isClosed = state.melds[seat].every((m) => m.kind === 'gang-concealed');
  const isDoubleWind =
    tile.kind === 'honor' &&
    tile.honor === state.prevailingWind &&
    tile.honor === seatWindFor(state.dealer, seat);
  if (before === 0 && isClosed && !isDoubleWind) {
    const beforeUkeire = ukeire({
      hand,
      exposedMelds: exposed,
      ...specialRules,
      visible: claimBaseVisible(state, seat, tile),
    });
    return evalAfter.ukeire > beforeUkeire;
  }
  return true;
}

function shouldClaimGang(state: GameState, seat: Seat): boolean {
  if (!state.lastDiscard) return false;
  const tile = state.lastDiscard.tile;
  const hand = state.hands[seat];
  const exposed = state.melds[seat].length;
  const specialRules = specialShapeOptionsFromRules(state.rules);
  const before = shanten({ hand, exposedMelds: exposed, ...specialRules });

  const after = removeOneFace(removeOneFace(removeOneFace(hand, tile), tile), tile);

  // Exposed gang removes 3 tiles and draws 1 replacement from the dead wall,
  // leaving `after` (effective 13 tiles before replacement). Avoid breaking a
  // stronger shanten (e.g. seven-pairs / sequence overlap) or walking into a dead wait.
  const shAfter = shanten({ hand: after, exposedMelds: exposed + 1, ...specialRules });
  if (shAfter > before) return false;
  if (shAfter >= 0) {
    const claimVisible = [...claimBaseVisible(state, seat, tile), tile, tile, tile];
    const ukAfter = ukeire({
      hand: after,
      exposedMelds: exposed + 1,
      ...specialRules,
      visible: claimVisible,
    });
    if (ukAfter <= 0) return false;
  }
  return true;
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
  const baseVisible = claimBaseVisible(state, seat, tile);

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
    const claimVisible = [...baseVisible, aTile, bTile];
    // Simulate the mandatory discard after chi so we compare 13-effective-tile
    // post-discard shanten against 13-effective-tile pre-claim shanten.
    const evalAfter = bestPostDiscardEval(after, exposed + 1, specialRules, claimVisible);
    if (
      evalAfter.ukeire > 0 &&
      (evalAfter.shanten < bestShanten ||
        (evalAfter.shanten === bestShanten &&
          bestClaim !== undefined &&
          evalAfter.ukeire > bestUkeire))
    ) {
      bestShanten = evalAfter.shanten;
      bestUkeire = evalAfter.ukeire;
      bestClaim = { kind: 'chi', with: [aTile, bTile] };
    }
  }
  return bestClaim;
}
