import {
  FAAN_OPTIONS,
  faceKey,
  formatHandNotation,
  type HandStructureBreakdown,
  type HandUpgradeSuggestion,
  type Meld,
  type Tile as MTile,
  tileId,
  type WinningHandDecomposition,
} from '@mahjong/game-logic';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { copyText } from '../../copyText';
import { useI18n } from '../../i18n';
import { patternLabel, patternName } from '../../i18n/patterns';
import { tileCode, tileName } from '../../i18n/tiles';
import { faanLimitNote } from '../faanLimit';
import { Main } from '../Main';
import { formatYakuTargets } from '../match/coachingHelpers';
import { ScoringWaits } from '../match/ScoringWaits';
import {
  countWaitOptions,
  formatTenpaiGradeBadge,
  formatWaitCopies,
  getTenpaiGradePalette,
  waitLimitLabel,
} from '../match/tenpaiPreviewHelpers';
import { formatWaitShapeBadge } from '../match/waitShapeLabels';
import { BackButton } from '../menu/BackButton';
import { GlassCard } from '../menu/GlassCard';
import { LobbyBackdrop } from '../menu/LobbyBackdrop';
import { GlassButton, Pill } from '../menu/MenuButtons';
import { heading, MENU, TYPE } from '../menu/theme';
import { resolveScoreRuleTooltip } from '../scoreRuleTooltip';
import { Tile } from '../Tile';
import { useBackButton } from '../useGoBack';
import {
  appendTileToHand,
  applyHandUpgradeSwap,
  buildCalculatorShareUrl,
  CALCULATOR_PALETTE_GROUPS,
  CALCULATOR_PRESETS,
  CALCULATOR_WINDS,
  type CalculatorContext,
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
  OPENING_WINS,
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
  const router = useRouter();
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
  const [copy, setCopy] = useState<{
    target: 'link' | 'notation';
    manualText: string | null;
  } | null>(null);
  const copyRequest = useRef(0);

  // A clipboard permission prompt can outlive a hand edit or a second request.
  // biome-ignore lint/correctness/useExhaustiveDependencies: changing the hand or context invalidates pending writes.
  useEffect(() => {
    setCopy(null);
    setSelectedDiscardFace(null);
    setExpandedRuleKey(null);
    return () => {
      copyRequest.current++;
    };
  }, [notation, ctx]);

  useEffect(() => {
    if (!copy || copy.manualText !== null) return;
    const timer = setTimeout(() => setCopy(null), 1800);
    return () => clearTimeout(timer);
  }, [copy]);

  const manualCopyText = copy?.manualText ?? null;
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
    if (
      isTopChoice &&
      evaluation.result.bestDiscardOutcome &&
      faceKey(evaluation.result.bestDiscardOutcome.discardTile) ===
        faceKey(activeDiscardCandidate.tile)
    ) {
      return evaluation.result.bestDiscardOutcome;
    }
    return simulateCalculatorDiscard(evaluation.parsed, ctx, activeDiscardCandidate.tile);
  }, [evaluation, activeDiscardCandidate, discardCandidates, ctx]);

  // The engine retains structurally improving faces with zero copies to
  // explain dead waits. Keep them separate from possible next draws.
  const improvements = activeDiscardOutcome?.improvingFaces ?? [];
  const liveDraws = improvements.filter((item) => item.remainingCopies > 0);
  const exhausted = improvements.filter((item) => item.remainingCopies === 0);
  // In tenpai, a tile can complete the shape without winning on a draw. The engine
  // has already scored both methods when ranking discards under a minimum.
  const scoredWaits = activeDiscardCandidate?.waitBreakdown;
  const drawCount = scoredWaits
    ? countWaitOptions(scoredWaits, ctx.faanMin).selfDraw
    : (activeDiscardOutcome?.totalImprovingCopies ?? 0);
  const drawPercent = activeDiscardOutcome?.totalUnseenTiles
    ? (100 * drawCount) / activeDiscardOutcome.totalUnseenTiles
    : 0;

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

  const copyToClipboard = async (value: string, target: 'notation' | 'link') => {
    const request = ++copyRequest.current;
    setCopy(null);
    const ok = await copyText(value);
    if (request === copyRequest.current) {
      setCopy({ target, manualText: ok ? null : value });
    }
  };

  const onCopyNotation = async () => {
    if (evaluation.kind !== 'ok') return;
    await copyToClipboard(evaluation.canonical, 'notation');
  };

  const onCopyLink = async () => {
    if (evaluation.kind !== 'ok') return;
    await copyToClipboard(buildCalculatorShareUrl(evaluation.canonical, ctx), 'link');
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

  // A fourteen-tile row needs 668 px at 44 px per tile. Otherwise use
  // two balanced rows of seven, including on split-screen desktops.
  const oneRow = width >= 700 && width < 1024;
  const handTileW = compact
    ? Math.min(44, Math.floor((width - 80) / 7))
    : oneRow
      ? Math.min(44, Math.floor((width - 136) / 14))
      : 54;
  const handTileH = Math.round(handTileW * 1.35);
  const paletteTileW = compact
    ? Math.min(52, Math.floor((width - 76) / 5))
    : width >= 1150
      ? 48
      : 40;
  const paletteTileH = Math.round(paletteTileW * 1.35);
  const examples = [
    ...CALCULATOR_PRESETS.map((preset) => ({
      id: preset.id,
      label: locale === 'en' ? preset.labelEn : preset.labelZh,
      notation: preset.notation,
    })),
    { id: 'waiting', label: t.calcExampleWaiting, notation: '123m 456p 789s 23m ZZ' },
    { id: 'discard', label: t.calcExampleDiscard, notation: '12789m 377p 55667s E' },
  ];
  const tightForm = compact || width >= 1024;

  const editor = (
    <GlassCard hover={false} style={{ padding: compact ? 12 : 16, gap: compact ? 10 : 14 }}>
      <View style={{ gap: 6 }}>
        <Text style={TYPE.label}>{t.calcNotationLabel}</Text>
        <View
          style={{
            flexDirection: tightForm ? 'column' : 'row',
            alignItems: tightForm ? 'stretch' : 'center',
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
            aria-invalid={evaluation.kind === 'error'}
            style={[
              TYPE.mono,
              {
                flex: tightForm ? undefined : 1,
                minHeight: 46,
                paddingHorizontal: 12,
                paddingVertical: 9,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: evaluation.kind === 'error' ? MENU.redHi : MENU.hairline,
                backgroundColor: MENU.fill,
                color: MENU.text,
                fontSize: 16,
              },
            ]}
          />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <GlassButton
              size="sm"
              style={{
                minHeight: 44,
                paddingHorizontal: compact ? 7 : 12,
                flexGrow: tightForm ? 1 : 0,
              }}
              testID="calculator-copy-link"
              onPress={() => void onCopyLink()}
              disabled={evaluation.kind !== 'ok'}
            >
              {copy?.target === 'link'
                ? manualCopyText
                  ? t.calcCopyFailed
                  : t.calcLinkCopied
                : t.calcCopyLink}
            </GlassButton>
            <GlassButton
              size="sm"
              style={{
                minHeight: 44,
                paddingHorizontal: compact ? 7 : 12,
                flexGrow: tightForm ? 1 : 0,
              }}
              testID="calculator-copy-notation"
              onPress={() => void onCopyNotation()}
              disabled={evaluation.kind !== 'ok'}
            >
              {copy?.target === 'notation'
                ? manualCopyText
                  ? t.calcCopyFailed
                  : t.calcCopied
                : t.calcCopyNotation}
            </GlassButton>
            <GlassButton
              size="sm"
              style={{
                minHeight: 44,
                paddingHorizontal: compact ? 7 : 12,
                flexGrow: tightForm ? 1 : 0,
              }}
              testID="calculator-clear"
              onPress={() => setNotation('')}
              disabled={notation.length === 0}
            >
              {t.calcClear}
            </GlassButton>
          </View>
        </View>
        {manualCopyText !== null ? (
          <View
            testID="calculator-copy-manual"
            accessibilityLiveRegion="polite"
            style={{
              paddingHorizontal: 12,
              paddingVertical: 8,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: MENU.redEdge,
              backgroundColor: MENU.redTint,
              gap: 4,
            }}
          >
            <Text style={[TYPE.small, { color: MENU.redHi, fontWeight: '700' }]}>
              {t.calcCopyManualLabel}
            </Text>
            <Text selectable style={[TYPE.mono, { fontSize: 12, color: MENU.text }]}>
              {manualCopyText}
            </Text>
          </View>
        ) : null}
      </View>

      {/* Current Hand Strip */}
      <View testID="calculator-hand" style={{ gap: 6 }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 8,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={TYPE.label}>{t.calcHandLabel}</Text>
            <Pill tone={effectiveCount > 14 ? 'neutral' : 'gold'}>{`${effectiveCount} / 14`}</Pill>
          </View>
          {concealed.length > 0 || melds.length > 0 || winningTile ? (
            <Text style={[TYPE.small, { color: MENU.text2, flexShrink: 1, textAlign: 'right' }]}>
              {t.calcTapToRemoveHint}
            </Text>
          ) : null}
        </View>
        {concealed.length === 0 && melds.length === 0 && !winningTile ? (
          <Text
            style={[
              TYPE.small,
              {
                color: evaluation.kind === 'error' ? MENU.redHi : MENU.text3,
                paddingVertical: 6,
              },
            ]}
          >
            {evaluation.kind === 'error' ? t.calcPaletteDisabledError : t.calcEmptyHandHint}
          </Text>
        ) : (
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 4,
              width: '100%',
              alignSelf: 'center',
              maxWidth: !oneRow && !melds.length ? handTileW * 7 + 24 : undefined,
              justifyContent: 'center',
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
                <Text style={{ fontSize: 12, fontWeight: '800', color: MENU.goldHi }}>+</Text>
                <Tile tile={winningTile} width={handTileW} height={handTileH} />
              </Pressable>
            ) : null}
          </View>
        )}
      </View>
      <View style={{ gap: 6 }}>
        <Text style={TYPE.label}>{t.calcPresetsLabel}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {examples.map((preset) => {
            const active = notation.trim() === preset.notation;
            return (
              <Pressable
                key={preset.id}
                testID={`calculator-preset-${preset.id}`}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                aria-pressed={active}
                onPress={() => setNotation(preset.notation)}
                style={({ pressed }) => [
                  chipStyle(active),
                  {
                    borderRadius: 12,
                    flexBasis: '30%',
                    flexGrow: 1,
                    paddingHorizontal: 4,
                  },
                  pressed && !active ? { backgroundColor: MENU.fillHi } : null,
                ]}
              >
                <Text
                  style={[
                    chipTextStyle(active),
                    {
                      textAlign: 'center',
                      fontSize: compact ? 12 : 13,
                      color: active ? MENU.goldHi : MENU.text,
                    },
                  ]}
                >
                  {preset.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </GlassCard>
  );

  const rules = (
    <GlassCard
      testID="calculator-rules"
      hover={false}
      style={{ padding: compact ? 12 : 18, gap: compact ? 10 : 12 }}
    >
      <Text accessibilityRole="header" style={heading(22)}>
        {t.calcScoringOptions}
      </Text>
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          gap: 14,
          alignItems: 'flex-start',
        }}
      >
        <ChipRadios
          label={t.calcWinMethod}
          testIDPrefix="calculator-win"
          value={ctx.selfDraw}
          options={[
            { id: 'selfdraw', value: true, label: t.calcSelfDraw },
            { id: 'ron', value: false, label: t.calcRon },
          ]}
          onSelect={(selfDraw) => updateCtx((prev) => withSelfDraw(prev, selfDraw, hasMelds))}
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
            onToggle={(lastTile) => updateCtx((prev) => withLastTile(prev, lastTile, hasMelds))}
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
            onToggle={(on) => updateCtx((prev) => withKongReplacement(prev, on ? 1 : 0, hasMelds))}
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
        onSelect={(openingWin) => updateCtx((prev) => withOpeningWin(prev, openingWin, hasMelds))}
      />
    </GlassCard>
  );

  const result = (
    <GlassCard
      hover={false}
      testID="calculator-result"
      style={{
        padding: compact ? 12 : 18,
        gap: compact ? 10 : 12,
        borderColor: MENU.goldEdge,
        backgroundColor: '#112c23',
      }}
    >
      {evaluation.kind === 'empty' ? (
        <Text style={[TYPE.body, { color: MENU.text2 }]}>{t.calcEmptyResult}</Text>
      ) : evaluation.kind === 'error' ? (
        <Text
          testID="calculator-error"
          style={{ fontSize: 13, fontWeight: '700', color: MENU.redHi }}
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
            <Text accessibilityRole="header" style={heading(22)}>
              {t.calcModeWin}
            </Text>
            <Text
              style={[heading(26), { color: MENU.goldHi }]}
            >{`${evaluation.result.faan} ${t.tenpaiFaanUnit}`}</Text>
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
            <Pill>{m.labelled(t.calcPayoutLabel, `+${evaluation.result.winnerPoints}`)}</Pill>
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
                      minHeight: 44,
                      paddingVertical: 8,
                      backgroundColor: pressed && tooltip ? MENU.fillHi : 'transparent',
                    })}
                  >
                    <Text
                      style={{ fontSize: 13, flexShrink: 1, fontWeight: '700', color: MENU.text }}
                    >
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
            <Pill>{effectiveCount === 13 ? t.calcModeWaiting : `${effectiveCount} / 14`}</Pill>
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
            {evaluation.result.waitShape?.alternates?.map((alt) => (
              <View key={alt} testID="calculator-wait-shape-alt">
                <Pill>{t.calcWaitShapeAlso(formatWaitShapeBadge(alt, locale))}</Pill>
              </View>
            ))}
            {evaluation.tenpaiGrade ? (
              <View
                testID="calculator-tenpai-grade"
                style={{
                  maxWidth: '100%',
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
                  {formatTenpaiGradeBadge(
                    evaluation.tenpaiGrade,
                    t,
                    waitLimitLabel(evaluation.result.waitBreakdown, ctx.faanMin, t),
                  )}
                </Text>
              </View>
            ) : null}
          </View>

          {evaluation.result.waitBreakdown.length > 0 ? (
            <View style={{ gap: 6 }}>
              <Text style={TYPE.label}>
                {ctx.faanMin
                  ? `${t.calcShapeWaits} · ${t.calcFaanMin} ${ctx.faanMin}`
                  : t.calcWaitsLabel}
              </Text>
              <ScoringWaits waits={evaluation.result.waitBreakdown} minimum={ctx.faanMin} />
            </View>
          ) : null}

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
                {formatYakuTargets(evaluation.result.yakuTargets, locale, 3).map((label) => (
                  <Pill key={label}>{label}</Pill>
                ))}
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
            <Pill tone="neutral">{m.labelled(t.calcShantenLabel, evaluation.result.shanten)}</Pill>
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
                const limit = cand.waitBreakdown
                  ? waitLimitLabel(cand.waitBreakdown, ctx.faanMin, t)
                  : cand.shanten === 0 && cand.ukeire === 0
                    ? t.tenpaiDead
                    : null;
                const distance =
                  cand.shanten === 0 ? t.calcTenpaiLabel : `${t.calcShantenLabel} ${cand.shanten}`;
                const options = cand.waitBreakdown
                  ? countWaitOptions(cand.waitBreakdown, ctx.faanMin)
                  : null;
                const count = options
                  ? formatWaitCopies(options.qualifying, options.unseen)
                  : String(cand.ukeire);
                const copies = `${count} ${t.calcUkeireUnit}`;
                const isSelected =
                  activeDiscardCandidate !== null && faceKey(activeDiscardCandidate.tile) === fk;
                return (
                  <Pressable
                    key={fk}
                    testID={`calculator-discard-option-${fk}`}
                    accessibilityRole="radio"
                    accessibilityLabel={[tileName(cand.tile, locale), distance, copies, limit]
                      .filter(Boolean)
                      .join(' · ')}
                    accessibilityState={{ checked: isSelected, selected: isSelected }}
                    aria-checked={isSelected}
                    tabIndex={isSelected ? 0 : -1}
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
                        {distance}
                      </Text>
                      <Text style={[TYPE.small, { color: MENU.text2 }]}>{copies}</Text>
                      {limit ? (
                        <Text style={[TYPE.small, { color: MENU.goldHi }]}>{limit}</Text>
                      ) : null}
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
                <View
                  style={{
                    flexDirection: 'row',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    maxWidth: '100%',
                    minWidth: 0,
                    gap: 6,
                  }}
                >
                  <Text style={TYPE.label}>
                    {scoredWaits ? t.calcWinningDraw : t.calcNextDrawProbTitle}
                  </Text>
                  <Text style={[TYPE.small, { color: MENU.text2 }]}>
                    {`${t.calcWhatIfDiscardPrefix} ${tileCode(activeDiscardOutcome.discardTile, locale)}`}
                  </Text>
                </View>
                <Pill tone="gold">
                  {`${drawPercent.toFixed(1)}% · ${drawCount}/${activeDiscardOutcome.totalUnseenTiles}`}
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
                    width: `${Math.max(0, Math.min(100, drawPercent))}%`,
                    borderRadius: 999,
                    backgroundColor: MENU.goldHi,
                  }}
                />
              </View>

              <Text style={[TYPE.small, { color: MENU.text3 }]}>
                {scoredWaits ? t.calcWinningDrawHint : t.calcLiveDrawsHint}
              </Text>

              {scoredWaits ? (
                <ScoringWaits waits={scoredWaits} minimum={ctx.faanMin} />
              ) : liveDraws.length > 0 ? (
                <View style={{ gap: 6 }}>
                  <Text style={[TYPE.small, { fontWeight: '700', color: MENU.text2 }]}>
                    {t.calcImprovingDrawsLabel}
                  </Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    {liveDraws.slice(0, 8).map((item) => (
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
                          borderColor: item.nextShanten === -1 ? MENU.goldEdge : MENU.hairline,
                          backgroundColor:
                            item.nextShanten === -1 ? MENU.goldTint : 'rgba(255,255,255,0.03)',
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
              {!scoredWaits && exhausted.length > 0 ? (
                <Text testID="calculator-exhausted" style={[TYPE.small, { color: MENU.text2 }]}>
                  {exhausted.map((item) => tileCode(item.face, locale)).join(' · ')} ·{' '}
                  {t.tenpaiDead}
                </Text>
              ) : null}
            </View>
          ) : null}

          {evaluation.result.yakuTargets.length > 0 ? (
            <View style={{ gap: 6 }}>
              <Text style={TYPE.label}>{t.calcYakuTargetsLabel}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {formatYakuTargets(evaluation.result.yakuTargets, locale, 3).map((label) => (
                  <Pill key={label}>{label}</Pill>
                ))}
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
  );

  const palette = (
    <GlassCard
      hover={false}
      testID="calculator-palette"
      style={{ padding: compact ? 12 : 18, gap: compact ? 10 : 12 }}
    >
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <Text style={TYPE.label}>{t.calcPaletteLabel}</Text>
        <GlassButton
          size="sm"
          style={{ minHeight: 44 }}
          onPress={() => router.push('/tiles')}
          testID="calculator-tile-reference"
        >
          {compact ? t.learnTiles : t.tileReference}
        </GlassButton>
      </View>
      {evaluation.kind === 'error' && evaluation.reason === 'notation' ? (
        <Text testID="calculator-palette-hint" style={[TYPE.small, { color: MENU.redHi }]}>
          {t.calcPaletteDisabledError}
        </Text>
      ) : effectiveCount >= 14 ? (
        <Text testID="calculator-palette-hint" style={[TYPE.small, { color: MENU.text2 }]}>
          {t.calcPaletteDisabledFull}
        </Text>
      ) : null}
      {CALCULATOR_PALETTE_GROUPS.map((group) => (
        <View key={group.id} style={{ gap: 6 }}>
          <Text style={[TYPE.small, { color: MENU.text2, fontWeight: '700' }]}>
            {paletteGroupLabel(group.id)}
          </Text>
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              gap: 4,
              justifyContent: 'center',
              width: '100%',
              alignSelf: 'center',
              maxWidth: compact ? 5 * Math.max(paletteTileW, 44) + 16 : undefined,
            }}
          >
            {group.tiles.map((face) => {
              const count = faceCounts.get(faceKey(face)) ?? 0;
              // Adding a tile rewrites the whole notation, so text that does
              // not parse yet has to be finished or cleared first.
              const disabled = evaluation.kind === 'error' || count >= 4 || effectiveCount >= 14;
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
                    minWidth: 44,
                    minHeight: 54,
                    alignItems: 'center',
                    justifyContent: 'center',
                    opacity: disabled ? 0.49 : pressed ? 0.78 : 1,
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
  );

  return <CalculatorLayout editor={editor} result={result} palette={palette} rules={rules} />;
}

interface CalculatorLayoutProps {
  editor: ReactNode;
  result: ReactNode;
  palette: ReactNode;
  rules: ReactNode;
}

/** Keep the editor and the live result together. A single scroll view preserves
 * keyboard navigation and gives phone users a direct way to each section. */
function CalculatorLayout({ editor, result, palette, rules }: CalculatorLayoutProps) {
  const back = useBackButton();
  const { t } = useI18n();
  const { width } = useWindowDimensions();
  const wide = width >= 1024;
  const compact = width < 520;
  const gutter = compact ? 12 : 24;
  const scroll = useRef<ScrollView>(null);
  const origin = useRef<View>(null);
  const hand = useRef<View>(null);
  const score = useRef<View>(null);
  const tiles = useRef<View>(null);
  const options = useRef<View>(null);
  const links = [
    { id: 'hand', label: t.calcJumpHand, ref: hand },
    { id: 'result', label: t.resultLabel, ref: score },
    { id: 'tiles', label: t.calcJumpTiles, ref: tiles },
    { id: 'rules', label: t.calcJumpRules, ref: options },
  ];
  const jump = (target: View | null) => {
    const container = origin.current;
    if (!container || !target) return;
    // Move the tab stop into the requested section along with the viewport.
    if (Platform.OS === 'web') target.focus();
    if (target === hand.current) {
      scroll.current?.scrollTo({ y: 0, animated: false });
      return;
    }
    target.measureLayout(container, (_x, y) => {
      scroll.current?.scrollTo({ y, animated: false });
    });
  };
  const column = { gap: 14, ...(wide ? { flex: 1, minWidth: 0 } : {}) };
  return (
    <View style={{ flex: 1, backgroundColor: MENU.void0 }}>
      <LobbyBackdrop scene={false} backs={false} />
      <SafeAreaView style={{ flex: 1 }}>
        <ScrollView
          ref={scroll}
          style={{ flex: 1 }}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            maxWidth: wide ? 1216 : 820,
            alignSelf: 'center',
            width: '100%',
            paddingHorizontal: gutter,
            paddingTop: compact ? 10 : 14,
            paddingBottom: compact ? 20 : 32,
          }}
        >
          <View ref={origin} collapsable={false} style={{ gap: compact ? 10 : 14 }}>
            <View role="banner" style={{ gap: 8 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <BackButton testID="calculator-back-button" {...back} />
                <Text
                  accessibilityRole="header"
                  style={[heading(width < 520 ? 21 : 30), { flexShrink: 1 }]}
                >
                  {t.handCalculator}
                </Text>
              </View>
              <Text style={TYPE.body}>{t.handCalculatorSubtitle}</Text>
            </View>
            <Main style={{ flexDirection: wide ? 'row' : 'column', gap: 16 }}>
              <View style={column}>
                <View
                  ref={hand}
                  collapsable={false}
                  role="region"
                  accessibilityLabel={t.calcJumpHand}
                  tabIndex={-1}
                >
                  {editor}
                </View>
                <View
                  ref={score}
                  collapsable={false}
                  role="region"
                  accessibilityLabel={t.resultLabel}
                  tabIndex={-1}
                >
                  {result}
                </View>
              </View>
              <View style={column}>
                <View
                  ref={tiles}
                  collapsable={false}
                  role="region"
                  accessibilityLabel={t.calcJumpTiles}
                  tabIndex={-1}
                >
                  {palette}
                </View>
                <View
                  ref={options}
                  collapsable={false}
                  role="region"
                  accessibilityLabel={t.calcJumpRules}
                  tabIndex={-1}
                >
                  {rules}
                </View>
              </View>
            </Main>
          </View>
        </ScrollView>
        {!wide ? (
          <View
            role="navigation"
            accessibilityLabel={t.handCalculator}
            style={{
              borderTopWidth: 1,
              borderTopColor: MENU.hairline,
              backgroundColor: MENU.voidMid,
              paddingHorizontal: 8,
              paddingVertical: 6,
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                alignSelf: 'center',
                maxWidth: 620,
                width: '100%',
                gap: 4,
              }}
            >
              {links.map(({ id, label, ref }) => (
                <Pressable
                  accessibilityRole="button"
                  key={id}
                  testID={`calculator-jump-${id}`}
                  onPress={() => jump(ref.current)}
                  style={({ pressed }) => ({
                    flex: 1,
                    minHeight: 44,
                    paddingHorizontal: 4,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: 10,
                    backgroundColor: pressed ? MENU.fillHi : MENU.fill,
                  })}
                >
                  <Text
                    style={[
                      TYPE.small,
                      { fontWeight: '700', color: MENU.goldHi, textAlign: 'center' },
                    ]}
                  >
                    {label}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}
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
  // Fit East 東 through North 北 within the card on a 320px phone. Keep
  // wrapping available for larger text settings and longer translations.
  const dense = useWindowDimensions().width < 380;
  return (
    <View style={{ gap: 6, maxWidth: '100%' }}>
      <Text style={TYPE.label}>{label}</Text>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel={label}
        style={{ flexDirection: 'row', gap: dense ? 4 : 6, flexWrap: 'wrap' }}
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
              tabIndex={active && !disabled ? 0 : -1}
              aria-disabled={disabled || undefined}
              disabled={disabled}
              onPress={() => onSelect(opt.value)}
              style={[chipStyle(active, dense), disabled ? { opacity: 0.4 } : null]}
            >
              <Text style={chipTextStyle(active, dense)}>{opt.label}</Text>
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
                minHeight: 44,
                justifyContent: 'center',
                paddingHorizontal: 12,
                paddingVertical: 8,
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

function chipStyle(active: boolean, dense = false) {
  return {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: dense ? 5 : 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: active ? MENU.goldEdge : MENU.hairline,
    backgroundColor: active ? MENU.goldTint : MENU.fill,
  } as const;
}

function chipTextStyle(active: boolean, dense = false) {
  return {
    fontSize: dense ? 12 : 13,
    fontWeight: active ? ('800' as const) : ('600' as const),
    color: active ? MENU.goldHi : MENU.text2,
  };
}
