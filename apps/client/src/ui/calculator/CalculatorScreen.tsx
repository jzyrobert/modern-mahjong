import {
  FAAN_OPTIONS,
  type HandStructureBreakdown,
  type HandUpgradeSuggestion,
  type Tile as MTile,
  type Meld,
  type WinningHandDecomposition,
  faceKey,
  formatHandNotation,
  tileId,
} from '@mahjong/game-logic';
import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useI18n } from '../../i18n';
import { patternLabel, patternName } from '../../i18n/patterns';
import { tileCode, tileName } from '../../i18n/tiles';
import { Main } from '../Main';
import { Tile } from '../Tile';
import { faanLimitNote } from '../faanLimit';
import { formatYakuTargets } from '../match/coachingHelpers';
import { formatTenpaiGradeBadge, getTenpaiGradePalette } from '../match/tenpaiPreviewHelpers';
import { formatWaitShapeBadge } from '../match/waitShapeLabels';
import { GlassCard } from '../menu/GlassCard';
import { LobbyBackdrop } from '../menu/LobbyBackdrop';
import { GlassButton, Pill } from '../menu/MenuButtons';
import { ChevronLeftIcon } from '../menu/icons';
import { MENU, TYPE, heading } from '../menu/theme';
import { resolveScoreRuleTooltip } from '../scoreRuleTooltip';
import { useBackButton } from '../useGoBack';
import {
  CALCULATOR_PALETTE_GROUPS,
  CALCULATOR_PRESETS,
  CALCULATOR_WINDS,
  type CalculatorContext,
  OPENING_WINS,
  appendTileToHand,
  applyHandUpgradeSwap,
  buildCalculatorShareUrl,
  calculatorFaanCapOptions,
  countTileFaceCopies,
  dropImpossibleOpeningWin,
  effectiveHandTileCount,
  evaluateCalculatorNotation,
  formatCalculatorWind,
  formatDecomposedGroupLabel,
  formatNotationError,
  formatRemoveMeldLabel,
  formatTaatsuKindLabel,
  parseCalculatorSearchParams,
  removeConcealedTileAt,
  removeMeldAt,
  simulateCalculatorDiscard,
  withKongReplacement,
  withLastTile,
  withOpeningWin,
  withRobbingKong,
  withSelfDraw,
} from './calculatorHelpers';

const EMPTY_TILES: readonly MTile[] = [];
const EMPTY_MELDS: readonly Meld[] = [];

/**
 * `/calculator` — Interactive Hong Kong Mahjong Hand Calculator & Scoring Sandbox.
 *
 * Uses `parseHandNotation`, `formatHandNotation`, and `evaluateCustomHand` from
 * `@mahjong/game-logic` with zero Three.js imports so the static route stays fast
 * and completely decoupled from the 3D scene bundle.
 */
export function CalculatorScreen() {
  const back = useBackButton();
  const params = useLocalSearchParams();
  const { t, m, locale } = useI18n();
  const { width } = useWindowDimensions();
  const compact = width < 520;

  const initialQuery = useMemo(
    () => parseCalculatorSearchParams(params as Record<string, string | string[] | undefined>),
    [params],
  );
  const initialSyncKey = useRef<string | null>(null);

  const [notation, setNotation] = useState<string>(
    () => initialQuery.notation ?? CALCULATOR_PRESETS[0]!.notation,
  );
  const [ctx, setCtx] = useState<CalculatorContext>(() => initialQuery.context);
  const [selectedDiscardFace, setSelectedDiscardFace] = useState<number | null>(null);
  const [expandedRuleKey, setExpandedRuleKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);

  // Sync incoming deep-link query changes (e.g. "Open in Calculator" navigation
  // while the route is mounted or after hydration of static HTML).
  useEffect(() => {
    const key = JSON.stringify(initialQuery);
    if (initialSyncKey.current === null) {
      initialSyncKey.current = key;
      if (initialQuery.notation !== null) {
        setNotation(initialQuery.notation);
        setCtx(initialQuery.context);
      }
      return;
    }
    if (initialSyncKey.current !== key && initialQuery.notation !== null) {
      initialSyncKey.current = key;
      setNotation(initialQuery.notation);
      setCtx(initialQuery.context);
    }
  }, [initialQuery]);

  const evaluation = useMemo(() => evaluateCalculatorNotation(notation, ctx), [notation, ctx]);

  const discardCandidates =
    evaluation.kind === 'ok' && evaluation.result.mode === 'discard'
      ? evaluation.result.ranked.slice(0, 5)
      : [];
  const activeDiscardCandidate =
    discardCandidates.find((c) => faceKey(c.tile) === selectedDiscardFace) ??
    discardCandidates[0] ??
    null;
  const activeDiscardOutcome = useMemo(() => {
    if (
      evaluation.kind !== 'ok' ||
      evaluation.result.mode !== 'discard' ||
      !activeDiscardCandidate
    ) {
      return null;
    }
    const isTopChoice =
      discardCandidates[0] !== undefined &&
      faceKey(activeDiscardCandidate.tile) === faceKey(discardCandidates[0].tile);
    if (isTopChoice && evaluation.result.bestDiscardOutcome) {
      return evaluation.result.bestDiscardOutcome;
    }
    return simulateCalculatorDiscard(evaluation.parsed, ctx, activeDiscardCandidate.tile);
  }, [evaluation, activeDiscardCandidate, discardCandidates, ctx]);

  const parsed = 'parsed' in evaluation ? evaluation.parsed : undefined;
  const concealed = parsed?.concealed ?? EMPTY_TILES;
  const melds = parsed?.melds ?? EMPTY_MELDS;
  const winningTile = parsed?.winningTile;
  const hasMelds = melds.length > 0;
  const updateCtx = (change: (prev: CalculatorContext) => CalculatorContext) =>
    setCtx((prev) => dropImpossibleOpeningWin(change(prev), hasMelds));

  // Auto-clear opening blessings (天糊/地糊/人糊) whenever the hand has any melds.
  useEffect(() => {
    if (hasMelds && ctx.openingWin !== null) {
      setCtx((prev) => dropImpossibleOpeningWin(prev, true));
    }
  }, [hasMelds, ctx.openingWin]);

  const faceCounts = useMemo(
    () => countTileFaceCopies(concealed, melds, winningTile),
    [concealed, melds, winningTile],
  );
  const effectiveCount = effectiveHandTileCount(concealed, melds, winningTile);

  const onAddTile = (face: MTile) => {
    const baseConcealed = evaluation.kind === 'ok' ? evaluation.parsed.concealed : [];
    const baseMelds = evaluation.kind === 'ok' ? evaluation.parsed.melds : [];
    const baseWin = evaluation.kind === 'ok' ? evaluation.parsed.winningTile : undefined;
    const nextConcealed = appendTileToHand(baseConcealed, baseMelds, face, baseWin);
    if (!nextConcealed) return;
    setNotation(formatHandNotation(nextConcealed, baseMelds, baseWin));
  };

  const onRemoveTile = (index: number) => {
    setNotation(formatHandNotation(removeConcealedTileAt(concealed, index), melds, winningTile));
  };

  const onRemoveMeld = (index: number) => {
    setNotation(formatHandNotation(concealed, removeMeldAt(melds, index), winningTile));
  };

  const onRemoveWinningTile = () => setNotation(formatHandNotation(concealed, melds));

  const onApplyUpgrade = (upgrade: HandUpgradeSuggestion) => {
    if (evaluation.kind !== 'ok') return;
    const baseConcealed =
      evaluation.parsed.winningTile !== undefined
        ? [...evaluation.parsed.concealed, evaluation.parsed.winningTile]
        : evaluation.parsed.concealed;
    const swapped = applyHandUpgradeSwap(baseConcealed, evaluation.parsed.melds, upgrade);
    if (!swapped) return;
    setNotation(formatHandNotation(swapped, evaluation.parsed.melds));
  };

  const onCopyNotation = async () => {
    const text = evaluation.kind === 'ok' ? evaluation.canonical : notation.trim();
    if (!text) return;
    try {
      await Clipboard.setStringAsync(text);
    } catch {
      // Clipboard unavailable in restricted browser contexts; still acknowledge intent.
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const onCopyLink = async () => {
    const text = evaluation.kind === 'ok' ? evaluation.canonical : notation.trim();
    if (!text) return;
    const url = buildCalculatorShareUrl(text, ctx);
    try {
      await Clipboard.setStringAsync(url);
    } catch {
      // Clipboard unavailable in restricted browser contexts; still acknowledge intent.
    }
    setLinkCopied(true);
    setTimeout(() => setLinkCopied(false), 1800);
  };

  const paletteGroupLabel = (id: 'man' | 'pin' | 'sou' | 'honors'): string => {
    if (id === 'man') return t.tilesFamilyMan;
    if (id === 'pin') return t.tilesFamilyPin;
    if (id === 'sou') return t.tilesFamilySou;
    return `${t.tilesFamilyWinds} · ${t.tilesFamilyDragons}`;
  };

  const windOptions = CALCULATOR_WINDS.map((w) => ({
    id: w,
    value: w,
    label: formatCalculatorWind(w, locale),
  }));
  const limitNote =
    evaluation.kind === 'ok' && evaluation.result.mode === 'win'
      ? faanLimitNote(evaluation.result.faan, evaluation.result.entries, locale)
      : null;

  const handTileW = compact ? 34 : 42;
  const handTileH = Math.round(handTileW * 1.35);
  const paletteTileW = compact ? 30 : 36;
  const paletteTileH = Math.round(paletteTileW * 1.35);

  return (
    <View style={{ flex: 1, backgroundColor: MENU.void0 }}>
      <LobbyBackdrop scene={false} backs={false} />
      <SafeAreaView style={{ flex: 1, backgroundColor: 'transparent' }}>
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{
            maxWidth: 920,
            width: '100%',
            alignSelf: 'center',
            paddingHorizontal: compact ? 14 : 24,
            paddingTop: 14,
            paddingBottom: 48,
            gap: 14,
          }}
          showsVerticalScrollIndicator={false}
        >
          {/* Header */}
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 1 }}>
              <GlassButton
                size="sm"
                testID="calculator-back-button"
                icon={<ChevronLeftIcon size={10} color={MENU.text2} />}
                onPress={back.onPress}
              >
                {back.label}
              </GlassButton>
              <View style={{ flexShrink: 1 }}>
                <Text accessibilityRole="header" style={heading(compact ? 22 : 26)}>
                  {t.handCalculator}
                </Text>
                <Text style={[TYPE.small, { marginTop: 2 }]}>{t.handCalculatorSubtitle}</Text>
              </View>
            </View>
            <Pill tone="gold">{`${effectiveCount} / 14`}</Pill>
          </View>

          <Main style={{ gap: 14 }}>
            {/* Presets + Notation Input */}
            <GlassCard hover={false} style={{ padding: compact ? 14 : 18, gap: 12 }}>
              <View style={{ gap: 6 }}>
                <Text style={TYPE.label}>{t.calcPresetsLabel}</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {CALCULATOR_PRESETS.map((preset) => {
                    const active = notation.trim() === preset.notation;
                    return (
                      <Pressable
                        key={preset.id}
                        testID={`calculator-preset-${preset.id}`}
                        accessibilityRole="button"
                        onPress={() => setNotation(preset.notation)}
                        style={({ pressed }) => ({
                          paddingHorizontal: 11,
                          paddingVertical: 6,
                          borderRadius: 999,
                          borderWidth: 1,
                          borderColor: active ? MENU.goldEdge : MENU.hairline,
                          backgroundColor: active
                            ? MENU.goldTint
                            : pressed
                              ? MENU.fillHi
                              : MENU.fill,
                        })}
                      >
                        <Text
                          style={{
                            fontSize: 12,
                            fontWeight: active ? '800' : '600',
                            color: active ? MENU.goldHi : MENU.text,
                          }}
                        >
                          {locale === 'en' ? `${preset.labelZh} ${preset.labelEn}` : preset.labelZh}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              <View style={{ gap: 6 }}>
                <Text style={TYPE.label}>{t.calcNotationLabel}</Text>
                <View
                  style={{
                    flexDirection: compact ? 'column' : 'row',
                    alignItems: compact ? 'stretch' : 'center',
                    gap: 8,
                  }}
                >
                  <TextInput
                    testID="calculator-notation-input"
                    value={notation}
                    onChangeText={setNotation}
                    placeholder={t.calcNotationPlaceholder}
                    placeholderTextColor={MENU.text3}
                    accessibilityLabel={t.calcNotationLabel}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={[
                      TYPE.mono,
                      {
                        flex: 1,
                        paddingHorizontal: 12,
                        paddingVertical: 9,
                        borderRadius: 12,
                        borderWidth: 1,
                        borderColor: evaluation.kind === 'error' ? '#e59a8b' : MENU.hairline,
                        backgroundColor: MENU.fill,
                        color: MENU.text,
                        fontSize: 13,
                      },
                    ]}
                  />
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    <GlassButton
                      size="sm"
                      testID="calculator-copy-link"
                      onPress={() => void onCopyLink()}
                      disabled={notation.trim().length === 0}
                    >
                      {linkCopied ? t.calcLinkCopied : t.calcCopyLink}
                    </GlassButton>
                    <GlassButton
                      size="sm"
                      testID="calculator-copy-notation"
                      onPress={() => void onCopyNotation()}
                      disabled={notation.trim().length === 0}
                    >
                      {copied ? t.calcCopied : t.calcCopyNotation}
                    </GlassButton>
                    <GlassButton
                      size="sm"
                      testID="calculator-clear"
                      onPress={() => setNotation('')}
                      disabled={notation.length === 0}
                    >
                      {t.calcClear}
                    </GlassButton>
                  </View>
                </View>
              </View>

              {/* Current Hand Strip */}
              <View testID="calculator-hand" style={{ gap: 6 }}>
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <Text style={TYPE.label}>{t.calcHandLabel}</Text>
                  {concealed.length > 0 || melds.length > 0 || winningTile ? (
                    <Text style={[TYPE.small, { color: MENU.text3 }]}>{t.calcTapToRemoveHint}</Text>
                  ) : null}
                </View>
                {concealed.length === 0 && melds.length === 0 && !winningTile ? (
                  <Text style={[TYPE.small, { color: MENU.text3, paddingVertical: 6 }]}>
                    {t.calcEmptyHandHint}
                  </Text>
                ) : (
                  <View
                    style={{
                      flexDirection: 'row',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      gap: 4,
                    }}
                  >
                    {concealed.map((tile, idx) => (
                      <Pressable
                        key={tileId(tile)}
                        testID={`calculator-hand-tile-${idx}`}
                        accessibilityRole="button"
                        accessibilityLabel={t.calcRemoveTile(tileName(tile, locale))}
                        onPress={() => onRemoveTile(idx)}
                        style={({ pressed }) => ({
                          opacity: pressed ? 0.72 : 1,
                        })}
                      >
                        <Tile tile={tile} width={handTileW} height={handTileH} />
                      </Pressable>
                    ))}
                    {melds.map((meld, idx) => (
                      <Pressable
                        key={meld.tiles.map(tileId).join('-')}
                        testID={`calculator-hand-meld-${idx}`}
                        accessibilityRole="button"
                        accessibilityLabel={formatRemoveMeldLabel(meld, locale)}
                        onPress={() => onRemoveMeld(idx)}
                        style={({ pressed }) => ({
                          flexDirection: 'row',
                          gap: 2,
                          marginLeft: 6,
                          paddingHorizontal: 4,
                          paddingVertical: 2,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: MENU.hairline,
                          backgroundColor: MENU.fill,
                          opacity: pressed ? 0.72 : 1,
                        })}
                      >
                        {meld.tiles.map((mt) => (
                          <Tile
                            key={tileId(mt)}
                            tile={mt}
                            width={Math.round(handTileW * 0.86)}
                            height={Math.round(handTileH * 0.86)}
                          />
                        ))}
                      </Pressable>
                    ))}
                    {winningTile ? (
                      <Pressable
                        testID="calculator-winning-tile"
                        accessibilityRole="button"
                        accessibilityLabel={t.calcRemoveWinningTile(tileName(winningTile, locale))}
                        onPress={onRemoveWinningTile}
                        style={({ pressed }) => ({
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 4,
                          marginLeft: 6,
                          paddingHorizontal: 5,
                          paddingVertical: 3,
                          borderRadius: 8,
                          borderWidth: 1,
                          borderColor: MENU.goldEdge,
                          backgroundColor: MENU.goldTint,
                          opacity: pressed ? 0.72 : 1,
                        })}
                      >
                        <Text style={{ fontSize: 12, fontWeight: '800', color: MENU.goldHi }}>
                          +
                        </Text>
                        <Tile tile={winningTile} width={handTileW} height={handTileH} />
                      </Pressable>
                    ) : null}
                  </View>
                )}
              </View>
            </GlassCard>

            {/* Context Toggles */}
            <GlassCard hover={false} style={{ padding: compact ? 14 : 18, gap: 12 }}>
              <View
                style={{
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  gap: 14,
                  alignItems: 'flex-start',
                }}
              >
                <ChipRadios
                  label={`${t.calcSelfDraw} / ${t.calcRon}`}
                  testIDPrefix="calculator-win"
                  value={ctx.selfDraw}
                  options={[
                    { id: 'selfdraw', value: true, label: t.calcSelfDraw },
                    { id: 'ron', value: false, label: t.calcRon },
                  ]}
                  onSelect={(selfDraw) =>
                    updateCtx((prev) => withSelfDraw(prev, selfDraw, hasMelds))
                  }
                />
                <ChipRadios
                  label={t.calcSeatWind}
                  testIDPrefix="calculator-seat-wind"
                  value={ctx.seatWind}
                  options={windOptions}
                  onSelect={(seatWind) => updateCtx((prev) => ({ ...prev, seatWind }))}
                />
                <ChipRadios
                  label={t.calcPrevailingWind}
                  testIDPrefix="calculator-round-wind"
                  value={ctx.prevailingWind}
                  options={windOptions}
                  onSelect={(prevailingWind) => updateCtx((prev) => ({ ...prev, prevailingWind }))}
                />
                <ChipRadios
                  label={t.calcFaanMin}
                  testIDPrefix="calculator-faan-min"
                  value={ctx.faanMin}
                  options={FAAN_OPTIONS.map((faan) => ({
                    id: String(faan),
                    value: faan,
                    label: String(faan),
                  }))}
                  onSelect={(faanMin) => updateCtx((prev) => ({ ...prev, faanMin }))}
                />
                <ChipRadios
                  label={t.calcFaanCap}
                  testIDPrefix="calculator-faan-cap"
                  value={ctx.faanCap}
                  options={calculatorFaanCapOptions(ctx.faanCap).map((cap) => ({
                    id: String(cap ?? 'none'),
                    value: cap,
                    label: cap === null ? t.calcNoFaanCap : String(cap),
                  }))}
                  onSelect={(faanCap) => updateCtx((prev) => ({ ...prev, faanCap }))}
                />
              </View>

              {/* Rules switches */}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                <SwitchChip
                  testID="calculator-toggle-extended"
                  label={t.calcExtendedYaku}
                  on={ctx.extendedYaku}
                  onToggle={(extendedYaku) => updateCtx((prev) => ({ ...prev, extendedYaku }))}
                />
                <SwitchChip
                  testID="calculator-toggle-hkexp"
                  label={t.calcHkExponential}
                  on={ctx.hkExponential}
                  onToggle={(hkExponential) => updateCtx((prev) => ({ ...prev, hkExponential }))}
                />
              </View>

              {/* Situational win switches */}
              <View style={{ gap: 6 }}>
                <Text style={TYPE.label}>{t.calcSituationalLabel}</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  <SwitchChip
                    testID="calculator-toggle-last-tile"
                    label={t.calcLastTile}
                    on={ctx.lastTile}
                    onToggle={(lastTile) =>
                      updateCtx((prev) => withLastTile(prev, lastTile, hasMelds))
                    }
                  />
                  <SwitchChip
                    testID="calculator-toggle-robbing-kong"
                    label={t.calcRobbingKong}
                    on={ctx.robbingKong}
                    onToggle={(robbingKong) =>
                      updateCtx((prev) => withRobbingKong(prev, robbingKong, hasMelds))
                    }
                  />
                  <SwitchChip
                    testID="calculator-toggle-kong-replacement"
                    label={t.calcKongReplacement}
                    on={ctx.gangReplacementCount > 0}
                    onToggle={(on) =>
                      updateCtx((prev) => withKongReplacement(prev, on ? 1 : 0, hasMelds))
                    }
                  />
                  {ctx.gangReplacementCount > 0 ? (
                    <SwitchChip
                      testID="calculator-toggle-double-kong"
                      label={t.calcDoubleKong}
                      on={ctx.gangReplacementCount >= 2}
                      onToggle={(on) =>
                        updateCtx((prev) => withKongReplacement(prev, on ? 2 : 1, hasMelds))
                      }
                    />
                  ) : null}
                </View>
              </View>
              <ChipRadios
                label={t.calcOpeningWin}
                testIDPrefix="calculator-opening-win"
                value={hasMelds ? null : ctx.openingWin}
                options={[
                  { id: 'none', value: null, label: t.calcOpeningWinNone },
                  ...OPENING_WINS.map(({ id, rule, english }) => ({
                    id,
                    value: id,
                    label: locale === 'en' ? `${english} ${rule}` : patternName(rule, locale),
                    disabled: hasMelds,
                  })),
                ]}
                onSelect={(openingWin) =>
                  updateCtx((prev) => withOpeningWin(prev, openingWin, hasMelds))
                }
              />
            </GlassCard>

            {/* Live Evaluation Result */}
            <GlassCard
              hover={false}
              testID="calculator-result"
              style={{ padding: compact ? 14 : 18, gap: 12 }}
            >
              {evaluation.kind === 'empty' ? (
                <Text style={[TYPE.body, { color: MENU.text2 }]}>{t.calcEmptyHandHint}</Text>
              ) : evaluation.kind === 'error' ? (
                <Text
                  testID="calculator-error"
                  style={{ fontSize: 13, fontWeight: '700', color: '#e59a8b' }}
                >
                  {evaluation.reason === 'notation'
                    ? formatNotationError(evaluation.code, locale)
                    : t.calcTooManyTiles}
                </Text>
              ) : evaluation.result.mode === 'win' ? (
                <View testID="calculator-mode-win" style={{ gap: 10 }}>
                  <View
                    style={{
                      flexDirection: 'row',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      gap: 8,
                    }}
                  >
                    <Pill tone="gold">{t.calcModeWin}</Pill>
                    <Pill tone="gold">{`${evaluation.result.faan} ${t.tenpaiFaanUnit}`}</Pill>
                    {limitNote ? (
                      <View testID="calculator-faan-limit">
                        <Pill>{limitNote}</Pill>
                      </View>
                    ) : null}
                    {ctx.faanMin > 0 ? (
                      <Pill tone={evaluation.result.meetsFaanMin ? 'success' : 'neutral'}>
                        {evaluation.result.meetsFaanMin ? t.calcMeetsMinFaan : t.calcBelowMinFaan}
                      </Pill>
                    ) : null}
                    <Pill>
                      {m.labelled(t.calcPayoutLabel, `+${evaluation.result.winnerPoints}`)}
                    </Pill>
                  </View>

                  <View style={{ gap: 6 }}>
                    {evaluation.result.entries.map((entry) => {
                      const entryKey = `${entry.name}-${entry.faan}`;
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
                            testID={`calc-score-entry-${entry.name}`}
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
                            <Text style={{ fontSize: 13, fontWeight: '700', color: MENU.text }}>
                              {patternLabel(entry, locale)}
                            </Text>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                              <Text style={[TYPE.mono, { fontWeight: '800', color: MENU.goldHi }]}>
                                {`+${entry.faan} ${t.tenpaiFaanUnit}`}
                              </Text>
                              {tooltip ? (
                                <Text
                                  style={{ fontSize: 11, fontWeight: '800', color: MENU.text3 }}
                                >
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

                  {evaluation.result.decomposition ? (
                    <WinningDecompositionSection
                      decomposition={evaluation.result.decomposition}
                      locale={locale}
                      title={t.calcDecompositionTitle}
                      pairLabel={t.calcGroupPair}
                      sevenPairsLabel={t.calcSevenPairs}
                      thirteenOrphansLabel={t.calcThirteenOrphans}
                    />
                  ) : null}
                </View>
              ) : evaluation.result.mode === 'waiting' ? (
                <View testID="calculator-mode-waiting" style={{ gap: 10 }}>
                  <View
                    style={{
                      flexDirection: 'row',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      gap: 8,
                    }}
                  >
                    <Pill>{t.calcModeWaiting}</Pill>
                    <Pill tone={evaluation.result.shanten === 0 ? 'gold' : 'neutral'}>
                      {evaluation.result.shanten === 0
                        ? t.calcTenpaiLabel
                        : m.labelled(t.calcShantenLabel, evaluation.result.shanten)}
                    </Pill>
                    {evaluation.result.waitShape ? (
                      <Pill tone="gold">
                        {formatWaitShapeBadge(evaluation.result.waitShape.kind, locale)}
                      </Pill>
                    ) : null}
                    {evaluation.tenpaiGrade ? (
                      <View
                        testID="calculator-tenpai-grade"
                        style={{
                          paddingHorizontal: 10,
                          paddingVertical: 4,
                          borderRadius: 999,
                          backgroundColor: getTenpaiGradePalette(evaluation.tenpaiGrade.grade).bg,
                          borderWidth: 1,
                          borderColor: getTenpaiGradePalette(evaluation.tenpaiGrade.grade).border,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 12,
                            fontWeight: '800',
                            color: getTenpaiGradePalette(evaluation.tenpaiGrade.grade).color,
                          }}
                        >
                          {formatTenpaiGradeBadge(evaluation.tenpaiGrade, t)}
                        </Text>
                      </View>
                    ) : null}
                  </View>

                  {evaluation.result.waitBreakdown.length > 0 ? (
                    <View style={{ gap: 6 }}>
                      <Text style={TYPE.label}>{t.calcWaitsLabel}</Text>
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                        {evaluation.result.waitBreakdown.map((w) => (
                          <View
                            key={faceKey(w.face)}
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 8,
                              paddingHorizontal: 10,
                              paddingVertical: 6,
                              borderRadius: 12,
                              borderWidth: 1,
                              borderColor: MENU.hairline,
                              backgroundColor: MENU.fill,
                            }}
                          >
                            <Tile tile={w.face} width={28} height={38} />
                            <View style={{ gap: 2 }}>
                              <Text style={{ fontSize: 12, fontWeight: '800', color: MENU.text }}>
                                {`${t.calcRon} ${w.ronFaan} · ${t.calcSelfDraw} ${w.tsumoFaan}`}
                              </Text>
                              <Text style={[TYPE.small, { color: MENU.text3 }]}>
                                {`${w.remainingCopies} ${t.tenpaiLeftSuffix}`}
                              </Text>
                            </View>
                          </View>
                        ))}
                      </View>
                    </View>
                  ) : (
                    <Text style={TYPE.small}>{t.calcNoWaitsHint}</Text>
                  )}

                  {evaluation.result.upgrades && evaluation.result.upgrades.length > 0 ? (
                    <HandUpgradesSection
                      upgrades={evaluation.result.upgrades.slice(0, 3)}
                      onApplyUpgrade={onApplyUpgrade}
                      title={t.calcHandUpgradesTitle}
                      hint={t.calcHandUpgradesHint}
                      dropLabel={t.calcUpgradeDrop}
                      drawLabel={t.calcUpgradeDraw}
                      shantenLabel={t.calcShantenLabel}
                      ukeireUnit={t.calcUkeireUnit}
                      tenpaiBadge={t.calcUpgradeTenpaiBadge}
                      trySwapLabel={t.calcUpgradeTrySwap}
                    />
                  ) : null}

                  {evaluation.result.yakuTargets.length > 0 ? (
                    <View style={{ gap: 6 }}>
                      <Text style={TYPE.label}>{t.calcYakuTargetsLabel}</Text>
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                        {formatYakuTargets(evaluation.result.yakuTargets, locale, 3).map(
                          (label) => (
                            <Pill key={label}>{label}</Pill>
                          ),
                        )}
                      </View>
                    </View>
                  ) : null}

                  {evaluation.structure ? (
                    <HandStructureSection
                      structure={evaluation.structure}
                      locale={locale}
                      title={t.calcStructureTitle}
                      groupsLabel={t.calcStructureGroups}
                      pairsLabel={t.calcStructurePairs}
                      taatsuLabel={t.calcStructureTaatsu}
                      isolatedLabel={t.calcStructureIsolated}
                    />
                  ) : null}
                </View>
              ) : (
                <View testID="calculator-mode-discard" style={{ gap: 10 }}>
                  <View
                    style={{
                      flexDirection: 'row',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      gap: 8,
                    }}
                  >
                    <Pill>{t.calcModeDiscard}</Pill>
                    <Pill tone="neutral">
                      {m.labelled(t.calcShantenLabel, evaluation.result.shanten)}
                    </Pill>
                  </View>

                  <View style={{ gap: 6 }}>
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        flexWrap: 'wrap',
                      }}
                    >
                      <Text style={TYPE.label}>{t.calcBestDiscardsLabel}</Text>
                      <Text style={[TYPE.small, { color: MENU.text3 }]}>{t.calcWhatIfHint}</Text>
                    </View>
                    <View
                      accessibilityRole="radiogroup"
                      accessibilityLabel={t.calcBestDiscardsLabel}
                      style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}
                    >
                      {discardCandidates.map((cand) => {
                        const fk = faceKey(cand.tile);
                        const isSelected =
                          activeDiscardCandidate !== null &&
                          faceKey(activeDiscardCandidate.tile) === fk;
                        return (
                          <Pressable
                            key={fk}
                            testID={`calculator-discard-option-${fk}`}
                            accessibilityRole="radio"
                            accessibilityState={{ checked: isSelected, selected: isSelected }}
                            aria-checked={isSelected}
                            onPress={() => setSelectedDiscardFace(fk)}
                            style={({ pressed }) => ({
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 8,
                              paddingHorizontal: 10,
                              paddingVertical: 6,
                              borderRadius: 12,
                              borderWidth: 1,
                              borderColor: isSelected ? MENU.goldEdge : MENU.hairline,
                              backgroundColor: isSelected
                                ? MENU.goldTint
                                : pressed
                                  ? MENU.fillHi
                                  : MENU.fill,
                            })}
                          >
                            <Tile tile={cand.tile} width={28} height={38} />
                            <View style={{ gap: 2 }}>
                              <Text
                                style={{
                                  fontSize: 12,
                                  fontWeight: '800',
                                  color: isSelected ? MENU.goldHi : MENU.text,
                                }}
                              >
                                {cand.shanten === 0
                                  ? t.calcTenpaiLabel
                                  : `${t.calcShantenLabel} ${cand.shanten}`}
                              </Text>
                              <Text style={[TYPE.small, { color: MENU.text2 }]}>
                                {`${cand.ukeire} ${t.calcUkeireUnit}`}
                              </Text>
                            </View>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>

                  {activeDiscardOutcome ? (
                    <View
                      testID="calculator-draw-prob"
                      style={{
                        padding: 12,
                        borderRadius: 12,
                        borderWidth: 1,
                        borderColor: MENU.hairline,
                        backgroundColor: MENU.fill,
                        gap: 8,
                      }}
                    >
                      <View
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          flexWrap: 'wrap',
                        }}
                      >
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                          <Text style={TYPE.label}>{t.calcNextDrawProbTitle}</Text>
                          <Text style={[TYPE.small, { color: MENU.text2 }]}>
                            {`${t.calcWhatIfDiscardPrefix} ${tileCode(activeDiscardOutcome.discardTile, locale)}`}
                          </Text>
                        </View>
                        <Pill tone="gold">
                          {`${activeDiscardOutcome.improvePct.toFixed(1)}% · ${activeDiscardOutcome.totalImprovingCopies}/${activeDiscardOutcome.totalUnseenTiles}`}
                        </Pill>
                      </View>

                      <View
                        style={{
                          height: 5,
                          borderRadius: 999,
                          backgroundColor: 'rgba(255,255,255,0.08)',
                          overflow: 'hidden',
                        }}
                      >
                        <View
                          style={{
                            height: 5,
                            width: `${Math.max(0, Math.min(100, activeDiscardOutcome.improvePct))}%`,
                            borderRadius: 999,
                            backgroundColor: MENU.goldHi,
                          }}
                        />
                      </View>

                      <Text style={[TYPE.small, { color: MENU.text3 }]}>
                        {`${activeDiscardOutcome.totalImprovingCopies} / ${activeDiscardOutcome.totalUnseenTiles} ${t.calcLiveDrawsUnit}`}
                      </Text>

                      {activeDiscardOutcome.improvingFaces.length > 0 ? (
                        <View style={{ gap: 6 }}>
                          <Text style={[TYPE.small, { fontWeight: '700', color: MENU.text2 }]}>
                            {t.calcImprovingDrawsLabel}
                          </Text>
                          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                            {activeDiscardOutcome.improvingFaces.slice(0, 8).map((item) => (
                              <View
                                key={faceKey(item.face)}
                                style={{
                                  flexDirection: 'row',
                                  alignItems: 'center',
                                  gap: 6,
                                  paddingHorizontal: 8,
                                  paddingVertical: 4,
                                  borderRadius: 9,
                                  borderWidth: 1,
                                  borderColor:
                                    item.nextShanten === -1 ? MENU.goldEdge : MENU.hairline,
                                  backgroundColor:
                                    item.nextShanten === -1
                                      ? MENU.goldTint
                                      : 'rgba(255,255,255,0.03)',
                                }}
                              >
                                <Tile tile={item.face} width={22} height={30} />
                                <View>
                                  <Text
                                    style={{
                                      fontSize: 11,
                                      fontWeight: '800',
                                      color: item.nextShanten === -1 ? MENU.goldHi : MENU.text,
                                    }}
                                  >
                                    {item.nextShanten === -1
                                      ? t.calcWinDrawBadge
                                      : item.nextShanten === 0
                                        ? t.calcTenpaiLabel
                                        : `${t.calcShantenLabel} ${item.nextShanten}`}
                                  </Text>
                                  <Text style={[TYPE.small, { fontSize: 10, color: MENU.text3 }]}>
                                    {`${item.remainingCopies} ${t.tenpaiLeftSuffix}`}
                                  </Text>
                                </View>
                              </View>
                            ))}
                          </View>
                        </View>
                      ) : null}
                    </View>
                  ) : null}

                  {evaluation.result.yakuTargets.length > 0 ? (
                    <View style={{ gap: 6 }}>
                      <Text style={TYPE.label}>{t.calcYakuTargetsLabel}</Text>
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                        {formatYakuTargets(evaluation.result.yakuTargets, locale, 3).map(
                          (label) => (
                            <Pill key={label}>{label}</Pill>
                          ),
                        )}
                      </View>
                    </View>
                  ) : null}

                  {evaluation.structure ? (
                    <HandStructureSection
                      structure={evaluation.structure}
                      locale={locale}
                      title={t.calcStructureTitle}
                      groupsLabel={t.calcStructureGroups}
                      pairsLabel={t.calcStructurePairs}
                      taatsuLabel={t.calcStructureTaatsu}
                      isolatedLabel={t.calcStructureIsolated}
                    />
                  ) : null}
                </View>
              )}
            </GlassCard>

            {/* 34-tile tap-to-add palette */}
            <GlassCard
              hover={false}
              testID="calculator-palette"
              style={{ padding: compact ? 14 : 18, gap: 12 }}
            >
              <Text style={TYPE.label}>{t.calcPaletteLabel}</Text>
              {CALCULATOR_PALETTE_GROUPS.map((group) => (
                <View key={group.id} style={{ gap: 6 }}>
                  <Text style={[TYPE.small, { color: MENU.text2, fontWeight: '700' }]}>
                    {paletteGroupLabel(group.id)}
                  </Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 5 }}>
                    {group.tiles.map((face) => {
                      const count = faceCounts.get(faceKey(face)) ?? 0;
                      // Adding a tile rewrites the whole notation, so text that does
                      // not parse yet has to be finished or cleared first.
                      const disabled =
                        evaluation.kind === 'error' || count >= 4 || effectiveCount >= 14;
                      return (
                        <Pressable
                          key={faceKey(face)}
                          testID={`calculator-palette-${faceKey(face)}`}
                          accessibilityRole="button"
                          accessibilityLabel={t.calcAddTile(tileName(face, locale))}
                          accessibilityState={{ disabled }}
                          disabled={disabled}
                          onPress={() => onAddTile(face)}
                          style={({ pressed }) => ({
                            opacity: disabled ? 0.32 : pressed ? 0.78 : 1,
                          })}
                        >
                          <Tile tile={face} width={paletteTileW} height={paletteTileH} />
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ))}
            </GlassCard>
          </Main>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

/** Labelled single-choice chip row (win type, winds, table faan limits). */
function ChipRadios<T extends string | number | boolean | null>({
  label,
  testIDPrefix,
  options,
  value,
  onSelect,
}: {
  label: string;
  testIDPrefix: string;
  options: readonly { id: string; value: T; label: string; disabled?: boolean }[];
  value: T;
  onSelect: (value: T) => void;
}) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={TYPE.label}>{label}</Text>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel={label}
        style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}
      >
        {options.map((opt) => {
          const active = value === opt.value;
          const disabled = Boolean(opt.disabled);
          return (
            <Pressable
              key={opt.id}
              testID={`${testIDPrefix}-${opt.id}`}
              accessibilityRole="radio"
              accessibilityState={{ checked: active, selected: active, disabled }}
              aria-checked={active}
              aria-disabled={disabled || undefined}
              disabled={disabled}
              onPress={() => onSelect(opt.value)}
              style={[chipStyle(active), disabled ? { opacity: 0.4 } : null]}
            >
              <Text style={chipTextStyle(active)}>{opt.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function SwitchChip({
  testID,
  label,
  on,
  onToggle,
}: {
  testID: string;
  label: string;
  on: boolean;
  onToggle: (on: boolean) => void;
}) {
  const { m } = useI18n();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      aria-checked={on}
      onPress={() => onToggle(!on)}
      style={chipStyle(on)}
    >
      <Text style={chipTextStyle(on)}>{m.labelled(label, on ? m.on : m.off)}</Text>
    </Pressable>
  );
}

function WinningDecompositionSection({
  decomposition,
  locale,
  title,
  pairLabel,
  sevenPairsLabel,
  thirteenOrphansLabel,
}: {
  decomposition: WinningHandDecomposition;
  locale: 'en' | 'zh-HK' | 'zh-Hans';
  title: string;
  pairLabel: string;
  sevenPairsLabel: string;
  thirteenOrphansLabel: string;
}) {
  return (
    <View
      testID="calculator-decomposition"
      style={{
        gap: 8,
        paddingTop: 10,
        borderTopWidth: 1,
        borderTopColor: MENU.hairline,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Text style={TYPE.label}>{title}</Text>
        {decomposition.kind === 'seven-pairs' ? <Pill tone="gold">{sevenPairsLabel}</Pill> : null}
        {decomposition.kind === 'thirteen-orphans' ? (
          <Pill tone="gold">{thirteenOrphansLabel}</Pill>
        ) : null}
      </View>

      {decomposition.kind === 'standard' ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {decomposition.groups.map((group) => (
            <View
              key={group.tiles.map(tileId).join('-')}
              style={groupBoxStyle(group.open || Boolean(group.concealedGang))}
            >
              <Text style={groupLabelStyle}>{formatDecomposedGroupLabel(group, locale)}</Text>
              <View style={{ flexDirection: 'row', gap: 2 }}>
                {group.tiles.map((tile) => (
                  <Tile key={tileId(tile)} tile={tile} width={28} height={38} />
                ))}
              </View>
            </View>
          ))}
          <View style={groupBoxStyle(true)}>
            <Text style={[groupLabelStyle, { color: MENU.goldHi }]}>{pairLabel}</Text>
            <View style={{ flexDirection: 'row', gap: 2 }}>
              {decomposition.pair.map((tile) => (
                <Tile key={tileId(tile)} tile={tile} width={28} height={38} />
              ))}
            </View>
          </View>
        </View>
      ) : decomposition.kind === 'seven-pairs' ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {decomposition.pairs.map((pair) => (
            <View key={pair.map(tileId).join('-')} style={groupBoxStyle(false)}>
              <View style={{ flexDirection: 'row', gap: 2 }}>
                {pair.map((tile) => (
                  <Tile key={tileId(tile)} tile={tile} width={28} height={38} />
                ))}
              </View>
            </View>
          ))}
        </View>
      ) : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <View style={groupBoxStyle(false)}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 2 }}>
              {decomposition.singles.map((tile) => (
                <Tile key={tileId(tile)} tile={tile} width={26} height={35} />
              ))}
            </View>
          </View>
          <View style={groupBoxStyle(true)}>
            <Text style={[groupLabelStyle, { color: MENU.goldHi }]}>{pairLabel}</Text>
            <View style={{ flexDirection: 'row', gap: 2 }}>
              {decomposition.pair.map((tile) => (
                <Tile key={tileId(tile)} tile={tile} width={26} height={35} />
              ))}
            </View>
          </View>
        </View>
      )}
    </View>
  );
}

function HandUpgradesSection({
  upgrades,
  onApplyUpgrade,
  title,
  hint,
  dropLabel,
  drawLabel,
  shantenLabel,
  ukeireUnit,
  tenpaiBadge,
  trySwapLabel,
}: {
  upgrades: readonly HandUpgradeSuggestion[];
  onApplyUpgrade: (upgrade: HandUpgradeSuggestion) => void;
  title: string;
  hint: string;
  dropLabel: string;
  drawLabel: string;
  shantenLabel: string;
  ukeireUnit: string;
  tenpaiBadge: string;
  trySwapLabel: string;
}) {
  const { m, locale } = useI18n();
  return (
    <View
      testID="calculator-hand-upgrades"
      style={{
        gap: 8,
        paddingTop: 10,
        borderTopWidth: 1,
        borderTopColor: MENU.hairline,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexWrap: 'wrap',
        }}
      >
        <Text style={TYPE.label}>{title}</Text>
        <Text style={[TYPE.small, { color: MENU.text3 }]}>{hint}</Text>
      </View>

      <View style={{ gap: 8 }}>
        {upgrades.map((u, idx) => (
          <View
            key={`${faceKey(u.dropTile)}-${faceKey(u.addFace)}`}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 10,
              paddingHorizontal: 10,
              paddingVertical: 8,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: u.reachesTenpai ? MENU.goldEdge : MENU.hairline,
              backgroundColor: u.reachesTenpai ? MENU.goldTint : MENU.fill,
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                flexWrap: 'wrap',
                flexShrink: 1,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Tile tile={u.dropTile} width={24} height={32} />
                <Text style={{ fontSize: 13, fontWeight: '800', color: MENU.text2 }}>→</Text>
                <Tile tile={u.addFace} width={24} height={32} />
              </View>
              <View style={{ gap: 2, flexShrink: 1 }}>
                <Text style={{ fontSize: 12, fontWeight: '800', color: MENU.text }}>
                  {`${dropLabel} ${tileCode(u.dropTile, locale)} → ${drawLabel} ${tileCode(u.addFace, locale)}`}
                </Text>
                <Text style={[TYPE.small, { color: MENU.text2 }]}>
                  {`${shantenLabel} ${u.beforeShanten}→${u.afterShanten} · ${u.afterUkeire} ${ukeireUnit}`}
                </Text>
              </View>
              {u.reachesTenpai ? <Pill tone="gold">{tenpaiBadge}</Pill> : null}
            </View>

            <Pressable
              testID={`calculator-apply-upgrade-${idx}`}
              accessibilityRole="button"
              accessibilityLabel={m.labelled(
                trySwapLabel,
                `${tileName(u.dropTile, locale)} ${locale === 'en' ? 'to' : '→'} ${tileName(u.addFace, locale)}`,
              )}
              onPress={() => onApplyUpgrade(u)}
              style={({ pressed }) => ({
                paddingHorizontal: 11,
                paddingVertical: 6,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: MENU.goldEdge,
                backgroundColor: pressed ? MENU.fillHi : MENU.goldTint,
              })}
            >
              <Text style={{ fontSize: 12, fontWeight: '800', color: MENU.goldHi }}>
                {trySwapLabel}
              </Text>
            </Pressable>
          </View>
        ))}
      </View>
    </View>
  );
}

function HandStructureSection({
  structure,
  locale,
  title,
  groupsLabel,
  pairsLabel,
  taatsuLabel,
  isolatedLabel,
}: {
  structure: HandStructureBreakdown;
  locale: 'en' | 'zh-HK' | 'zh-Hans';
  title: string;
  groupsLabel: string;
  pairsLabel: string;
  taatsuLabel: string;
  isolatedLabel: string;
}) {
  const { m } = useI18n();
  return (
    <View
      testID="calculator-hand-structure"
      style={{
        gap: 8,
        paddingTop: 10,
        borderTopWidth: 1,
        borderTopColor: MENU.hairline,
      }}
    >
      <Text style={TYPE.label}>{title}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {structure.groups.length > 0 ? (
          <View style={groupBoxStyle(true)}>
            <Text style={[groupLabelStyle, { color: MENU.goldHi }]}>
              {groupsLabel + m.note(structure.groups.length)}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {structure.groups.map((g) => (
                <View key={g.tiles.map(tileId).join('-')} style={{ flexDirection: 'row', gap: 2 }}>
                  {g.tiles.map((tile) => (
                    <Tile key={tileId(tile)} tile={tile} width={26} height={35} />
                  ))}
                </View>
              ))}
            </View>
          </View>
        ) : null}

        {structure.pairs.length > 0 ? (
          <View style={groupBoxStyle(false)}>
            <Text style={groupLabelStyle}>{pairsLabel + m.note(structure.pairs.length)}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {structure.pairs.map((p) => (
                <View key={p.map(tileId).join('-')} style={{ flexDirection: 'row', gap: 2 }}>
                  {p.map((tile) => (
                    <Tile key={tileId(tile)} tile={tile} width={26} height={35} />
                  ))}
                </View>
              ))}
            </View>
          </View>
        ) : null}

        {structure.taatsu.length > 0 ? (
          <View style={groupBoxStyle(false)}>
            <Text style={groupLabelStyle}>{taatsuLabel + m.note(structure.taatsu.length)}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {structure.taatsu.map((tb) => (
                <View key={tb.tiles.map(tileId).join('-')} style={{ alignItems: 'center', gap: 3 }}>
                  <View style={{ flexDirection: 'row', gap: 2 }}>
                    {tb.tiles.map((tile) => (
                      <Tile key={tileId(tile)} tile={tile} width={26} height={35} />
                    ))}
                  </View>
                  <Text style={{ fontSize: 10, fontWeight: '700', color: MENU.text3 }}>
                    {formatTaatsuKindLabel(tb.kind, locale)}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        {structure.isolated.length > 0 ? (
          <View style={groupBoxStyle(false)}>
            <Text style={groupLabelStyle}>{isolatedLabel + m.note(structure.isolated.length)}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 3 }}>
              {structure.isolated.map((tile) => (
                <Tile key={tileId(tile)} tile={tile} width={26} height={35} />
              ))}
            </View>
          </View>
        ) : null}
      </View>
    </View>
  );
}

function groupBoxStyle(accent: boolean) {
  return {
    maxWidth: '100%', // or four sets run off a phone's card instead of wrapping
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: accent ? MENU.goldEdge : MENU.hairline,
    backgroundColor: accent ? MENU.goldTint : MENU.fill,
    gap: 4,
  } as const;
}

const groupLabelStyle = {
  fontSize: 10,
  fontWeight: '800' as const,
  letterSpacing: 0.4,
  color: MENU.text2,
};

function chipStyle(active: boolean) {
  return {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: active ? MENU.goldEdge : MENU.hairline,
    backgroundColor: active ? MENU.goldTint : MENU.fill,
  } as const;
}

function chipTextStyle(active: boolean) {
  return {
    fontSize: 12,
    fontWeight: active ? ('800' as const) : ('600' as const),
    color: active ? MENU.goldHi : MENU.text2,
  };
}
