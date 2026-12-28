import type { Action, Tile as MTile, Seat } from '@mahjong/game-logic';
import { nextDealer, sameTile, seatWindFor, tileId } from '@mahjong/game-logic';
import { isMatchComplete } from '@mahjong/match-session';
import { type Href, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { useI18n } from '../i18n';
import { buildRematchAction } from '../net/rematch';
import { useTransport } from '../net/transport-context';
import { useRecorder } from '../replay/recorder';
import { nameForSeat, useGame } from '../state/game';
import { useTutorial } from '../state/tutorial';
import { randomSeed } from '../util';
import { buildCalculatorPathFromState } from './calculator/calculatorHelpers';
import { MatchSummaryModal } from './match/MatchSummaryModal';
import { MeldStrip } from './match/MeldStrip';
import { GLASS_SHEET } from './match/sheetTheme';
import { MENU, webStyle } from './menu/theme';
import { focusPanel } from './modalFocus';
import { RulePanel } from './RulePanel';
import { groupWinningConcealedTiles } from './resultGrouping';
import { ScoringBreakdownModal } from './ScoringBreakdownModal';
import { Tile } from './Tile';
import { DISMISS_MS } from './timing';

interface ResultPanelProps {
  onAction: (a: Action) => void;
  mySeat: Seat;
  isHost: boolean;
  /** Surfaces a "Leave match" button next to "Start next hand". On the
   *  mobile shell the panel renders as a full-screen dim overlay that
   *  visually covers the ☰ menu pill (where Leave normally lives), so
   *  exposing it here is the only discoverable exit between hands. */
  onLeave: () => void;
  /** Paints the dark jade lacquer card around the panel (default `true`).
   *  Pass `false` when the host already supplies a glass frame (`ResultVeil`). */
  card?: boolean;
  /** Reserve the corner only while the host is showing its gold win seal. */
  winStamp?: boolean;
  /** Tighter spacing + smaller winning-hand tiles. */
  compact?: boolean;
  /** Override the winning-hand tile width (height follows at 36/26);
   *  the 3D desktop veil bumps it to ~40 px inside its 700 px card. */
  handTileWidth?: number | undefined;
}

/** The panel takes focus so that Tab goes on from it. It has nothing to press. */
const NO_FOCUS_RING = webStyle({ outlineStyle: 'none' });

/**
 * End-of-hand result.
 * Wins show a one-line summary + a "View breakdown" button that opens
 * `ScoringBreakdownModal` with the per-pattern faan list.
 */
export function ResultPanel({
  onAction,
  mySeat,
  isHost,
  onLeave,
  card = true,
  winStamp = false,
  compact = false,
  handTileWidth,
}: ResultPanelProps) {
  const state = useGame((s) => s.state);
  const lobby = useGame((s) => s.lobby);
  const matchSummary = useGame((s) => s.matchSummary);
  const tutorialActive = useTutorial((s) => s.active !== null);
  const transport = useTransport();
  const router = useRouter();
  const { t, m } = useI18n();
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  const [summary, setSummary] = useState<'waiting' | 'open' | 'closed'>('waiting');
  // The standings open by themselves once the winning hand has had its moment.
  useEffect(() => {
    setSummary('waiting');
    if (!matchSummary) return;
    const timer = setTimeout(() => setSummary((s) => (s === 'waiting' ? 'open' : s)), DISMISS_MS);
    return () => clearTimeout(timer);
  }, [matchSummary]);
  const panelRef = useRef<View>(null);
  useEffect(() => {
    if (Platform.OS === 'web' && panelRef.current) {
      focusPanel(panelRef.current as unknown as HTMLElement);
    }
  }, []);
  if (!state?.lastResult) return null;
  const r = state.lastResult;
  const dealerForNext = nextDealer(state);
  const matchOver = isMatchComplete(state);
  const rematch = () => {
    setSummary('closed');
    transport.send(buildRematchAction(randomSeed()));
  };
  const primary = matchOver
    ? { label: t.podiumRematch, onPress: rematch }
    : {
        label: t.startNextHand,
        onPress: () => onAction({ t: 'startHand', seed: randomSeed(), dealer: dealerForNext }),
      };
  const openWinInCalculator =
    r.kind === 'win' && !tutorialActive
      ? () => {
          router.push(buildCalculatorPathFromState(state, r.winner) as Href);
        }
      : undefined;
  const onRematch = isHost ? rematch : undefined;

  /** `null` stands for the player looking at the panel. */
  const nameOf = (seat: Seat) => (seat === mySeat ? null : nameForSeat(lobby, seat, m.seat));
  const winnerName = r.kind === 'win' ? nameOf(r.winner) : null;
  const winnerTitle = winnerName === null ? t.youWin : `${winnerName} ${t.winsSuffix}`;
  const wonBy =
    r.kind === 'win' ? m.wonBy(r.faan, { selfDraw: r.selfDraw, from: nameOf(r.from) }) : null;

  const panelProps = {
    ref: panelRef,
    ...(Platform.OS === 'web' && {
      role: 'region' as const,
      tabIndex: -1 as const,
      'aria-label': wonBy ? `${winnerTitle} · ${wonBy}` : m.drawnGameWallEmpty,
    }),
  };

  return (
    <View
      {...panelProps}
      style={{
        padding: card ? (compact ? 14 : 18) : compact ? 10 : 14,
        gap: compact ? 10 : 12,
        ...(card
          ? {
              borderRadius: 20,
              backgroundColor: MENU.glassSolid,
              borderWidth: 1,
              borderColor: r.kind === 'win' ? MENU.goldEdge : MENU.hairline,
              boxShadow: MENU.shadow,
              ...webStyle({
                backdropFilter: 'blur(16px) saturate(140%)',
                WebkitBackdropFilter: 'blur(16px) saturate(140%)',
              }),
            }
          : null),
        ...NO_FOCUS_RING,
      }}
    >
      {r.kind === 'win' ? (
        <View style={{ gap: 6 }}>
          <Text
            style={{
              fontSize: 11,
              fontWeight: '800',
              letterSpacing: 2,
              textTransform: 'uppercase',
              color: GLASS_SHEET.gold,
            }}
          >
            {wonBy}
          </Text>
          <Text
            testID="winner-heading"
            style={{
              fontSize: compact ? 24 : 28,
              fontWeight: '800',
              letterSpacing: -0.5,
              color: GLASS_SHEET.text,
              paddingRight: winStamp ? 72 : 0,
            }}
          >
            {winnerTitle}
          </Text>
          <WinningHand
            winner={r.winner}
            winningTile={r.tile}
            selfDraw={r.selfDraw}
            compact={compact}
            tileWidth={handTileWidth}
          />
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 2, flexWrap: 'wrap' }}>
            <GlassChip
              testID="view-breakdown"
              onPress={() => setBreakdownOpen(true)}
              label={t.viewBreakdown}
            />
            {openWinInCalculator ? (
              <GlassChip
                testID="open-in-calculator"
                onPress={openWinInCalculator}
                label={t.openInCalculator}
              />
            ) : null}
            {/* Inline, not the card's corner: the gold 和 seal owns that
                corner in the win veil (round-FB3 feedback: the seal sat
                on top of the SAVE control). */}
            <SaveReplayButton />
          </View>
        </View>
      ) : (
        <View style={{ gap: 6 }}>
          <Text
            style={{
              fontSize: 11,
              fontWeight: '800',
              letterSpacing: 2,
              textTransform: 'uppercase',
              color: GLASS_SHEET.text2,
            }}
          >
            {m.wallEmpty}
          </Text>
          <Text
            style={{
              fontSize: compact ? 24 : 28,
              fontWeight: '800',
              letterSpacing: -0.5,
              color: GLASS_SHEET.text,
            }}
          >
            {m.drawnGame}
          </Text>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 2 }}>
            <SaveReplayButton />
          </View>
        </View>
      )}

      <RulePanel rules={state.rules} isHost={isHost} onAction={onAction} collapsible />

      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <GlassCta disabled={!isHost} onPress={primary.onPress} label={primary.label} />
        {matchSummary ? (
          <GlassChip onPress={() => setSummary('open')} label={t.matchSummaryTitle} />
        ) : null}
        <GlassChip onPress={onLeave} label={t.menuLeaveMatch} />
        {matchOver ? null : (
          <Text
            style={{
              fontSize: 11,
              fontWeight: '800',
              letterSpacing: 1.5,
              textTransform: 'uppercase',
              color: GLASS_SHEET.text2,
              marginLeft: 'auto',
            }}
          >
            {m.nextDealer(nameOf(dealerForNext))}
          </Text>
        )}
      </View>

      {r.kind === 'win' ? (
        <ScoringBreakdownModal
          open={breakdownOpen}
          onClose={() => setBreakdownOpen(false)}
          result={r}
          faanMin={state.rules.faanMin}
          nameOf={nameOf}
        />
      ) : null}
      <MatchSummaryModal
        open={summary === 'open'}
        summary={matchSummary}
        mySeat={mySeat}
        onClose={() => setSummary('closed')}
        onLeave={onLeave}
        onRematch={onRematch}
      />
    </View>
  );
}

/**
 * Winning hand display for the result panel: the winner's exposed
 * melds (in claim order — chi tiles already arrive sorted), followed
 * by the concealed strip in canonical hand-display order (man <
 * pin < sou < honors), with the winning tile highlighted by a
 * gold-tinted frame the way the catalog example hands do. Reads
 * directly from `state.hands[winner]` (which post-fix includes the
 * winning tile) so the source of truth is the engine's resolved
 * state rather than re-deriving from `lastResult`.
 */
function WinningHand({
  winner,
  winningTile,
  selfDraw,
  compact = false,
  tileWidth,
}: {
  winner: Seat;
  winningTile: MTile;
  selfDraw: boolean;
  compact?: boolean;
  tileWidth?: number | undefined;
}) {
  const state = useGame((s) => s.state);
  if (!state) return null;
  const melds = state.melds[winner];
  const clusters = groupWinningConcealedTiles(state.hands[winner], melds, state.rules, {
    winningTile,
    selfDraw,
    seatWind: seatWindFor(state.dealer, winner),
    prevailingWind: state.prevailingWind,
  });
  const groupedTiles = clusters.flatMap((cluster, clusterIdx) =>
    cluster.tiles.map((tile, tileIdx) => ({
      tile,
      groupStart: clusterIdx > 0 && tileIdx === 0,
    })),
  );
  // Keep every tile a direct child of the row (14 children for a full
  // concealed hand) and separate sets/pair with a tight `marginLeft` on
  // each group's leading tile so compact phones and landscape stay on one row.
  const tw = tileWidth ?? (compact ? 22 : 26);
  const th = tileWidth !== undefined ? Math.round(tileWidth * (36 / 26)) : compact ? 30 : 36;
  const gap = compact ? 1 : 2;
  const groupMargin = clusters.length > 5 ? 2 : 3;
  return (
    <View
      // `testID` so the scoring-intro / yaku-gallery regression
      // spec can assert the winning-hand row is on-screen and not
      // covered by the tutorial caption card.
      testID="winning-hand"
      style={{ gap: 6, marginTop: 4 }}
    >
      {melds.length > 0 ? (
        <MeldStrip melds={melds} tileWidth={22} tileHeight={30} revealConcealed />
      ) : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap, alignItems: 'center' }}>
        {groupedTiles.map(({ tile: t, groupStart }) => {
          // `sameTile` matches by id (suit/rank + copy), so only the
          // exact physical winning tile gets the gold frame even when
          // the winner holds another copy of the same face.
          const isWin = sameTile(t, winningTile);
          const marginStyle = groupStart ? { marginLeft: groupMargin } : undefined;
          if (isWin) {
            return (
              <View
                key={tileId(t)}
                style={{
                  padding: 2,
                  borderRadius: 4,
                  backgroundColor: 'rgba(216,168,90,0.22)',
                  borderColor: GLASS_SHEET.gold,
                  borderWidth: 1,
                  boxShadow: '0 0 12px rgba(216,168,90,0.55)',
                  ...(marginStyle ?? {}),
                }}
              >
                <Tile tile={t} width={tw} height={th} />
              </View>
            );
          }
          return (
            <Tile
              key={tileId(t)}
              tile={t}
              width={tw}
              height={th}
              {...(marginStyle ? { style: marginStyle } : {})}
            />
          );
        })}
      </View>
    </View>
  );
}

/**
 * Small "save replay" pill anchored in the top-right corner of the
 * ResultPanel. The save action used to live inside the ☰ menu sheet,
 * but the mobile shell renders the post-hand panel as a full-screen
 * dim overlay that covers the ☰ pill, so between hands the user had
 * no way to reach Save. Surfacing it on the panel itself fixes that
 * without re-exposing the entire menu.
 *
 * Hidden when:
 *   - There's no active draft (no match in progress; tutorials +
 *     spectator views never start one).
 *   - `settings.autoRecordReplays` is on. Manual save is redundant
 *     when finalize will auto-persist on teardown, and surfacing it
 *     implies the save is opt-in when it's actually automatic — users
 *     opt out via Settings → Auto-record to regain manual control.
 */
function SaveReplayButton() {
  const { m } = useI18n();
  const draftActive = useRecorder((s) => s.draft !== null);
  const savedThisMatch = useRecorder((s) => s.savedThisMatch);
  const saveExplicit = useRecorder((s) => s.saveExplicit);
  const discardThisMatch = useRecorder((s) => s.discardThisMatch);
  const replayQuota = useGame((s) => s.settings.replayQuota);
  const autoRecord = useGame((s) => s.settings.autoRecordReplays);
  const [saveFailed, setSaveFailed] = useState(false);
  if (!draftActive || autoRecord) return null;
  const onPress = () => {
    if (savedThisMatch) {
      setSaveFailed(false);
      discardThisMatch();
    } else {
      const ok = saveExplicit(replayQuota);
      setSaveFailed(!ok);
    }
  };
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={
        saveFailed ? m.storageFullHint : savedThisMatch ? m.replaySavedHint : m.saveReplay
      }
      style={({ pressed }) => ({
        minHeight: 44,
        paddingHorizontal: 16,
        borderRadius: 12,
        justifyContent: 'center',
        backgroundColor: pressed ? 'rgba(216,168,90,0.22)' : GLASS_SHEET.surface,
        borderColor: saveFailed ? GLASS_SHEET.redBorder : GLASS_SHEET.goldBorder,
        borderWidth: 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
      })}
    >
      <Text
        style={{
          fontSize: 13,
          fontWeight: '800',
          color: saveFailed ? GLASS_SHEET.red : GLASS_SHEET.text,
          letterSpacing: 0.3,
        }}
      >
        {saveFailed ? m.storageFull : savedThisMatch ? m.replaySaved : m.saveReplay}
      </Text>
    </Pressable>
  );
}

/** Gold primary CTA in the glass theme (44 px min height, ink text). */
function GlassCta({
  label,
  onPress,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={disabled ? undefined : onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      style={({ pressed }) => ({
        minHeight: 44,
        paddingHorizontal: 18,
        borderRadius: 12,
        justifyContent: 'center',
        backgroundColor: disabled
          ? 'rgba(216,168,90,0.35)'
          : pressed
            ? MENU.goldPressed
            : GLASS_SHEET.gold,
        borderWidth: 1,
        borderColor: 'rgba(255,235,190,0.55)',
        boxShadow: disabled ? undefined : '0 8px 24px rgba(216,168,90,0.28)',
        opacity: disabled ? 0.7 : 1,
        transform: [{ scale: pressed && !disabled ? 0.97 : 1 }],
      })}
    >
      <Text
        style={{ color: GLASS_SHEET.goldInk, fontWeight: '800', fontSize: 13, letterSpacing: 0.3 }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/** Glass secondary button (translucent fill, gold-tinted hairline). */
function GlassChip({
  label,
  onPress,
  testID,
}: {
  label: string;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      testID={testID}
      accessibilityRole="button"
      style={({ pressed }) => ({
        minHeight: 44,
        paddingHorizontal: 16,
        borderRadius: 12,
        justifyContent: 'center',
        backgroundColor: pressed ? 'rgba(216,168,90,0.22)' : GLASS_SHEET.surface,
        borderWidth: 1,
        borderColor: GLASS_SHEET.goldBorder,
        transform: [{ scale: pressed ? 0.97 : 1 }],
      })}
    >
      <Text
        style={{ color: GLASS_SHEET.text, fontWeight: '800', fontSize: 13, letterSpacing: 0.3 }}
      >
        {label}
      </Text>
    </Pressable>
  );
}
