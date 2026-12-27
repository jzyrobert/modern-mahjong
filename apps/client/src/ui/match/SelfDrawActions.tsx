import { type Action, type Tile as MTile, type Seat, tileId } from '@mahjong/game-logic';
import { View } from 'react-native';
import { useI18n } from '../../i18n';
import { tileCode } from '../../i18n/tiles';
import { GoldButton } from '../menu/MenuButtons';
import { TutorialTarget } from '../tutorial/TargetRegistry';

interface SelfDrawActionsProps {
  seat: Seat;
  canTsumo: boolean;
  tsumoFaan: number | null;
  concealedGangTiles: readonly MTile[];
  promotedGangTiles: readonly MTile[];
  onAction: (action: Action) => void;
}

/** The win and kong buttons of the player's own turn, shared by the classic shells. */
export function SelfDrawActions({
  seat,
  canTsumo,
  tsumoFaan,
  concealedGangTiles,
  promotedGangTiles,
  onAction,
}: SelfDrawActionsProps) {
  const { m, locale, claims } = useI18n();
  const gangLabel = (action: string, tile: MTile, choices: readonly MTile[]) =>
    choices.length > 1 ? m.withTile(action, tileCode(tile, locale)) : action;
  return (
    <View
      // Taps beside the buttons reach the table underneath.
      pointerEvents="box-none"
      style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}
    >
      {canTsumo ? (
        <GoldButton size="sm" onPress={() => onAction({ t: 'declareWin', seat, selfDraw: true })}>
          {tsumoFaan !== null ? m.declareWinFaan(tsumoFaan) : m.declareWin}
        </GoldButton>
      ) : null}
      {concealedGangTiles.map((tile) => (
        <GoldButton
          size="sm"
          key={`cg-${tileId(tile)}`}
          onPress={() => onAction({ t: 'declareGangConcealed', seat, tile })}
        >
          {gangLabel(m.declareGang(claims.gang), tile, concealedGangTiles)}
        </GoldButton>
      ))}
      {promotedGangTiles.length > 0 ? (
        <TutorialTarget id="promote-gang">
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            {promotedGangTiles.map((tile) => (
              <GoldButton
                size="sm"
                key={`pg-${tileId(tile)}`}
                onPress={() => onAction({ t: 'declareGangPromoted', seat, tile })}
              >
                {gangLabel(m.promoteGang(claims.gang), tile, promotedGangTiles)}
              </GoldButton>
            ))}
          </View>
        </TutorialTarget>
      ) : null}
    </View>
  );
}
