import {
  type GameState,
  type Meld,
  SEATS,
  type Seat,
  nextSeat,
  seatWindFor,
} from '@mahjong/game-logic';
import { useI18n } from '../../../i18n';
import { tileName } from '../../../i18n/tiles';
import { type LobbyState, nameForSeat } from '../../../state/game';

/**
 * Everything face up on the canvas, in words: a heading for each seat, from the
 * player round the table, then its discards and melds. Nothing to see here;
 * a screen reader finds it after the controls.
 */
export function SeatPiles({
  state,
  seat,
  lobby,
}: {
  state: GameState;
  seat: Seat;
  lobby: LobbyState | null;
}) {
  const { m, claims, locale } = useI18n();
  const meldText = (owner: Seat, { kind, tiles }: Meld) => {
    switch (kind) {
      case 'chi':
        return m.labelled(claims.chi.label, m.list(tiles.map((t) => tileName(t, locale))));
      case 'peng':
        return m.labelled(claims.peng.label, tileName(tiles[0]!, locale));
      case 'gang-concealed':
        if (owner !== seat && state.phase !== 'resolved')
          return m.logGang('concealed', claims.gang);
    }
    const how = {
      'gang-concealed': 'concealed',
      'gang-promoted': 'promoted',
      'gang-exposed': 'exposed',
    } as const;
    return m.labelled(m.logGang(how[kind], claims.gang), tileName(tiles[0]!, locale));
  };
  let from = seat;
  const round = SEATS.map(() => {
    const at = from;
    from = nextSeat(from);
    return at;
  });
  return (
    <section
      aria-label={m.discardsAndMelds}
      data-testid="seat-piles"
      style={{
        position: 'absolute',
        width: 1,
        height: 1,
        overflow: 'hidden',
        clipPath: 'inset(50%)',
        whiteSpace: 'nowrap',
      }}
    >
      {round.map((s) => (
        <div key={s}>
          <h2>{`${s === seat ? m.you : nameForSeat(lobby, s, m.seat)}, ${m.wind[seatWindFor(state.dealer, s)]}`}</h2>
          <p>
            {state.discards[s].length === 0
              ? m.noDiscards
              : m.labelled(m.discards, m.list(state.discards[s].map((t) => tileName(t, locale))))}
          </p>
          {state.melds[s].map((meld, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: melds are append-only per hand
            <p key={i}>{meldText(s, meld)}</p>
          ))}
        </div>
      ))}
    </section>
  );
}
