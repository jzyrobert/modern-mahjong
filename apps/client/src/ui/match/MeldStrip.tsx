import type { Meld } from '@mahjong/game-logic';
import { tileId } from '@mahjong/game-logic';
import { Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { MENU } from '../menu/theme';
import { Tile } from '../Tile';
import { TUTORIAL_GROUP } from '../tutorial/chromeRects';

interface MeldStripProps {
  melds: readonly Meld[];
  tileWidth?: number;
  tileHeight?: number;
  /** Renders the trailing kind label (`PENG`, 碰) after each meld's
   *  tiles. Defaults to true (user's own melds use this for clarity).
   *  Compact opponent strips set it false so four melds can fit on
   *  one row inside a 360 px portrait viewport. */
  showKindLabel?: boolean;
  /** Shows the faces of concealed gangs. Pass it only where the viewer
   *  may know them: their own melds, or any seat's once the hand ends. */
  revealConcealed?: boolean;
}

/**
 * Renders a seat's exposed melds as horizontal rows of small tiles
 * from `state.melds[seat]`. Empty list → nothing rendered (parent
 * decides whether to reserve space).
 */
export function MeldStrip({
  melds,
  tileWidth = 18,
  tileHeight = 24,
  showKindLabel = true,
  revealConcealed = false,
}: MeldStripProps) {
  const { locale, m, claims } = useI18n();
  const kindLabel = (kind: Meld['kind']) => {
    let label: string;
    switch (kind) {
      case 'chi':
        label = claims.chi.label;
        break;
      case 'peng':
        label = claims.peng.label;
        break;
      case 'gang-exposed':
        label = m.logGang('exposed', claims.gang);
        break;
      case 'gang-concealed':
        label = m.logGang('concealed', claims.gang);
        break;
      case 'gang-promoted':
        label = m.logGang('promoted', claims.gang);
        break;
    }
    return locale === 'en' ? label.toUpperCase() : label;
  };
  if (melds.length === 0) return null;
  return (
    <View
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: tileWidth <= 10 ? 4 : 6,
        minWidth: 0,
        maxWidth: '100%',
      }}
    >
      {melds.map((meld, i) => {
        const faceDown = meld.kind === 'gang-concealed' && !revealConcealed;
        return (
          <View
            // biome-ignore lint/suspicious/noArrayIndexKey: melds are append-only per hand
            key={i}
            {...TUTORIAL_GROUP}
            // Its tiles are silent and the label after them may be left out.
            {...(faceDown && !showKindLabel
              ? {
                  accessibilityRole: 'image',
                  accessibilityLabel: kindLabel(meld.kind),
                }
              : null)}
            style={{
              flexDirection: 'row',
              gap: 1,
              backgroundColor: MENU.fillHi,
              borderColor: MENU.hairline,
              borderWidth: 1,
              borderRadius: 4,
              padding: 2,
            }}
          >
            {meld.tiles.map((t, slot) =>
              faceDown ? (
                // The server sends placeholders for these tiles, and their ids
                // change as the wall shrinks, so they can't key or animate a tile.
                // biome-ignore lint/suspicious/noArrayIndexKey: four identical backs
                <Tile key={slot} tile={t} faceDown width={tileWidth} height={tileHeight} />
              ) : (
                <Tile
                  key={tileId(t)}
                  tile={t}
                  flipId={`tile-${tileId(t)}`}
                  width={tileWidth}
                  height={tileHeight}
                />
              ),
            )}
            {showKindLabel ? (
              <View style={{ alignSelf: 'flex-end', paddingLeft: 4 }}>
                <Text
                  style={{
                    fontSize: locale === 'en' ? 8 : 10,
                    fontWeight: '700',
                    color: MENU.text3,
                  }}
                >
                  {kindLabel(meld.kind)}
                </Text>
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}
