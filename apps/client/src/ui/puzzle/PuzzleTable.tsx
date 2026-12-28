import { faceKey, type Tile as MTile, tileId } from '@mahjong/game-logic';
import { type ReactNode, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { tileName } from '../../i18n/tiles';
import { Pill } from '../menu/MenuButtons';
import { HOVER_TRANSITION, heading, MENU, TYPE, webStyle } from '../menu/theme';
import { TILE_CORNER_RADIUS_RATIO, Tile } from '../Tile';
import { PuzzleBadges, type PuzzleMeta } from './PuzzleBadges';
import { rackLayout } from './puzzleLayout';
import { usePuzzleLayout } from './usePuzzleLayout';

export function PuzzleTable({
  meta,
  title,
  subtitle,
  badges = [],
  children,
  score = false,
}: {
  meta: PuzzleMeta;
  title: string;
  subtitle: string;
  badges?: string[];
  children: ReactNode;
  score?: boolean;
}) {
  const { tableWidth: width, side } = usePuzzleLayout();
  const compact = width < 600;
  return (
    <View
      style={{
        backgroundColor: '#123f32',
        borderRadius: 18,
        borderWidth: 1,
        borderColor: MENU.goldEdge,
        paddingVertical: side ? 12 : compact ? 18 : 24,
        paddingHorizontal: compact ? 12 : 24,
        gap: side ? 10 : compact ? 16 : 20,
        boxShadow: MENU.shadow,
        ...webStyle({
          backgroundImage:
            'radial-gradient(ellipse at 50% 60%, rgba(50,129,92,0.5), transparent 80%), repeating-linear-gradient(45deg, transparent, transparent 2px, rgba(255,255,255,0.018) 2px, rgba(255,255,255,0.018) 3px)',
          boxShadow: 'inset 0 0 40px #041f1980, 0 8px 22px #0003',
        }),
      }}
    >
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: 5,
          right: 5,
          top: 5,
          bottom: 5,
          borderWidth: 1,
          borderRadius: 13,
          borderColor: 'rgba(232,202,139,0.21)',
        }}
      />
      <View style={{ gap: side ? 4 : 8, alignItems: 'center' }}>
        <Text
          nativeID="puzzle-question"
          accessibilityRole="header"
          style={[
            heading(width < 390 ? 18 : compact ? 20 : 27),
            { textAlign: 'center', lineHeight: compact ? 27 : 34 },
          ]}
        >
          {title}
        </Text>
        <PuzzleBadges {...meta} />
        <Text
          style={[
            TYPE.body,
            { color: '#e1eddf', textAlign: 'center', maxWidth: 650, fontSize: compact ? 13 : 14 },
          ]}
        >
          {subtitle}
        </Text>
        {badges.length > 0 ? (
          <View
            testID={score ? 'score-quiz-context' : undefined}
            style={{
              flexDirection: 'row',
              justifyContent: 'center',
              flexWrap: 'wrap',
              gap: 6,
              marginTop: 4,
            }}
          >
            {badges.map((badge) => (
              <View key={badge} style={{ backgroundColor: '#102e26', borderRadius: 99 }}>
                <Pill>{badge}</Pill>
              </View>
            ))}
          </View>
        ) : null}
      </View>
      {children}
    </View>
  );
}

type RackProps = { tiles: readonly MTile[] } & (
  | { kind: 'hand' }
  | {
      kind: 'discard';
      picked: number | null;
      optimal: ReadonlySet<number>;
      onPick: (tile: MTile) => void;
    }
  | {
      kind: 'wait';
      selected: readonly number[];
      expected: ReadonlySet<number>;
      submitted: boolean;
      onPick: (tile: MTile) => void;
    }
);
export function TileRack(props: RackProps) {
  const { t, locale } = useI18n();
  const { tableWidth: width } = usePuzzleLayout();
  const [measured, setMeasured] = useState(0);
  const picker = props.kind === 'wait';
  const { tileWidth, tileHeight, gap, columns } = rackLayout(
    measured || width - (width < 600 ? 26 : 50),
    picker,
  );
  const [hover, setHover] = useState<number | null>(null);
  return (
    <View
      testID={picker ? undefined : 'puzzle-hand'}
      onLayout={(e) => setMeasured(e.nativeEvent.layout.width)}
      style={{ alignItems: 'center' }}
    >
      <View
        style={{
          width: '100%',
          maxWidth: columns * (tileWidth + 4 + gap) - gap,
          flexDirection: 'row',
          flexWrap: 'wrap',
          justifyContent: 'center',
          columnGap: gap,
          rowGap: 10,
        }}
      >
        {props.tiles.map((tile) => {
          const key = tileId(tile);
          const face = (
            <Tile key={key} tile={tile} width={tileWidth} height={tileHeight} elevation="hand" />
          );
          if (props.kind === 'hand')
            return (
              <View key={key} style={{ padding: 2 }}>
                {face}
              </View>
            );
          const fk = faceKey(tile);
          const answered = props.kind === 'wait' ? props.submitted : props.picked !== null;
          const picked = props.kind === 'wait' ? props.selected.includes(fk) : props.picked === fk;
          const best = answered && (props.kind === 'wait' ? props.expected : props.optimal).has(fk);
          const lifted = picked || best || (!answered && hover === key);
          const accent =
            best && (!picker || picked)
              ? MENU.successHi
              : picked && answered
                ? MENU.redHi
                : MENU.goldHi;
          const common = {
            disabled: answered,
            onPress: () => props.onPick(tile),
            onHoverIn: () => setHover(key),
            onHoverOut: () => setHover(null),
            style: ({ pressed }: { pressed: boolean }) => ({
              borderRadius: tileWidth * TILE_CORNER_RADIUS_RATIO + 2,
              borderWidth: 2,
              borderColor: lifted || pressed ? accent : 'transparent',
              boxShadow: lifted
                ? answered
                  ? MENU.shadowSoft
                  : '0px 3px 13px rgba(235,185,90,0.58)'
                : undefined,
              opacity: picker && answered && !lifted ? 0.42 : 1,
              transform: [{ translateY: pressed ? -2 : lifted ? (picker ? -3 : -6) : 0 }],
              ...HOVER_TRANSITION,
            }),
          };
          return picker ? (
            <Pressable
              key={key}
              {...common}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: picked }}
              aria-checked={picked}
              accessibilityLabel={`${t.puzzleWait} ${tileName(tile, locale)}`}
            >
              {face}
            </Pressable>
          ) : (
            <Pressable
              key={key}
              {...common}
              accessibilityRole="button"
              accessibilityLabel={`${t.puzzleDiscard} ${tileName(tile, locale)}`}
            >
              {face}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function AnswerButton({
  testID,
  label,
  score,
  answered,
  best,
  picked,
  onPress,
}: {
  testID: string;
  label: string;
  score?: number;
  answered: boolean;
  best: boolean;
  picked: boolean;
  onPress: () => void;
}) {
  const { t } = useI18n();
  const compact = usePuzzleLayout().tableWidth < 520;
  const [hover, setHover] = useState(false);
  const accent = best
    ? MENU.successHi
    : picked
      ? MENU.redHi
      : hover && !answered
        ? MENU.goldHi
        : MENU.hairline;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={answered}
      onPress={onPress}
      onHoverIn={() => setHover(true)}
      onHoverOut={() => setHover(false)}
      style={({ pressed }) => ({
        ...HOVER_TRANSITION,
        transform: [{ translateY: pressed ? 1 : hover && !answered ? -2 : 0 }],
        boxShadow: answered ? undefined : MENU.shadowSoft,
        flexBasis: score !== undefined && compact ? '44%' : 90,
        flexGrow: 1,
        maxWidth: score !== undefined ? 165 : 182,
        flexDirection: 'row',
        gap: 7,
        minHeight: 50,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 6,
        backgroundColor: best
          ? '#0b382b'
          : picked
            ? '#421f1c'
            : pressed || (hover && !answered)
              ? '#284d40'
              : '#112b24',
        borderRadius: 11,
        borderColor: accent,
        borderWidth: 1,
      })}
    >
      {score !== undefined ? (
        <Text style={[heading(24), { color: best || picked ? accent : MENU.ivory }]}>{score}</Text>
      ) : null}
      <Text
        style={[
          TYPE.body,
          {
            color: best || picked ? accent : score !== undefined ? MENU.goldHi : MENU.text,
            fontWeight: '700',
          },
        ]}
      >
        {score !== undefined ? t.tenpaiFaanUnit : label}
      </Text>
    </Pressable>
  );
}
