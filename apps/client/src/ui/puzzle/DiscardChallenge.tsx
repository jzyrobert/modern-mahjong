import {
  type BestDiscardPuzzle,
  DEFAULT_RULES,
  type DiscardDrill,
  faceKey,
  tileId,
} from '@mahjong/game-logic';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { tileCode } from '../../i18n/tiles';
import { buildCalculatorPathFromHand, formatCalculatorWind } from '../calculator/calculatorHelpers';
import { MENU, TYPE } from '../menu/theme';
import { DiscardComparisonCard } from '../replay/DiscardComparisonCard';
import { buildPuzzleDiscardComparison } from '../replay/discardCompareHelpers';
import { Tile } from '../Tile';
import { formatDrillCategory } from './drillHelpers';
import { type ChallengeActions, PuzzleResult } from './PuzzleResult';
import { PuzzleTable, TileRack } from './PuzzleTable';
import { usePuzzleLayout } from './usePuzzleLayout';

export function DiscardChallenge({
  puzzle,
  onNext,
  dailyStep,
  onSolve,
  daily,
  date,
}: ChallengeActions & { puzzle: BestDiscardPuzzle | DiscardDrill }) {
  const { t, locale } = useI18n();
  const width = usePuzzleLayout().tableWidth;
  const meldWidth = width < 390 ? 25 : 28;
  const [picked, setPicked] = useState<number | null>(null);
  const drill = puzzle.kind === 'discard' ? puzzle : null;
  const optimal = new Set(puzzle.optimalTiles.map(faceKey));
  const correct = picked !== null && optimal.has(picked);
  const chosenTile = puzzle.hand.find((tile) => faceKey(tile) === picked);
  const optimalTile = puzzle.optimalTiles[0];
  const comparison =
    !correct && chosenTile && optimalTile
      ? buildPuzzleDiscardComparison({
          hand: puzzle.hand,
          optimalTile,
          chosenTile,
          category: drill?.category,
          opponentMelds: drill?.opponentMelds,
          opponentDiscards: drill?.opponentDiscards,
        })
      : null;
  const meta = drill ? formatDrillCategory(drill.category, locale) : null;
  const flushRules =
    drill?.category === 'flush-building' ? { ...DEFAULT_RULES, faanMin: 3 as const } : undefined;
  const east = formatCalculatorWind('E', locale);
  const badges = drill
    ? flushRules
      ? [`${t.puzzleMin} ${flushRules.faanMin} ${t.tenpaiFaanUnit}`]
      : []
    : [`${t.puzzleRound} · ${east}`, `${t.puzzleSeat} · ${east}`, t.compareConcealedLabel];
  const summary =
    locale === 'en'
      ? puzzle.explanation
      : `${t.puzzleDiscard} ${puzzle.optimalTiles.map((tile) => tileCode(tile, locale)).join(' / ')} · ${meta?.description ?? t.puzzleDiscardNote}`;
  return (
    <>
      <PuzzleTable
        meta={puzzle}
        title={meta?.title ?? t.puzzleBestDiscardTitle}
        subtitle={
          drill && meta
            ? locale === 'en'
              ? drill.prompt
              : meta.description
            : t.puzzleBestDiscardSubtitle
        }
        badges={badges}
      >
        {drill?.opponentMelds && drill.opponentMelds.length > 0 ? (
          <View
            testID="drill-opponent-context"
            style={{
              padding: 12,
              alignItems: 'center',
              alignSelf: 'center',
              width: '100%',
              maxWidth: 580,
              borderRadius: 10,
              backgroundColor: 'rgba(8,31,25,0.45)',
              borderWidth: 1,
              borderColor: 'rgba(235,143,128,0.35)',
              gap: 8,
            }}
          >
            <Text style={TYPE.label}>{t.skillDrillsOpponentTable}</Text>
            <View style={{ gap: 6, alignItems: 'center' }}>
              <Text style={[TYPE.small, { color: MENU.text2 }]}>{t.skillDrillsOpponentMelds}</Text>
              <View
                style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}
              >
                {drill.opponentMelds.map((meld, idx) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: static drill melds can share the same kind
                  <View key={`${meld.kind}-${idx}`} style={{ flexDirection: 'row', gap: 2 }}>
                    {meld.tiles.map((tile) => (
                      <Tile
                        key={tileId(tile)}
                        tile={tile}
                        width={meldWidth}
                        height={Math.round(meldWidth * 1.38)}
                      />
                    ))}
                  </View>
                ))}
              </View>
            </View>
            {drill.opponentDiscards && drill.opponentDiscards.length > 0 ? (
              <View style={{ gap: 6, alignItems: 'center' }}>
                <Text style={[TYPE.small, { color: MENU.text2 }]}>
                  {t.skillDrillsOpponentDiscards}
                </Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
                  {drill.opponentDiscards.map((tile) => (
                    <Tile
                      key={tileId(tile)}
                      tile={tile}
                      width={meldWidth}
                      height={Math.round(meldWidth * 1.38)}
                    />
                  ))}
                </View>
              </View>
            ) : null}
          </View>
        ) : null}
        <TileRack
          tiles={puzzle.hand}
          kind="discard"
          picked={picked}
          optimal={optimal}
          onPick={(tile) => {
            if (picked !== null) return;
            const face = faceKey(tile);
            setPicked(face);
            if (optimal.has(face)) onSolve();
          }}
        />
      </PuzzleTable>
      {picked !== null ? (
        <PuzzleResult
          correct={correct}
          close={!drill && comparison !== null && comparison.a.shanten === comparison.b.shanten}
          summary={summary}
          calculatorPath={buildCalculatorPathFromHand({
            concealed: puzzle.hand,
            ...(flushRules ? { rules: flushRules } : {}),
          })}
          daily={daily}
          date={date}
          drill={!!drill}
          onNext={onNext}
          dailyStep={dailyStep}
        >
          {comparison ? (
            <DiscardComparisonCard
              comparison={comparison}
              chosenLabel={t.compareYourPickLabel}
              testID="puzzle-discard-compare"
            />
          ) : null}
          {puzzle.kind === 'best-discard' ? (
            <View style={{ gap: 9 }}>
              <Text style={TYPE.label}>{t.puzzleTopCandidates}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {puzzle.ranked.slice(0, 4).map((r) => (
                  <View
                    key={faceKey(r.tile)}
                    style={{
                      flexDirection: 'row',
                      flexGrow: 1,
                      flexBasis: 137,
                      gap: 8,
                      alignItems: 'center',
                      borderRadius: 10,
                      borderWidth: 1,
                      borderColor: optimal.has(faceKey(r.tile)) ? MENU.goldEdge : MENU.hairline,
                      backgroundColor: MENU.fill,
                      padding: 8,
                    }}
                  >
                    <Tile tile={r.tile} width={28} height={39} />
                    <View style={{ flex: 1 }}>
                      <Text style={[TYPE.small, { color: MENU.text, fontWeight: '700' }]}>
                        {tileCode(r.tile, locale)} · {r.ukeire} {t.puzzleLive}
                      </Text>
                      <Text style={[TYPE.small, { color: MENU.text2 }]}>
                        {r.shanten === 0 ? t.puzzleTenpai : `${t.calcShantenLabel} ${r.shanten}`}
                      </Text>
                    </View>
                  </View>
                ))}
              </View>
            </View>
          ) : null}
        </PuzzleResult>
      ) : null}
    </>
  );
}
