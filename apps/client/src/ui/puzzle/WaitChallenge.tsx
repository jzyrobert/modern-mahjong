import {
  type FindWaitsPuzzle,
  faceKey,
  HONORS,
  type Tile as MTile,
  SUITS,
  type SuitRank,
  type WaitReadingDrill,
} from '@mahjong/game-logic';
import { useRef, useState } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import { useI18n } from '../../i18n';
import { tileName } from '../../i18n/tiles';
import { buildCalculatorPathFromHand } from '../calculator/calculatorHelpers';
import { formatWaitShapeBadge } from '../match/waitShapeLabels';
import { GoldButton } from '../menu/MenuButtons';
import { MENU, TYPE } from '../menu/theme';
import { Tile } from '../Tile';
import { formatDrillCategory } from './drillHelpers';
import { type ChallengeActions, PuzzleResult } from './PuzzleResult';
import { PuzzleTable, TileRack } from './PuzzleTable';

const RANKS: readonly SuitRank[] = [1, 2, 3, 4, 5, 6, 7, 8, 9];

const ALL_34_GROUPS: ReadonlyArray<{ label: string; tiles: readonly MTile[] }> = [
  ...SUITS.map((suit) => ({
    label: suit,
    tiles: RANKS.map((rank) => ({ kind: 'suit' as const, suit, rank, copy: 0 as const })),
  })),
  {
    label: 'honors',
    tiles: HONORS.map((honor) => ({ kind: 'honor' as const, honor, copy: 0 as const })),
  },
];

export function WaitChallenge({
  puzzle,
  onSolve,
  daily,
  date,
  onNext,
  dailyStep,
}: ChallengeActions & { puzzle: FindWaitsPuzzle | WaitReadingDrill }) {
  const { t, m, locale } = useI18n();
  const wide = useWindowDimensions().width >= 900;
  const [selected, setSelected] = useState<number[]>([]);
  const [submitted, setSubmitted] = useState(false);
  const submittedRef = useRef(false);
  const expected = new Set(puzzle.waits.map(faceKey));
  const correct = expected.size === selected.length && selected.every((k) => expected.has(k));
  const drill = 'category' in puzzle;
  const labels: Record<string, string> = {
    man: t.tilesFamilyMan,
    pin: t.tilesFamilyPin,
    sou: t.tilesFamilySou,
    honors: t.puzzleHonors,
  };
  return (
    <>
      <PuzzleTable
        meta={puzzle}
        title={drill ? formatDrillCategory(puzzle.category, locale).title : t.puzzleFindWaitsTitle}
        subtitle={t.puzzleFindWaitsSubtitle}
        badges={drill ? [formatWaitShapeBadge(puzzle.waitShape.kind, locale)] : []}
      >
        <TileRack kind="hand" tiles={puzzle.hand} />
      </PuzzleTable>
      <View
        style={{
          flexDirection: wide ? 'row' : 'column',
          flexWrap: 'wrap',
          justifyContent: 'center',
          gap: wide ? 16 : 12,
        }}
      >
        {ALL_34_GROUPS.map((group) => (
          <View key={group.label} style={{ gap: 7, width: wide ? '48%' : '100%' }}>
            <View
              style={{
                flexDirection: 'row',
                gap: 12,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <View style={{ height: 1, backgroundColor: MENU.hairline, flex: 1 }} />
              <Text style={[TYPE.label, { color: MENU.text }]}>{labels[group.label]}</Text>
              <View style={{ height: 1, backgroundColor: MENU.hairline, flex: 1 }} />
            </View>
            <TileRack
              kind="wait"
              tiles={group.tiles}
              selected={selected}
              submitted={submitted}
              expected={expected}
              onPick={(tile) => {
                if (submitted || submittedRef.current) return;
                const fk = faceKey(tile);
                setSelected((prev) =>
                  prev.includes(fk) ? prev.filter((key) => key !== fk) : [...prev, fk],
                );
              }}
            />
          </View>
        ))}
      </View>
      {submitted ? (
        <PuzzleResult
          correct={correct}
          close={selected.some((key) => expected.has(key))}
          summary={
            locale === 'en'
              ? puzzle.explanation
              : `${t.calcWaitsLabel} ${expected.size} · ${puzzle.ukeire} ${t.puzzleLive}`
          }
          daily={daily}
          date={date}
          drill={drill}
          onNext={onNext}
          dailyStep={dailyStep}
          calculatorPath={buildCalculatorPathFromHand({ concealed: puzzle.hand })}
        >
          <View testID="puzzle-winning-waits" style={{ gap: 8 }}>
            <Text style={TYPE.label}>{t.calcWaitsLabel}</Text>
            <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap' }}>
              {puzzle.waits.map((tile) => {
                const key = faceKey(tile);
                const missed = !selected.includes(key);
                return (
                  <View key={key} style={{ alignItems: 'center', gap: 4 }}>
                    <View aria-hidden importantForAccessibility="no-hide-descendants">
                      <Tile tile={tile} width={34} height={46} />
                    </View>
                    <Text style={[TYPE.small, { color: MENU.text }]}>{tileName(tile, locale)}</Text>
                    {missed ? (
                      <Text style={[TYPE.small, { color: MENU.goldHi }]}>
                        {t.puzzleNotSelected}
                      </Text>
                    ) : null}
                  </View>
                );
              })}
            </View>
          </View>
        </PuzzleResult>
      ) : (
        <GoldButton
          testID="puzzle-check-waits"
          style={{ width: '100%', maxWidth: 430, alignSelf: 'center' }}
          disabled={!selected.length}
          onPress={() => {
            if (submitted || submittedRef.current) return;
            submittedRef.current = true;
            setSubmitted(true);
            if (correct) onSolve();
          }}
        >
          {t.puzzleCheckWaits}
          {m.note(
            locale === 'en'
              ? `${selected.length} ${t.puzzleSelected}`
              : `${t.puzzleSelected} ${selected.length}`,
          )}
        </GoldButton>
      )}
    </>
  );
}
