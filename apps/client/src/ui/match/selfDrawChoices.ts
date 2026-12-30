import { type Action, type Tile as MTile, type Seat, tileId } from '@mahjong/game-logic';
import { useI18n } from '../../i18n';
import { tileCode } from '../../i18n/tiles';

export interface SelfDrawOptions {
  seat: Seat;
  canTsumo: boolean;
  tsumoFaan: number | null;
  concealedGangTiles: readonly MTile[];
  promotedGangTiles: readonly MTile[];
}

export interface SelfDrawChoice {
  key: string;
  kind: 'win' | 'gang' | 'promote';
  action: Action;
  /** On a full-size button. The tile is left out where there is only one to choose. */
  label: string;
  /** A low button's two lines, `short` over `detail`, and the name it is read out by. */
  short: string;
  detail: string | null;
  spoken: string;
}

/** Four of these, the most there can be, fit beside each other on a 320 px phone. */
export const LOW_CHOICE = { height: 44, minWidth: 56, padH: 4, gap: 6, font: 12, detailFont: 11 };

/** What the player may declare on their own turn, the win first. */
export function useSelfDrawChoices(options: SelfDrawOptions): SelfDrawChoice[] {
  const { m, locale, claims } = useI18n();
  const { seat, canTsumo, tsumoFaan, concealedGangTiles, promotedGangTiles } = options;
  const english = locale === 'en';
  const gangs = (kind: 'gang' | 'promote', tiles: readonly MTile[]): SelfDrawChoice[] => {
    const promote = kind === 'promote';
    const name = promote ? m.promoteGang(claims.gang) : m.declareGang(claims.gang);
    return tiles.map((tile) => {
      const detail = tileCode(tile, locale);
      const spoken = m.withTile(name, detail);
      return {
        key: `${kind}-${tileId(tile)}`,
        kind,
        action: { t: promote ? 'declareGangPromoted' : 'declareGangConcealed', seat, tile },
        label: tiles.length > 1 ? spoken : name,
        // The Chinese names are two characters long already.
        short: !english ? name : promote ? 'Promote' : claims.gang.label,
        detail,
        spoken,
      };
    });
  };
  const winLabel = tsumoFaan !== null ? m.declareWinFaan(tsumoFaan) : m.declareWin;
  const win: SelfDrawChoice = {
    key: 'win',
    kind: 'win',
    action: { t: 'declareWin', seat, selfDraw: true },
    label: winLabel,
    short: english ? 'Win' : '自摸',
    detail: tsumoFaan !== null ? m.faanCount(tsumoFaan) : null,
    spoken: winLabel,
  };
  return [
    ...(canTsumo ? [win] : []),
    ...gangs('gang', concealedGangTiles),
    ...gangs('promote', promotedGangTiles),
  ];
}
