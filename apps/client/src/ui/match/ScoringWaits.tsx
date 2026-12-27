import { faceKey, type TenpaiWaitEntry } from '@mahjong/game-logic';
import { Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { tileName } from '../../i18n/tiles';
import { MENU, TYPE } from '../menu/theme';
import { Tile } from '../Tile';
import { waitLimitLabel } from './tenpaiPreviewHelpers';

/** Keep both scores next to the tile, including when only one win method is legal. */
export function ScoringWaits({
  waits,
  minimum,
}: {
  waits: readonly TenpaiWaitEntry[];
  minimum: number;
}) {
  const { t, locale } = useI18n();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {waits.map((w) => {
        const limit = waitLimitLabel([w], minimum, t);
        const scores = `${t.calcRon} ${w.ronFaan} · ${t.calcSelfDraw} ${w.tsumoFaan}`;
        const count = `${w.remainingCopies} ${t.tenpaiLeftSuffix}`;
        const status = limit && w.remainingCopies ? `${count} · ${limit}` : (limit ?? count);
        return (
          <View
            key={faceKey(w.face)}
            testID={`scoring-wait-${faceKey(w.face)}`}
            accessible
            accessibilityRole="image"
            accessibilityLabel={`${tileName(w.face, locale)} · ${scores} · ${status}`}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              maxWidth: '100%',
              gap: 8,
              paddingHorizontal: 10,
              paddingVertical: 7,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: MENU.hairline,
              backgroundColor: MENU.fill,
            }}
          >
            <Tile tile={w.face} width={28} height={38} />
            <View style={{ gap: 3, minWidth: 0, flexShrink: 1 }}>
              <Text style={{ fontSize: 12, fontWeight: '800', color: MENU.text }}>{scores}</Text>
              <Text style={[TYPE.small, { color: limit ? MENU.goldHi : MENU.text2 }]}>
                {status}
              </Text>
            </View>
          </View>
        );
      })}
    </View>
  );
}
