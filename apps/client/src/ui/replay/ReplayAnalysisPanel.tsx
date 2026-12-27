import {
  analyzeDiscardDecision,
  type Claim,
  compareSeatAccuracy,
  type DiscardAnalysis,
  type Tile as MTile,
  SEATS,
  type Seat,
  sameFace,
  sortHand,
  tileId,
} from '@mahjong/game-logic';
import { type Href, useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';
import { useI18n } from '../../i18n';
import { momentText } from '../../i18n/highlights';
import { tileCode } from '../../i18n/tiles';
import { usePlayback } from '../../replay/playback';
import { buildCalculatorPathFromState } from '../calculator/calculatorHelpers';
import { Modal } from '../Modal';
import { SheetBody } from '../match/SheetBody';
import { isWideSheetViewport } from '../match/sheetLayout';
import { GLASS_SHEET } from '../match/sheetTheme';
import { formatWaitShapeBadge } from '../match/waitShapeLabels';
import { GlassButton, GoldButton } from '../menu/MenuButtons';
import { MENU, TYPE } from '../menu/theme';
import { Tile } from '../Tile';
import {
  buildReplayMatchBreakdown,
  buildReplayReview,
  extractOpeningHandEfficiency,
  findGuessableMove,
  formatAccuracy,
  GRADE_META,
  MISTAKE_TEXT,
} from './analysisHelpers';
import { ClaimComparisonCard } from './ClaimComparisonCard';
import {
  findGuessableClaimMove,
  findReplayClaimComparison,
  formatClaimActionLabel,
  gradeReplayClaimGuess,
  localizeClaimComparison,
} from './claimCompareHelpers';
import { DiscardComparisonCard } from './DiscardComparisonCard';
import { buildDiscardComparison } from './discardCompareHelpers';
import { playerName } from './events';
import { QUICKLY_GRADED } from './heatmapHelpers';
import { buildReplayHighlights } from './highlightsHelpers';
import { MatchHighlightsStrip } from './MatchHighlightsStrip';
import { PlayerReportCardView } from './PlayerReportCardView';
import { ReplayDangerCard } from './ReplayDangerCard';
import { buildReplayReportCard } from './reportCardHelpers';

interface ReplayAnalysisPanelProps {
  open: boolean;
  onClose: () => void;
}

const G = GLASS_SHEET;

/**
 * Interactive replay review sheet ("What Would You Have Done?"):
 *   - Full-hand accuracy %, grade counts (Optimal / Good / Inaccuracy / Mistake)
 *   - Clickable Key Moments & blunders that scrub straight to the frame
 *   - Interactive "Guess my move" mode that hides the actual discard on a
 *     decision frame, lets the user pick a tile from the 14-tile hand, and
 *     grades their choice against both the engine optimum and the actual play.
 */
export function ReplayAnalysisPanel({ open, onClose }: ReplayAnalysisPanelProps) {
  const {
    state,
    shownSeats,
    rawFrames,
    analysisContext: sharedAnalysisContext,
    visibleSeqs,
    cursor,
    header,
    pov,
    goto,
    pause,
  } = usePlayback();
  const router = useRouter();
  const { t, m, r, locale, terminology, claims } = useI18n();
  const { width, height } = useWindowDimensions();
  const isDesktop = isWideSheetViewport(width, height);

  const defaultSeat: Seat =
    typeof pov === 'number' ? pov : typeof header.localSeat === 'number' ? header.localSeat : 0;
  const [selectedSeat, setSelectedSeat] = useState<Seat>(defaultSeat);
  const [guessMode, setGuessMode] = useState(false);
  const [guessedTile, setGuessedTile] = useState<MTile | null>(null);
  const [guessedClaimKind, setGuessedClaimKind] = useState<Claim['kind'] | null>(null);
  const [dangerOpen, setDangerOpen] = useState(false);

  useEffect(() => {
    if (typeof pov === 'number') setSelectedSeat(pov);
  }, [pov]);

  // Clear previous guess whenever the cursor or seat changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset guess on cursor/seat navigation
  useEffect(() => {
    setGuessedTile(null);
    setGuessedClaimKind(null);
  }, [cursor, selectedSeat]);

  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (!open) setOpened(false);
  }, [open]);
  const ready = open && (opened || rawFrames.length <= QUICKLY_GRADED);
  // Single shared replay analysis context owned by PlaybackProvider: grades every recorded
  // discard/claim transition once and shares cached danger & opening-efficiency data across
  // timeline decisions, review, report card, and highlights.
  const analysisContext = ready ? sharedAnalysisContext : null;
  const allSeatsAccuracy = useMemo(
    () =>
      analysisContext
        ? compareSeatAccuracy(rawFrames, { includeClaims: true, context: analysisContext })
        : [],
    [analysisContext, rawFrames],
  );
  const review = useMemo(
    () =>
      analysisContext
        ? buildReplayReview(rawFrames, selectedSeat, visibleSeqs, analysisContext)
        : null,
    [analysisContext, rawFrames, selectedSeat, visibleSeqs],
  );
  // Only seats whose hand the replay shows are graded.
  const selectedAccuracy = allSeatsAccuracy.find((entry) => entry.seat === selectedSeat);
  const openingEfficiency = useMemo(
    () =>
      analysisContext
        ? extractOpeningHandEfficiency(rawFrames, selectedSeat, analysisContext)
        : null,
    [analysisContext, rawFrames, selectedSeat],
  );
  const matchBreakdown = useMemo(
    () =>
      analysisContext
        ? buildReplayMatchBreakdown(rawFrames, selectedSeat, visibleSeqs, analysisContext)
        : null,
    [analysisContext, rawFrames, selectedSeat, visibleSeqs],
  );
  const reportCard = useMemo(
    () =>
      analysisContext ? buildReplayReportCard(rawFrames, selectedSeat, analysisContext) : null,
    [analysisContext, rawFrames, selectedSeat],
  );
  const highlights = useMemo(
    () =>
      analysisContext
        ? buildReplayHighlights(rawFrames, visibleSeqs, {
            ...(typeof pov === 'number' ? { povSeat: pov } : {}),
            nameFor: (seat) => playerName(header, seat),
            context: analysisContext,
          })
        : [],
    [analysisContext, rawFrames, visibleSeqs, pov, header],
  );

  const frameMove = useMemo(
    () =>
      analysisContext
        ? findGuessableMove(rawFrames, visibleSeqs, cursor, selectedSeat, analysisContext)
        : null,
    [analysisContext, rawFrames, visibleSeqs, cursor, selectedSeat],
  );
  const guessMove = guessMode ? frameMove : null;

  const guessGrade: DiscardAnalysis | null = useMemo(() => {
    if (!guessMove || !guessedTile) return null;
    try {
      return analyzeDiscardDecision(guessMove.preState, guessMove.seat, guessedTile);
    } catch {
      return null;
    }
  }, [guessMove, guessedTile]);

  const guessComparison = useMemo(() => {
    if (!guessMove || !guessGrade) return null;
    if (guessGrade.grade !== 'inaccuracy' && guessGrade.grade !== 'mistake') return null;
    return buildDiscardComparison(
      guessMove.preState,
      guessMove.seat,
      guessGrade.bestScore.tile,
      guessGrade.actualDiscard,
    );
  }, [guessMove, guessGrade]);

  const actualMoveComparison = useMemo(() => {
    if (!frameMove || guessMode) return null;
    const g = frameMove.actualAnalysis.grade;
    if (g !== 'inaccuracy' && g !== 'mistake') return null;
    return buildDiscardComparison(
      frameMove.preState,
      frameMove.seat,
      frameMove.actualAnalysis.bestScore.tile,
      frameMove.actualDiscard,
    );
  }, [frameMove, guessMode]);

  const actualClaimComparison = useMemo(() => {
    if (!review || guessMode) return null;
    return findReplayClaimComparison(
      rawFrames,
      visibleSeqs,
      cursor,
      selectedSeat,
      review.trajectory.claimDecisions,
    );
  }, [review, guessMode, rawFrames, visibleSeqs, cursor, selectedSeat]);

  const guessClaimMove = useMemo(() => {
    if (!review || !guessMode || frameMove) return null;
    return findGuessableClaimMove(
      rawFrames,
      visibleSeqs,
      cursor,
      selectedSeat,
      review.trajectory.claimDecisions,
    );
  }, [review, guessMode, frameMove, rawFrames, visibleSeqs, cursor, selectedSeat]);

  const guessClaimResult = useMemo(() => {
    if (!guessClaimMove || !guessedClaimKind) return null;
    return gradeReplayClaimGuess(guessClaimMove, guessedClaimKind);
  }, [guessClaimMove, guessedClaimKind]);

  const jumpToCursor = (targetCursor: number, closeSheet = false) => {
    pause();
    goto(targetCursor);
    if (closeSheet) onClose();
  };

  const canOpenInCalculator =
    state !== null &&
    shownSeats.includes(selectedSeat) &&
    (state.hands[selectedSeat].length > 0 || state.melds[selectedSeat].length > 0);

  const openSelectedHandInCalculator = () => {
    if (!state || !canOpenInCalculator) return;
    pause();
    onClose();
    router.push(buildCalculatorPathFromState(state, selectedSeat) as Href);
  };

  const jumpNextDecision = () => {
    if (!review) return;
    // Jump to the frame right BEFORE the next discard decision so the user sees the 14-tile hand.
    const next = review.decisionCursors.find((d) => Math.max(0, d.visibleCursor - 1) > cursor);
    const fallback = review.decisionCursors[0];
    const picked = next ?? fallback;
    if (picked) {
      jumpToCursor(Math.max(0, picked.visibleCursor - 1), false);
    }
  };

  return (
    <Modal
      open={open}
      title={t.replayReview}
      onClose={onClose}
      onOpened={() => setOpened(true)}
      variant="glass"
      placement={isDesktop ? 'right' : 'bottom'}
      maxWidth={isDesktop ? 460 : 620}
    >
      <SheetBody
        theme="glass"
        testID="replay-analysis-panel"
        contentContainerStyle={{
          padding: isDesktop ? 18 : 14,
          paddingBottom: 28,
          gap: 16,
        }}
      >
        {/* Seat picker + Open in Calculator */}
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <View
            accessibilityRole="radiogroup"
            accessibilityLabel={r.selectPlayer}
            style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}
          >
            {SEATS.map((seat) => {
              const active = selectedSeat === seat;
              const name = playerName(header, seat);
              return (
                <Pressable
                  key={seat}
                  onPress={() => setSelectedSeat(seat)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: active, checked: active }}
                  aria-checked={active}
                  style={{
                    minHeight: 36,
                    justifyContent: 'center',
                    paddingHorizontal: 10,
                    borderRadius: 9,
                    borderWidth: 1,
                    borderColor: active ? MENU.goldEdge : G.hairline,
                    backgroundColor: active ? MENU.goldTint : G.surface,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: active ? '800' : '600',
                      color: active ? MENU.goldHi : G.text2,
                    }}
                  >
                    {name}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {canOpenInCalculator ? (
            <GlassButton
              size="sm"
              testID="open-in-calculator"
              onPress={openSelectedHandInCalculator}
            >
              {t.openInCalculator}
            </GlassButton>
          ) : null}
        </View>

        {review ? (
          <>
            {/* Accuracy summary */}
            <View
              style={{
                padding: 14,
                borderRadius: 12,
                backgroundColor: G.surface,
                borderWidth: 1,
                borderColor: G.hairline,
                gap: 10,
              }}
            >
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'baseline',
                  justifyContent: 'space-between',
                }}
              >
                <Text style={TYPE.label}>{t.reviewAccuracy}</Text>
                <Text
                  testID="replay-accuracy-pct"
                  style={[TYPE.mono, { fontSize: 22, fontWeight: '800', color: MENU.goldHi }]}
                >
                  {formatAccuracy(selectedAccuracy)}
                </Text>
              </View>
              <Text style={[TYPE.small, { color: G.text2 }]}>
                {selectedAccuracy
                  ? r.analyzed(
                      review.trajectory.decisions.length,
                      review.trajectory.claimDecisions.length,
                    )
                  : t.reviewHandHidden}
              </Text>
              {selectedAccuracy ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {(['optimal', 'good', 'inaccuracy', 'mistake'] as const).map((g) => {
                    const meta = GRADE_META[g];
                    return (
                      <View
                        key={g}
                        style={{
                          paddingHorizontal: 8,
                          paddingVertical: 4,
                          borderRadius: 8,
                          backgroundColor: meta.bg,
                          borderWidth: 1,
                          borderColor: meta.border,
                        }}
                      >
                        <Text style={{ fontSize: 11, fontWeight: '800', color: meta.color }}>
                          {m.labelled(r.grade[g], review.trajectory.counts[g])}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              ) : null}

              {openingEfficiency ? (
                <View
                  testID="replay-hand-efficiency"
                  style={{
                    marginTop: 2,
                    paddingTop: 10,
                    borderTopWidth: 1,
                    borderTopColor: G.hairline,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 8,
                  }}
                >
                  <View style={{ gap: 2 }}>
                    <Text style={TYPE.label}>{t.reviewOpeningEfficiency}</Text>
                    <Text style={[TYPE.small, { color: G.text }]}>
                      {openingEfficiency.optimalDrawsToTenpai === 0
                        ? t.reviewAlreadyTenpai
                        : openingEfficiency.optimalDrawsToTenpai !== null
                          ? `${openingEfficiency.optimalDrawsToTenpai} ${t.reviewDrawsToTenpai}`
                          : openingEfficiency.winTurn !== null
                            ? `${openingEfficiency.winTurn} ${t.reviewWinInDraws}`
                            : t.reviewTenpaiUnreached +
                              m.note(r.shanten(openingEfficiency.finalShanten))}
                    </Text>
                  </View>
                  {openingEfficiency.finalWaitShape ? (
                    <View
                      testID="replay-efficiency-wait-shape"
                      style={{
                        paddingHorizontal: 8,
                        paddingVertical: 4,
                        borderRadius: 8,
                        backgroundColor: MENU.goldTint,
                        borderWidth: 1,
                        borderColor: MENU.goldEdge,
                      }}
                    >
                      <Text style={{ fontSize: 11, fontWeight: '800', color: MENU.goldHi }}>
                        {formatWaitShapeBadge(openingEfficiency.finalWaitShape.kind, locale)}
                      </Text>
                    </View>
                  ) : null}
                </View>
              ) : null}
            </View>

            {/* 4-Pillar Match Report Card & Drill Recommender */}
            {reportCard ? (
              <PlayerReportCardView
                card={reportCard}
                testID="replay-report-card"
                onPracticeDrill={(drill) => {
                  pause();
                  onClose();
                  router.push(`/puzzle?drill=${encodeURIComponent(drill)}` as Href);
                }}
              />
            ) : null}

            {/* Jumpable Match Highlights Strip */}
            <MatchHighlightsStrip
              highlights={highlights}
              nameFor={(seat) => playerName(header, seat)}
              onJump={(targetCursor) => jumpToCursor(targetCursor, !isDesktop)}
              testID="replay-highlights-strip"
            />

            {/* Interactive "What Would You Have Done?" practice toggle */}
            {selectedAccuracy ? (
              <View
                style={{
                  padding: 14,
                  borderRadius: 12,
                  backgroundColor: guessMode ? 'rgba(216,168,90,0.09)' : G.surface,
                  borderWidth: 1,
                  borderColor: guessMode ? MENU.goldEdge : G.hairline,
                  gap: 10,
                }}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 13, fontWeight: '800', color: G.text }}>
                      {t.guessMyMove}
                    </Text>
                    <Text style={[TYPE.small, { color: G.text2 }]}>{t.reviewGuessHint}</Text>
                  </View>
                  <GlassButton
                    size="sm"
                    testID="toggle-guess-mode"
                    onPress={() => {
                      setGuessMode((v) => !v);
                      setGuessedTile(null);
                      setGuessedClaimKind(null);
                    }}
                  >
                    {guessMode ? t.reviewHide : t.reviewPractice}
                  </GlassButton>
                </View>

                {guessMode ? (
                  guessMove ? (
                    <View style={{ gap: 10 }}>
                      <Text style={[TYPE.small, { color: MENU.goldHi }]}>
                        {guessedTile ? r.decisionGraded : r.guessDiscard(cursor + 1)}
                      </Text>
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
                        {sortHand(guessMove.preState.hands[guessMove.seat]).map((tile) => {
                          const isGuessed = guessedTile !== null && sameFace(guessedTile, tile);
                          const isBest =
                            guessedTile !== null &&
                            guessMove.actualAnalysis.bestDiscards.some((b) => sameFace(b, tile));
                          return (
                            <Pressable
                              key={tileId(tile)}
                              disabled={guessedTile !== null}
                              onPress={() => setGuessedTile(tile)}
                              accessibilityRole="button"
                              accessibilityLabel={r.guessTile(tileCode(tile, locale))}
                              style={{
                                padding: 1,
                                borderRadius: 6,
                                borderWidth: 2,
                                borderColor: isBest
                                  ? '#6dd19c'
                                  : isGuessed
                                    ? MENU.goldHi
                                    : 'transparent',
                              }}
                            >
                              <Tile tile={tile} width={30} height={42} />
                            </Pressable>
                          );
                        })}
                      </View>

                      {guessGrade ? (
                        <View
                          style={{
                            padding: 10,
                            borderRadius: 10,
                            backgroundColor: GRADE_META[guessGrade.grade].bg,
                            borderWidth: 1,
                            borderColor: GRADE_META[guessGrade.grade].border,
                            gap: 6,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 13,
                              fontWeight: '800',
                              color: GRADE_META[guessGrade.grade].color,
                            }}
                          >
                            {r.yourPick(
                              tileCode(guessGrade.actualDiscard, locale),
                              r.grade[guessGrade.grade],
                            ) +
                              r.shantenAndLive(
                                guessGrade.actualScore.shanten,
                                guessGrade.actualScore.ukeire,
                              )}
                          </Text>
                          <Text style={[TYPE.small, { color: G.text }]}>
                            {r.actualPlay(
                              tileCode(guessMove.actualDiscard, locale),
                              r.grade[guessMove.actualAnalysis.grade],
                              guessMove.actualAnalysis.bestDiscards
                                .map((tile) => tileCode(tile, locale))
                                .join(' / '),
                            ) + r.live(guessMove.actualAnalysis.bestScore.ukeire)}
                          </Text>
                          {guessComparison ? (
                            <DiscardComparisonCard
                              comparison={guessComparison}
                              chosenLabel={t.compareYourPickLabel}
                              testID="replay-discard-compare"
                            />
                          ) : null}
                          <View style={{ flexDirection: 'row', gap: 8, marginTop: 2 }}>
                            <GoldButton size="sm" onPress={jumpNextDecision}>
                              {t.reviewNextDecision}
                            </GoldButton>
                          </View>
                        </View>
                      ) : null}
                    </View>
                  ) : guessClaimMove ? (
                    <View style={{ gap: 10 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <Tile tile={guessClaimMove.discardedTile} width={28} height={38} />
                        <Text style={[TYPE.small, { color: MENU.goldHi, flex: 1 }]}>
                          {guessedClaimKind
                            ? r.claimGraded
                            : r.guessClaim(
                                cursor + 1,
                                tileCode(guessClaimMove.discardedTile, locale),
                              )}
                        </Text>
                      </View>
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                        {guessClaimMove.legalClaims.map((kind) => {
                          const call = formatClaimActionLabel(
                            { kind } as Claim,
                            locale,
                            terminology,
                          );
                          const picked = guessedClaimKind === kind;
                          const isBest =
                            guessedClaimKind !== null &&
                            guessClaimMove.actualAnalysis.bestClaim.kind === kind;
                          return (
                            <Pressable
                              key={kind}
                              disabled={guessedClaimKind !== null}
                              onPress={() => setGuessedClaimKind(kind)}
                              accessibilityRole="button"
                              accessibilityLabel={r.guessCall(kind, call)}
                              style={{
                                paddingHorizontal: 12,
                                paddingVertical: 7,
                                borderRadius: 9,
                                borderWidth: 1.5,
                                borderColor: isBest ? '#6dd19c' : picked ? '#eb8f80' : G.hairline,
                                backgroundColor: isBest
                                  ? 'rgba(58,160,102,0.2)'
                                  : picked
                                    ? 'rgba(177,77,58,0.2)'
                                    : G.surface,
                              }}
                            >
                              <Text
                                style={{
                                  fontSize: 12,
                                  fontWeight: '800',
                                  color: isBest ? '#6dd19c' : picked ? MISTAKE_TEXT : G.text,
                                }}
                              >
                                {call}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                      {guessClaimResult ? (
                        <View
                          style={{
                            padding: 10,
                            borderRadius: 10,
                            backgroundColor: GRADE_META[guessClaimResult.analysis.grade].bg,
                            borderWidth: 1,
                            borderColor: GRADE_META[guessClaimResult.analysis.grade].border,
                            gap: 6,
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 13,
                              fontWeight: '800',
                              color: GRADE_META[guessClaimResult.analysis.grade].color,
                            }}
                          >
                            {r.yourPick(
                              formatClaimActionLabel(
                                guessClaimResult.analysis.actualClaim,
                                locale,
                                terminology,
                              ),
                              r.grade[guessClaimResult.analysis.grade],
                            )}
                          </Text>
                          <Text style={[TYPE.small, { color: G.text }]}>
                            {r.actualPlay(
                              formatClaimActionLabel(
                                guessClaimMove.actualAnalysis.actualClaim,
                                locale,
                                terminology,
                              ),
                              r.grade[guessClaimMove.actualAnalysis.grade],
                              formatClaimActionLabel(
                                guessClaimMove.actualAnalysis.bestClaim,
                                locale,
                                terminology,
                              ),
                            )}
                          </Text>
                          {guessClaimResult.comparison ? (
                            <ClaimComparisonCard
                              comparison={localizeClaimComparison(
                                guessClaimResult.comparison,
                                locale,
                                terminology,
                              )}
                              chosenLabel={t.compareYourPickLabel}
                              testID="replay-claim-compare"
                            />
                          ) : null}
                        </View>
                      ) : null}
                    </View>
                  ) : (
                    <View style={{ gap: 8 }}>
                      <Text style={[TYPE.small, { color: G.text2 }]}>{r.noDecision}</Text>
                      <GoldButton size="sm" onPress={jumpNextDecision}>
                        {t.reviewJumpToNextDecision}
                      </GoldButton>
                    </View>
                  )
                ) : (
                  <>
                    {actualMoveComparison ? (
                      <DiscardComparisonCard
                        comparison={actualMoveComparison}
                        chosenLabel={t.compareActualPlayLabel}
                        testID="replay-discard-compare"
                      />
                    ) : null}
                    {actualClaimComparison ? (
                      <ClaimComparisonCard
                        comparison={localizeClaimComparison(
                          actualClaimComparison.report,
                          locale,
                          terminology,
                        )}
                        chosenLabel={t.compareActualPlayLabel}
                        testID="replay-claim-compare"
                      />
                    ) : null}
                  </>
                )}
              </View>
            ) : null}

            {/* Multi-hand Match Breakdown (shown when replay spans >= 2 hands) */}
            {matchBreakdown && matchBreakdown.summary.hands.length >= 2 ? (
              <View
                testID="replay-match-breakdown"
                style={{
                  padding: 14,
                  borderRadius: 12,
                  backgroundColor: G.surface,
                  borderWidth: 1,
                  borderColor: G.hairline,
                  gap: 10,
                }}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'baseline',
                    justifyContent: 'space-between',
                    gap: 8,
                    flexWrap: 'wrap',
                  }}
                >
                  <Text style={TYPE.label}>{t.reviewMatchBreakdown}</Text>
                  <Text
                    style={[TYPE.mono, { fontSize: 13, fontWeight: '800', color: MENU.goldHi }]}
                  >
                    {`${t.reviewOverall} ${matchBreakdown.summary.overallAccuracyPct}% · ${r.mistakes(matchBreakdown.summary.totalBlunders)}`}
                  </Text>
                </View>

                {matchBreakdown.summary.avgOptimalDrawsToTenpai !== null ? (
                  <Text style={[TYPE.small, { color: G.text2 }]}>
                    {m.labelled(
                      t.reviewAvgEfficiency,
                      matchBreakdown.summary.avgOptimalDrawsToTenpai,
                    )}
                  </Text>
                ) : null}

                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {matchBreakdown.summary.hands.map((hand, idx) => {
                    const startCursor = matchBreakdown.handStartCursors[idx] ?? 0;
                    const handLabel = r.hand(hand.handIndex + 1);
                    return (
                      <Pressable
                        key={hand.handIndex}
                        onPress={() => jumpToCursor(startCursor, !isDesktop)}
                        accessibilityRole="button"
                        style={({ pressed }) => ({
                          minHeight: 36,
                          justifyContent: 'center',
                          paddingHorizontal: 9,
                          borderRadius: 9,
                          backgroundColor: pressed ? G.surfaceHi : 'rgba(255,255,255,0.05)',
                          borderWidth: 1,
                          borderColor:
                            hand.blunders === 0 ? 'rgba(109,209,156,0.4)' : MENU.goldEdge,
                        })}
                      >
                        <Text style={{ fontSize: 11, fontWeight: '800', color: G.text }}>
                          {`${handLabel} · ${formatAccuracy(hand)}`}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                {matchBreakdown.biggestTurningPoint ? (
                  <Pressable
                    testID="replay-biggest-turning-point"
                    onPress={() =>
                      jumpToCursor(matchBreakdown.biggestTurningPoint!.visibleCursor, !isDesktop)
                    }
                    accessibilityRole="button"
                    style={({ pressed }) => ({
                      padding: 10,
                      borderRadius: 10,
                      backgroundColor: pressed ? G.surfaceHi : 'rgba(177,77,58,0.14)',
                      borderWidth: 1,
                      borderColor: GRADE_META[matchBreakdown.biggestTurningPoint!.grade].border,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                    })}
                  >
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text
                        style={{
                          fontSize: 11,
                          fontWeight: '800',
                          color: GRADE_META[matchBreakdown.biggestTurningPoint.grade].color,
                        }}
                      >
                        {`${t.reviewBiggestTurningPoint} · ${r.hand(matchBreakdown.biggestTurningPoint.handIndex + 1)}`}
                      </Text>
                      <Text style={[TYPE.small, { color: G.text }]}>
                        {momentText(matchBreakdown.biggestTurningPoint, locale, claims)}
                      </Text>
                    </View>
                    <Text style={{ fontSize: 12, fontWeight: '800', color: MENU.goldHi }}>
                      {t.reviewJump}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}

            {/* Per-frame Discard Danger Heatmap toggle */}
            <View style={{ gap: 8 }}>
              <Pressable
                onPress={() => setDangerOpen((v) => !v)}
                testID="analysis-toggle-danger"
                accessibilityRole="switch"
                accessibilityState={{ checked: dangerOpen }}
                aria-checked={dangerOpen}
                accessibilityLabel={t.replayDangerMap}
                style={({ pressed }) => ({
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  borderRadius: 12,
                  backgroundColor: dangerOpen ? MENU.goldTint : pressed ? G.surfaceHi : G.surface,
                  borderWidth: 1,
                  borderColor: dangerOpen ? MENU.goldEdge : G.hairline,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                })}
              >
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: '800',
                    color: dangerOpen ? MENU.goldHi : G.text,
                  }}
                >
                  {t.replayDangerMap}
                </Text>
                <Text
                  style={[
                    TYPE.mono,
                    {
                      fontSize: 11,
                      fontWeight: '800',
                      color: dangerOpen ? MENU.goldHi : G.text2,
                    },
                  ]}
                >
                  {dangerOpen ? m.on : m.off}
                </Text>
              </Pressable>
              {dangerOpen ? (
                <ReplayDangerCard
                  state={state}
                  viewerSeat={selectedSeat}
                  handShown={shownSeats.includes(selectedSeat)}
                  header={header}
                  theme="glass"
                  compact
                  testID="replay-analysis-danger"
                />
              ) : null}
            </View>

            {/* All seats accuracy comparison */}
            {allSeatsAccuracy.length > 0 ? (
              <View style={{ gap: 8 }} testID="replay-all-seats-accuracy">
                <Text style={TYPE.label}>{t.reviewAllSeats}</Text>
                <View style={{ gap: 6 }}>
                  {SEATS.map((seat) => {
                    const entry = allSeatsAccuracy.find((e) => e.seat === seat);
                    const name = playerName(header, seat);
                    const isSelected = seat === selectedSeat;
                    return (
                      <Pressable
                        key={seat}
                        onPress={() => setSelectedSeat(seat)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: isSelected }}
                        aria-pressed={isSelected}
                        style={({ pressed }) => ({
                          paddingHorizontal: 10,
                          paddingVertical: 8,
                          borderRadius: 10,
                          backgroundColor: isSelected
                            ? MENU.goldTint
                            : pressed
                              ? G.surfaceHi
                              : G.surface,
                          borderWidth: 1,
                          borderColor: isSelected ? MENU.goldEdge : G.hairline,
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                        })}
                      >
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text style={{ fontSize: 12, fontWeight: '800', color: G.text }}>
                            {name}
                          </Text>
                          <Text style={[TYPE.small, { color: G.text2 }]}>
                            {entry
                              ? r.seatTally(entry.optimal, entry.blunders, entry.decisions)
                              : t.reviewHandHidden}
                          </Text>
                        </View>
                        <Text
                          style={[
                            TYPE.mono,
                            {
                              fontSize: 14,
                              fontWeight: '800',
                              color: entry && entry.accuracyPct >= 80 ? '#6dd19c' : MENU.goldHi,
                            },
                          ]}
                        >
                          {formatAccuracy(entry)}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}

            {/* Key turning points */}
            {selectedAccuracy ? (
              <View style={{ gap: 8 }}>
                <Text style={TYPE.label}>{t.reviewKeyMoments}</Text>
                {review.keyMoments.length === 0 ? (
                  <Text style={[TYPE.small, { color: G.text2 }]}>{t.reviewNoMistakes}</Text>
                ) : (
                  review.keyMoments.map((km, idx) => {
                    const meta = GRADE_META[km.grade];
                    return (
                      <Pressable
                        // biome-ignore lint/suspicious/noArrayIndexKey: key moments list is static per review and may share seq
                        key={`${km.seq}-${idx}`}
                        onPress={() => jumpToCursor(km.visibleCursor, !isDesktop)}
                        accessibilityRole="button"
                        style={({ pressed }) => ({
                          padding: 10,
                          borderRadius: 10,
                          backgroundColor: pressed ? G.surfaceHi : G.surface,
                          borderWidth: 1,
                          borderColor: meta.border,
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 10,
                        })}
                      >
                        <View style={{ flex: 1, gap: 2 }}>
                          <Text style={{ fontSize: 12, fontWeight: '800', color: meta.color }}>
                            {r.gradeAtFrame(r.grade[km.grade], km.visibleCursor + 1)}
                          </Text>
                          <Text style={[TYPE.small, { color: G.text }]}>
                            {momentText(km, locale, claims)}
                          </Text>
                        </View>
                        <Text style={{ fontSize: 12, fontWeight: '800', color: MENU.goldHi }}>
                          {t.reviewJump}
                        </Text>
                      </Pressable>
                    );
                  })
                )}
              </View>
            ) : null}
          </>
        ) : (
          // As tall as the screen, so that the sheet doesn't grow when the figures arrive.
          <View style={{ minHeight: height }}>
            <Text style={[TYPE.small, { color: G.text2 }]}>{r.reviewing}</Text>
          </View>
        )}
      </SheetBody>
    </Modal>
  );
}
