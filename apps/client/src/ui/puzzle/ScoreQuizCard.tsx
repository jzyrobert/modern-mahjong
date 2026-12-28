import { type Tile as MTile, type PatternQuiz, sameTile, tileId } from '@mahjong/game-logic';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useI18n } from '../../i18n';
import { patternLabel } from '../../i18n/patterns';
import { formatDecomposedGroupLabel } from '../calculator/calculatorHelpers';
import { faanLimitNote } from '../faanLimit';
import { MENU, TYPE } from '../menu/theme';
import { resolveScoreRuleTooltip } from '../scoreRuleTooltip';
import { Tile } from '../Tile';
import { type ChallengeActions, PuzzleResult } from './PuzzleResult';
import { AnswerButton, PuzzleTable } from './PuzzleTable';
import {
  buildScoreQuizCalculatorPath,
  buildScoreQuizContextBadges,
  gradeScoreQuizChoice,
} from './scoreQuizHelpers';
import { usePuzzleLayout } from './usePuzzleLayout';

export function ScoreQuizCard({
  quiz,
  daily,
  onSolve,
  onNext,
  dailyStep,
}: ChallengeActions & { quiz: PatternQuiz }) {
  const { t, m, locale } = useI18n();
  const [pickedFaan, setPicked] = useState<number | null>(null);
  const [expandedRuleKey, setExpandedRuleKey] = useState<string | null>(null);
  const answered = pickedFaan !== null;
  const graded = answered ? gradeScoreQuizChoice(quiz, pickedFaan) : null;
  const limitNote = faanLimitNote(quiz.correctFaan, quiz.breakdown, locale);
  const badges = buildScoreQuizContextBadges(quiz, locale);
  if (quiz.lastTile) badges.push(`${t.puzzleWall} · 0`);
  const { tableWidth: width } = usePuzzleLayout();
  const qTileW = width < 390 ? 27 : width < 560 ? 30 : 40;
  const qTileH = Math.round((qTileW * 50) / 36);
  const renderTile = (tile: MTile) => {
    const isWin = sameTile(tile, quiz.winningTile);
    if (isWin) {
      return (
        <View
          key={tileId(tile)}
          testID="score-quiz-winning-tile"
          style={{
            padding: 2,
            borderRadius: 6,
            borderWidth: 2,
            borderColor: MENU.goldHi,
            backgroundColor: MENU.goldTint,
            boxShadow: '0px 3px 10px rgba(216,168,90,0.44)',
          }}
        >
          <Tile tile={tile} width={qTileW} height={qTileH} />
        </View>
      );
    }
    return <Tile key={tileId(tile)} tile={tile} width={qTileW} height={qTileH} />;
  };
  return (
    <>
      <PuzzleTable
        meta={quiz}
        score
        title={t.puzzleScoreQuizTitle}
        subtitle={t.puzzleScoreQuizSubtitle}
        badges={badges}
      >
        {/* Decomposed winning hand */}
        <View
          testID="score-quiz-hand"
          style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}
        >
          {quiz.decomposition.kind === 'standard' ? (
            <>
              {quiz.decomposition.groups.map((group) => (
                <View
                  key={group.tiles.map(tileId).join('-')}
                  style={{
                    paddingHorizontal: width < 560 ? 5 : 8,
                    paddingVertical: 5,
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: group.open || group.concealedGang ? MENU.goldEdge : MENU.hairline,
                    backgroundColor: group.open || group.concealedGang ? MENU.goldTint : MENU.fill,
                    gap: 3,
                    alignItems: 'center',
                  }}
                >
                  <Text
                    style={{ ...TYPE.small, fontSize: 11, fontWeight: '700', color: MENU.text }}
                  >
                    {formatDecomposedGroupLabel(group, locale)}
                  </Text>
                  <View style={{ flexDirection: 'row', gap: 2, alignItems: 'center' }}>
                    {group.tiles.map(renderTile)}
                  </View>
                </View>
              ))}
              <View
                style={{
                  paddingHorizontal: width < 560 ? 5 : 8,
                  paddingVertical: 5,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: MENU.goldEdge,
                  backgroundColor: MENU.goldTint,
                  gap: 3,
                  alignItems: 'center',
                }}
              >
                <Text style={{ ...TYPE.small, fontSize: 11, fontWeight: '700', color: '#ffdfa0' }}>
                  {t.calcGroupPair}
                </Text>
                <View style={{ flexDirection: 'row', gap: 2, alignItems: 'center' }}>
                  {quiz.decomposition.pair.map(renderTile)}
                </View>
              </View>
            </>
          ) : quiz.decomposition.kind === 'seven-pairs' ? (
            quiz.decomposition.pairs.map((pair) => (
              <View
                key={pair.map(tileId).join('-')}
                style={{
                  paddingHorizontal: 6,
                  paddingVertical: 5,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: MENU.hairline,
                  backgroundColor: MENU.fill,
                  flexDirection: 'row',
                  gap: 2,
                  alignItems: 'center',
                }}
              >
                {pair.map(renderTile)}
              </View>
            ))
          ) : (
            <>
              <View
                style={{
                  paddingHorizontal: width < 560 ? 5 : 8,
                  paddingVertical: 5,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: MENU.hairline,
                  backgroundColor: MENU.fill,
                  flexDirection: 'row',
                  maxWidth: '100%',
                  flexWrap: 'wrap',
                  gap: 2,
                  alignItems: 'center',
                }}
              >
                {quiz.decomposition.singles.map(renderTile)}
              </View>
              <View
                style={{
                  paddingHorizontal: width < 560 ? 5 : 8,
                  paddingVertical: 5,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: MENU.goldEdge,
                  backgroundColor: MENU.goldTint,
                  flexDirection: 'row',
                  gap: 2,
                  alignItems: 'center',
                }}
              >
                {quiz.decomposition.pair.map(renderTile)}
              </View>
            </>
          )}
        </View>

        {/* 4 faan choice buttons */}
        <View
          testID="score-quiz-choices"
          style={{
            width: '100%',
            alignSelf: 'center',
            maxWidth: width < 520 ? 330 : 540,
            flexDirection: 'row',
            flexWrap: 'wrap',
            gap: 8,
            justifyContent: 'center',
          }}
        >
          {quiz.choices.map((faan) => (
            <AnswerButton
              key={faan}
              score={faan}
              label={`${faan} ${t.tenpaiFaanUnit}`}
              testID={`score-quiz-choice-${faan}`}
              answered={answered}
              picked={pickedFaan === faan}
              best={answered && quiz.correctFaan === faan}
              onPress={() => {
                if (answered) return;
                setPicked(faan);
                if (gradeScoreQuizChoice(quiz, faan).isCorrect) onSolve();
              }}
            />
          ))}
        </View>
      </PuzzleTable>
      {graded ? (
        <PuzzleResult
          correct={graded.isCorrect}
          close={Math.abs(graded.pickedFaan - quiz.correctFaan) === 1}
          summary={`${graded.isCorrect ? t.puzzleScoreQuizCorrect : t.puzzleScoreQuizWrongPrefix} ${quiz.correctFaan} ${t.tenpaiFaanUnit}${limitNote ? m.note(limitNote) : ''}`}
          daily={daily}
          calculatorPath={buildScoreQuizCalculatorPath(quiz)}
          onNext={onNext}
          dailyStep={dailyStep}
        >
          <View style={{ gap: 6 }}>
            {quiz.breakdown.map((entry, idx) => {
              const entryKey = `${entry.name}-${idx}`;
              const tooltip = resolveScoreRuleTooltip(entry.name, locale);
              const expanded = tooltip !== null && expandedRuleKey === entryKey;
              return (
                <View
                  key={entryKey}
                  style={{
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: expanded ? MENU.goldEdge : MENU.hairline,
                    backgroundColor: MENU.fill,
                    overflow: 'hidden',
                  }}
                >
                  <Pressable
                    testID={`score-quiz-entry-${entry.name}`}
                    accessibilityRole="button"
                    accessibilityState={{ expanded }}
                    aria-expanded={expanded}
                    disabled={!tooltip}
                    onPress={() =>
                      setExpandedRuleKey((prev) => (prev === entryKey ? null : entryKey))
                    }
                    style={({ pressed }) => ({
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      paddingHorizontal: 12,
                      paddingVertical: 8,
                      backgroundColor: pressed && tooltip ? MENU.fillHi : 'transparent',
                    })}
                  >
                    <Text style={{ flex: 1, fontSize: 13, fontWeight: '700', color: MENU.text }}>
                      {patternLabel(entry, locale)}
                    </Text>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Text style={[TYPE.mono, { fontWeight: '800', color: MENU.goldHi }]}>
                        {`+${entry.faan} ${t.tenpaiFaanUnit}`}
                      </Text>
                      {tooltip ? (
                        <Text style={{ fontSize: 11, fontWeight: '800', color: MENU.text3 }}>
                          {expanded ? '▴' : '▾'}
                        </Text>
                      ) : null}
                    </View>
                  </Pressable>
                  {expanded && tooltip ? (
                    <View
                      testID="score-entry-explanation"
                      style={{
                        paddingHorizontal: 12,
                        paddingBottom: 9,
                        paddingTop: 4,
                        borderTopWidth: 1,
                        borderTopColor: MENU.hairlineSoft,
                        gap: 3,
                      }}
                    >
                      <Text style={[TYPE.label, { fontSize: 10, color: MENU.goldHi }]}>
                        {tooltip.categoryLabel}
                      </Text>
                      <Text style={[TYPE.small, { color: MENU.text2, lineHeight: 17 }]}>
                        {tooltip.summary}
                      </Text>
                    </View>
                  ) : null}
                </View>
              );
            })}
          </View>
        </PuzzleResult>
      ) : null}
    </>
  );
}
