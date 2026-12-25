import {
  type GameState,
  type Tile as MTile,
  type Seat,
  hasMeaningfulClaim,
  sameFace,
  scoredTsumoFaan,
  tileId,
} from '@mahjong/game-logic';
import { claimTermsFor } from '../../i18n';
import { MATCH_MESSAGES } from '../../i18n/match';
import { tileName } from '../../i18n/tiles';
import { type LogEntry, nameForSeat, useGame } from '../../state/game';
import { claimOffer } from './claimOffer';
import { findConcealedGangCandidates, findPromotedGangCandidates } from './gangCandidates';

/** Moves this close together are read as one message. */
export const QUIET_MS = 1_500;

type Say = (text: string, urgent: boolean) => void;

const secondsUntil = (ms: number) => Math.max(0, Math.ceil((ms - Date.now()) / 1_000));

/**
 * Tells `say`, in the player's language, what happens at the table: each
 * discard, call and gang, a claim on offer, and the player's turn with the tile
 * drawn. Moves wait for a quiet moment, the player's turn, a claim on offer or
 * the end of the hand, whichever comes first, and go out together. Only a claim
 * on offer is urgent.
 *
 * `withResult` adds who won, for where `ResultPanel` does not take focus and
 * have it read out that way.
 */
export function watchTable(say: Say, withResult: boolean): () => void {
  let heard = lastSeq(useGame.getState().log);
  let before = useGame.getState().state;
  let moves: string[] = [];
  /** The tile a call takes. */
  let onTable: MTile | null = before?.lastDiscard?.tile ?? null;
  let offered: MTile | null = null;
  let turnSaid = false;
  let queued = false;
  let quiet: ReturnType<typeof setTimeout> | undefined;

  const flush = (urgent = false) => {
    clearTimeout(quiet);
    if (moves.length > 0) say(moves.join(' '), urgent);
    moves = [];
  };

  const listen = () => {
    queued = false;
    const { state, you, lobby, log, settings } = useGame.getState();
    const fresh = log.filter((entry) => entry.seq > heard);
    heard = lastSeq(log);
    if (!state || typeof you !== 'number' || state.phase === 'waiting') {
      before = state;
      moves = [];
      return;
    }
    const { locale, terminology } = settings;
    const m = MATCH_MESSAGES[locale];
    const claims = claimTermsFor(locale, terminology);
    const name = (seat: Seat) => (seat === you ? null : nameForSeat(lobby, seat, m.seat));
    const tile = (t: MTile) => tileName(t, locale);
    const sentence = (text: string) => text + m.stop;

    let drew = false;
    const sayDrawn = (t: MTile) => {
      drew = true;
      moves.push(m.sayDrew(tile(t)));
    };
    const sayReplacement = (seat: Seat) => {
      if (seat !== you || state.turn !== you || !state.hasDrawn) return;
      const held = new Set(before?.hands[you].map(tileId));
      const replacement = state.hands[you].find((t) => !held.has(tileId(t)));
      if (replacement) sayDrawn(replacement);
    };

    for (const { event } of fresh) {
      switch (event.t) {
        case 'handStarted':
          turnSaid = false;
          moves = [
            sentence(m.logHandStarted),
            sentence(m.windRound(state.prevailingWind)),
            sentence(m.opens(name(state.dealer))),
          ];
          break;
        case 'drew':
          if (event.seat === you) sayDrawn(event.tile);
          break;
        case 'discarded':
          onTable = event.tile;
          if (event.seat === you) turnSaid = false;
          moves.push(m.sayDiscard(name(event.seat), tile(event.tile)));
          break;
        case 'claimsResolved': {
          if (event.result.kind === 'pass' || event.result.claim.kind === 'hu') break;
          const { seat, claim } = event.result;
          moves.push(m.sayClaim(name(seat), claims[claim.kind], onTable && tile(onTable)));
          if (claim.kind === 'gang') sayReplacement(seat);
          break;
        }
        case 'gangDeclared': {
          const { seat, kind } = event;
          const gang = state.melds[seat].find(
            (meld, i) => meld.kind === `gang-${kind}` && meld.kind !== before?.melds[seat][i]?.kind,
          );
          // Opponents may not know the tile of a concealed gang.
          const known = kind !== 'concealed' || seat === you ? gang?.tiles[0] : undefined;
          // The offer to rob this gang has already named it.
          if (kind === 'promoted' && offered && known && sameFace(offered, known)) break;
          moves.push(
            m.sayGang(name(seat), m.logGang(kind, claims.gang), known ? tile(known) : null),
          );
          sayReplacement(seat);
          break;
        }
        case 'won':
          if (!withResult) break;
          moves.push(
            sentence(event.seat === you ? m.youWin : m.wins(name(event.seat)!)),
            sentence(m.faanCount(event.faan)),
            sentence(event.selfDraw ? m.selfDraw : m.discardedBy(name(event.from))),
          );
          break;
        case 'drawn-game':
          if (withResult) moves.push(sentence(m.drawnGameWallEmpty));
          break;
      }
    }

    const live =
      state.lastDiscard &&
      state.pendingClaims?.submitted[you] === undefined &&
      hasMeaningfulClaim(state, you, state.lastDiscard.tile)
        ? state.lastDiscard
        : null;
    if (live && !(offered && sameTile(offered, live.tile))) {
      const offer = claimOffer(state, you);
      const choices = [
        offer.huFaan !== null && claims.hu.label + m.note(m.faanCount(offer.huFaan)),
        offer.gang && claims.gang.label,
        offer.peng && claims.peng.label,
        offer.chi.length > 0 && claims.chi.label,
        claims.pass.label,
      ].filter((choice) => choice !== false);
      const thrown = state.pendingPromotedGang
        ? m.sayGang(name(live.from), m.logGang('promoted', claims.gang), tile(live.tile))
        : m.sayDiscard(name(live.from), tile(live.tile));
      if (moves.at(-1) !== thrown) moves.push(thrown);
      moves.push(m.sayChoices(choices));
      const deadline = state.pendingClaims?.hardDeadlineMs;
      if (deadline !== undefined) moves.push(m.sayTimeLeft(secondsUntil(deadline)));
      flush(true);
    }
    if (live) offered = live.tile;
    else if (state.phase !== 'awaitingClaims') offered = null;

    const myTurn = state.phase === 'turn' && state.turn === you;
    if (myTurn && !turnSaid) {
      moves.push(sentence(state.hasDrawn ? m.yourTurnDiscard : m.yourTurnDraw));
      if (state.turnDeadlineMs !== undefined) {
        moves.push(m.sayTimeLeft(secondsUntil(state.turnDeadlineMs)));
      }
    }
    if (myTurn && state.hasDrawn && (drew || !turnSaid)) {
      const faan = scoredTsumoFaan(state, you);
      const choices = [
        ...(faan === null ? [] : [m.declareWinFaan(faan)]),
        ...findConcealedGangCandidates(state, you).map((t) =>
          m.withTile(m.declareGang(claims.gang), tile(t)),
        ),
        ...findPromotedGangCandidates(state, you).map((t) =>
          m.withTile(m.promoteGang(claims.gang), tile(t)),
        ),
      ];
      if (choices.length > 0) moves.push(m.sayChoices(choices));
    }
    turnSaid = myTurn;
    before = state;

    if (myTurn || state.phase === 'resolved') flush();
    else if (fresh.length > 0) {
      clearTimeout(quiet);
      quiet = setTimeout(flush, QUIET_MS);
    }
  };

  // The state and the events of one message reach the store one after the other.
  const listenSoon = () => {
    if (queued) return;
    queued = true;
    queueMicrotask(listen);
  };
  const stop = useGame.subscribe((next, prev) => {
    if (next.state !== prev.state || next.log !== prev.log) listenSoon();
  });
  // A match that is already going on: a screen reader reads only what changes in
  // a live region it has found.
  quiet = setTimeout(listenSoon, QUIET_MS);
  return () => {
    stop();
    clearTimeout(quiet);
  };
}

const sameTile = (a: MTile, b: MTile) => tileId(a) === tileId(b);

function lastSeq(log: readonly LogEntry[]): number {
  return log.at(-1)?.seq ?? -1;
}
