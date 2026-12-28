import {
  faceKey,
  type GameState,
  simulateDiscardOutcome,
  type TurnCoachingHint,
  waitsAfterDiscard,
} from '@mahjong/game-logic';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { type Locale, useI18n } from '../../i18n';
import { tileName } from '../../i18n/tiles';
import { Modal } from '../Modal';
import { MENU, TYPE } from '../menu/theme';
import { Tile } from '../Tile';
import { ScoringWaits } from './ScoringWaits';
import { sheetPlacementFor } from './sheetLayout';
import { countWaitOptions } from './tenpaiPreviewHelpers';

interface ExplanationCopy {
  title: string;
  compare: string;
  after: (tile: string) => string;
  distance: (steps: number) => string;
  unseen: (n: number) => string;
  unseenWaits: (n: number) => string;
  wall: (n: number) => string;
  visibility: string;
  improving: string;
  finishing: string;
  minimum: (n: number, min: number) => string;
  score: string;
}

export const EXPLANATION: Record<Locale, ExplanationCopy> = {
  en: {
    title: 'Explain this hint',
    compare: 'Compare discards',
    after: (tile) => `After discarding ${tile}`,
    distance: (n) =>
      n === 0
        ? 'Ready. One matching tile completes your hand.'
        : `${n} ${n === 1 ? 'step' : 'steps'} from ready. Each useful draw gets you closer to waiting for one final tile.`,
    unseen: (n) => `${n} useful ${n === 1 ? 'copy' : 'copies'} unseen`,
    unseenWaits: (n) => `${n} unseen ${n === 1 ? 'copy' : 'copies'}`,
    wall: (n) => `${n} left in the wall`,
    visibility:
      'Unseen copies exclude your tiles, discards and visible sets. Some could be in other hands or in the dead wall, so this count can exceed the draws left.',
    improving: 'Tiles that bring you closer',
    finishing: 'Tiles that complete the hand',
    minimum: (n, min) =>
      `${n} unseen ${n === 1 ? 'copy meets' : 'copies meet'} the ${min} faan minimum for at least one win method.`,
    score: 'Check the minimum faan before you commit to a scoring pattern.',
  },
  'zh-HK': {
    title: '解讀提示',
    compare: '比較打牌選擇',
    after: (tile) => `打出${tile}後`,
    distance: (n) =>
      n === 0
        ? '已叫糊，再有一隻合適的牌就能完成牌型。'
        : `距離叫糊還差 ${n} 步。每次摸到有效牌，都會令你更接近叫糊。`,
    unseen: (n) => `${n} 隻未見的有效牌`,
    unseenWaits: (n) => `${n} 隻未見`,
    wall: (n) => `牌牆餘 ${n} 隻`,
    visibility:
      '未見牌已扣除自己的手牌、捨牌和已亮出的牌組。部分有效牌可能在其他人手上或留在牌尾補牌，所以數目可以多於牌牆餘牌。',
    improving: '能令你更接近叫糊的牌',
    finishing: '能完成牌型的牌',
    minimum: (n, min) => `當中有 ${n} 隻在至少一種糊牌方式下夠 ${min} 番起糊。`,
    score: '選擇牌型時，記得留意起糊番數。',
  },
  'zh-Hans': {
    title: '解读提示',
    compare: '比较出牌选择',
    after: (tile) => `打出${tile}后`,
    distance: (n) =>
      n === 0
        ? '已听牌，再有一张合适的牌就能完成牌型。'
        : `距离听牌还差 ${n} 步。每次摸到有效牌，都会让你更接近听牌。`,
    unseen: (n) => `${n} 张未见的有效牌`,
    unseenWaits: (n) => `${n} 张未见`,
    wall: (n) => `牌墙剩 ${n} 张`,
    visibility:
      '未见牌已扣除自己的手牌、舍牌和已亮出的牌组。部分有效牌可能在其他人手中或留在牌尾补牌，所以数量可能多于牌墙剩余的牌。',
    improving: '能让你更接近听牌的牌',
    finishing: '能完成牌型的牌',
    minimum: (n, min) => `其中有 ${n} 张在至少一种和牌方式下能达到 ${min} 番起和要求。`,
    score: '选择牌型时，记得留意起和番数。',
  },
};

interface ExplanationProps {
  open: boolean;
  onClose: () => void;
  state: GameState;
  hint: TurnCoachingHint;
}

/** The shared modal portals out of the table's fixed-height control bar. */
export function CoachExplanation({ open, onClose, state, hint }: ExplanationProps) {
  const { locale } = useI18n();
  const { width, height } = useWindowDimensions();
  const copy = EXPLANATION[locale];
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={copy.title}
      maxWidth={480}
      placement={sheetPlacementFor(width, height)}
    >
      {open && <ExplanationBody state={state} hint={hint} />}
    </Modal>
  );
}

function ExplanationBody({ state, hint }: Pick<ExplanationProps, 'state' | 'hint'>) {
  const { locale } = useI18n();
  const copy = EXPLANATION[locale];
  const [index, setIndex] = useState(0);
  const choices = hint.recommendedTiles.slice(0, 2);
  const discard = choices[index] ?? choices[0];
  const ready = hint.kind === 'tenpai';
  // Equal totals can hide different waits. Reuse the hint for its first discard
  // and compute the other option only when the player requests a comparison.
  const waits = useMemo(() => {
    if (!ready || !discard) return [];
    return discard === hint.recommendedTiles[0]
      ? hint.waits
      : waitsAfterDiscard(state, hint.seat, discard);
  }, [ready, discard, hint, state]);
  const draws = useMemo(() => {
    if (!discard) return [];
    const options = ready
      ? waits
      : simulateDiscardOutcome(state, hint.seat, discard).improvingFaces;
    return options.filter((entry) => entry.remainingCopies > 0);
  }, [discard, ready, waits, hint.seat, state]);
  if (!discard) return null;
  const minimum = state.rules.faanMin;
  const { qualifying, unseen } = countWaitOptions(waits, minimum);
  return (
    <ScrollView
      testID="coach-explanation"
      style={{ flexShrink: 1, minHeight: 0 }}
      contentContainerStyle={{ padding: 16, gap: 14 }}
    >
      {choices.length > 1 ? (
        <View style={{ gap: 6 }}>
          <Text style={TYPE.label}>{copy.compare}</Text>
          <View
            accessibilityRole="radiogroup"
            accessibilityLabel={copy.compare}
            style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}
          >
            {choices.map((tile, i) => {
              const selected = tile === discard;
              return (
                <Pressable
                  key={faceKey(tile)}
                  testID={`coach-discard-${i}`}
                  accessibilityRole="radio"
                  accessibilityLabel={tileName(tile, locale)}
                  accessibilityState={{ checked: selected }}
                  aria-checked={selected}
                  tabIndex={selected ? 0 : -1}
                  onPress={() => setIndex(i)}
                  style={({ pressed }) => ({
                    minHeight: 44,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    paddingVertical: 5,
                    paddingHorizontal: 10,
                    borderRadius: 12,
                    borderWidth: 1,
                    backgroundColor: selected ? MENU.goldTint : pressed ? MENU.fillHi : MENU.fill,
                    borderColor: selected ? MENU.goldEdge : MENU.hairline,
                  })}
                >
                  <Tile tile={tile} width={22} height={30} />
                  <Text
                    style={[
                      TYPE.small,
                      { fontWeight: '700', color: selected ? MENU.goldHi : MENU.text },
                    ]}
                  >
                    {tileName(tile, locale)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        {choices.length === 1 && <Tile tile={discard} width={38} height={52} />}
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={[TYPE.sans, { fontSize: 17, fontWeight: '700', color: MENU.goldHi }]}>
            {copy.after(tileName(discard, locale))}
          </Text>
          <Text style={TYPE.body}>{copy.distance(hint.shanten)}</Text>
        </View>
      </View>
      <View
        style={{
          backgroundColor: MENU.fill,
          borderColor: MENU.hairline,
          borderWidth: 1,
          padding: 12,
          gap: 9,
          borderRadius: 12,
        }}
      >
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 6,
          }}
        >
          <Text
            testID="coach-unseen"
            style={[TYPE.body, { fontWeight: '800', color: MENU.goldHi }]}
          >
            {ready ? copy.unseenWaits(unseen) : copy.unseen(hint.ukeire)}
          </Text>
          <Text testID="coach-wall" style={[TYPE.body, { fontWeight: '700' }]}>
            {copy.wall(state.wall.length)}
          </Text>
        </View>
        <Text style={[TYPE.body, { color: MENU.text2 }]}>{copy.visibility}</Text>
        {minimum > 0 ? (
          <Text style={TYPE.body}>{ready ? copy.minimum(qualifying, minimum) : copy.score}</Text>
        ) : null}
      </View>
      {ready && waits.length > 0 && (minimum > 0 || unseen === 0) ? (
        <View testID="coach-scoring-waits" style={{ gap: 8 }}>
          <Text style={[TYPE.label, { color: MENU.goldHi }]}>{copy.finishing}</Text>
          <ScoringWaits waits={waits} minimum={minimum} />
        </View>
      ) : draws.length > 0 ? (
        <>
          <Text style={[TYPE.label, { color: MENU.goldHi }]}>
            {ready ? copy.finishing : copy.improving}
          </Text>
          <View
            testID="coach-useful-tiles"
            style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}
          >
            {draws.map(({ face, remainingCopies }) => (
              <View
                key={faceKey(face)}
                accessible
                accessibilityRole="image"
                accessibilityLabel={`${tileName(face, locale)} × ${remainingCopies}`}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  padding: 6,
                  paddingRight: 9,
                  borderRadius: 10,
                  backgroundColor: MENU.fill,
                }}
              >
                <Tile tile={face} width={26} height={36} />
                <Text style={[TYPE.sans, { fontSize: 13, fontWeight: '700', color: MENU.text }]}>
                  ×{remainingCopies}
                </Text>
              </View>
            ))}
          </View>
        </>
      ) : null}
    </ScrollView>
  );
}
