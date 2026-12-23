import type { PuzzleDifficulty } from '@mahjong/game-logic';
import { Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { MENU, TYPE } from '../menu/theme';
import { tacticalLabel } from './puzzleMeta';

export interface PuzzleMeta {
  difficulty?: PuzzleDifficulty;
  tacticalTag?: string;
}
const tones = {
  club: { ink: '#a1efc6', ground: '#0d372b', edge: '#4c997c' },
  parlor: { ink: '#ffe1a7', ground: '#42321b', edge: MENU.gold },
  master: { ink: '#ffbcb1', ground: '#49221d', edge: '#db8677' },
};

export function PuzzleBadges({ difficulty, tacticalTag }: PuzzleMeta) {
  const { locale, t } = useI18n();
  const labels = { club: t.puzzleClub, parlor: t.puzzleParlor, master: t.puzzleMaster };
  const tag = tacticalLabel(tacticalTag, locale);
  if (!difficulty && !tag) return null;
  const tone = difficulty && tones[difficulty];
  return (
    <View
      style={{
        flexDirection: 'row',
        justifyContent: 'center',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 9,
      }}
    >
      {difficulty && tone ? (
        <View
          testID="puzzle-difficulty-badge"
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingVertical: 3,
            paddingHorizontal: 10,
            borderRadius: 99,
            borderWidth: 1,
            borderColor: tone.edge,
            backgroundColor: tone.ground,
          }}
        >
          <View
            style={{
              width: 6,
              height: 6,
              backgroundColor: tone.ink,
              transform: [{ rotate: '45deg' }],
            }}
          />
          <Text style={[TYPE.small, { color: tone.ink, fontWeight: '700' }]}>
            {labels[difficulty]}
          </Text>
        </View>
      ) : null}
      {tag ? (
        <Text
          testID="puzzle-tactical-tag"
          style={[TYPE.small, { color: MENU.text, fontWeight: '600', letterSpacing: 0.3 }]}
        >
          {tag}
        </Text>
      ) : null}
    </View>
  );
}
