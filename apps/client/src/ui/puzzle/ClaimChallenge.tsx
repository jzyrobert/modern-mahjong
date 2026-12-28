import {
  type Claim,
  type ClaimOrPassPuzzle,
  tileId,
  type YakuhaiTimingDrill,
} from '@mahjong/game-logic';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { tileCode } from '../../i18n/tiles';
import { buildCalculatorPathFromHand, formatCalculatorWind } from '../calculator/calculatorHelpers';
import { MENU, TYPE } from '../menu/theme';
import { ClaimComparisonCard } from '../replay/ClaimComparisonCard';
import { buildPuzzleClaimComparison } from '../replay/claimCompareHelpers';
import { Tile } from '../Tile';
import { gradeClaimChoice } from './claimPuzzleHelpers';
import { formatDrillCategory } from './drillHelpers';
import { type ChallengeActions, PuzzleResult } from './PuzzleResult';
import { AnswerButton, PuzzleTable, TileRack } from './PuzzleTable';

export function ClaimChallenge({
  puzzle,
  daily,
  date,
  onNext,
  dailyStep,
  onSolve,
}: ChallengeActions & { puzzle: ClaimOrPassPuzzle | YakuhaiTimingDrill }) {
  const melds = ('melds' in puzzle && puzzle.melds) || [];
  const { t, locale, claims } = useI18n();
  const [picked, setPicked] = useState<Claim['kind'] | null>(null);
  const graded = picked ? gradeClaimChoice(puzzle, picked) : null;
  const comparison =
    picked && graded && !graded.isOptimal ? buildPuzzleClaimComparison(puzzle, picked) : null;
  const drill = 'category' in puzzle;
  const label = (kind: Claim['kind']) =>
    locale === 'en' ? `${claims[kind].label} (${claims[kind].glyph})` : claims[kind].label;
  const east = formatCalculatorWind('E', locale);
  const badges = [
    `${t.puzzleRound} · ${east}`,
    `${t.puzzleSeat} · ${east}`,
    `${t.puzzleMin} ${puzzle.rules.faanMin} ${t.tenpaiFaanUnit}`,
  ];
  if (puzzle.rules.extendedYaku) badges.push(t.extendedYakuLabel);
  const reason = {
    hu: t.puzzleClaimWin,
    pass: puzzle.legalClaims.includes('gang') ? t.puzzleClaimPassKong : t.puzzleClaimPass,
    peng: t.puzzleClaimPeng,
    chi: t.puzzleClaimChi,
    gang: t.puzzleClaimGang,
  };
  const call = puzzle.optimalClaim;
  return (
    <>
      <PuzzleTable
        meta={puzzle}
        title={
          drill ? formatDrillCategory(puzzle.category, locale).title : t.puzzleClaimOrPassTitle
        }
        subtitle={t.puzzleClaimOrPassSubtitle}
        badges={badges}
      >
        <View
          style={{
            alignItems: 'center',
            gap: 8,
            alignSelf: 'center',
            width: '100%',
            maxWidth: 380,
          }}
        >
          <Text style={[TYPE.label, { color: MENU.text }]}>{t.puzzleOpponentDiscarded}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16, width: '100%' }}>
            <View style={{ height: 1, backgroundColor: MENU.goldEdge, flex: 1 }} />
            <View
              testID="puzzle-discard-tile"
              style={{
                padding: 3,
                borderRadius: 12,
                borderWidth: 2,
                borderColor: MENU.goldHi,
                backgroundColor: MENU.goldTint,
                boxShadow: '0px 3px 18px rgba(234,178,71,0.42)',
              }}
            >
              <Tile tile={puzzle.discardedTile} width={56} height={78} elevation="hand" />
            </View>
            <View style={{ height: 1, backgroundColor: MENU.goldEdge, flex: 1 }} />
          </View>
        </View>
        {melds.length > 0 ? (
          <View testID="puzzle-called-sets" style={{ alignItems: 'center', gap: 6 }}>
            <Text style={[TYPE.label, { color: MENU.text }]}>{t.puzzleYourSets}</Text>
            {melds.map((meld) => (
              <View key={meld.tiles.map(tileId).join()} style={{ flexDirection: 'row', gap: 3 }}>
                {meld.tiles.map((tile) => (
                  <Tile key={tileId(tile)} tile={tile} width={34} height={47} />
                ))}
              </View>
            ))}
          </View>
        ) : null}
        <TileRack kind="hand" tiles={puzzle.hand} />
        <View
          testID="puzzle-claim-choices"
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            justifyContent: 'center',
            gap: 8,
            alignSelf: 'center',
            width: '100%',
            maxWidth: 610,
          }}
        >
          {puzzle.legalClaims.map((kind) => (
            <AnswerButton
              key={kind}
              testID={`puzzle-claim-${kind}`}
              label={label(kind)}
              answered={!!graded}
              picked={picked === kind}
              best={!!graded && call.kind === kind}
              onPress={() => {
                if (picked) return;
                setPicked(kind);
                if (gradeClaimChoice(puzzle, kind).isOptimal) onSolve();
              }}
            />
          ))}
        </View>
      </PuzzleTable>
      {graded ? (
        <PuzzleResult
          correct={graded.isOptimal}
          summary={`${graded.isOptimal ? t.puzzleOptimalCall : t.puzzleBestCall} ${label(call.kind)}`}
          calculatorPath={buildCalculatorPathFromHand({
            concealed: puzzle.hand,
            melds,
            rules: puzzle.rules,
          })}
          daily={daily}
          date={date}
          drill={drill}
          onNext={onNext}
          dailyStep={dailyStep}
        >
          <Text style={TYPE.body}>
            {locale === 'en'
              ? puzzle.explanation
              : reason[call.kind] +
                (call.kind === 'chi'
                  ? ` ${call.with.map((tile) => tileCode(tile, locale)).join(' + ')}`
                  : '')}
          </Text>
          {comparison ? (
            <ClaimComparisonCard
              comparison={comparison}
              chosenLabel={t.compareYourPickLabel}
              testID="puzzle-claim-compare"
            />
          ) : null}
        </PuzzleResult>
      ) : null}
    </>
  );
}
