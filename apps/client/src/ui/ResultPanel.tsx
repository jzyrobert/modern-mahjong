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
import { RulePanel } from './RulePanel';
import { ScoringBreakdownModal } from './ScoringBreakdownModal';
import { Tile } from './Tile';
import { GhostButton, PrimaryButton } from './buttons';
import { buildCalculatorPathFromState } from './calculator/calculatorHelpers';
import { COLORS } from './colors';
import { MatchSummaryModal } from './match/MatchSummaryModal';
import { MeldStrip } from './match/MeldStrip';
import { webStyle } from './menu/theme';
import { focusPanel } from './modalFocus';
import { groupWinningConcealedTiles } from './resultGrouping';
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
  /** `paper` (default) is the classic cream card; `glass` is the dark
   *  translucent surface the Three.js HUD hosts it in (transparent
   *  body, gold primary CTA, uppercase labels, rules collapsed). */
  theme?: ResultPanelTheme;
  /** Glass only: tighter spacing + smaller winning-hand tiles. */
  compact?: boolean;
  /** Override the winning-hand tile width (height follows at 36/26);
   *  the 3D desktop veil bumps it to ~40 px inside its 700 px card. */
  handTileWidth?: number | undefined;
}

export type ResultPanelTheme = 'paper' | 'glass';

const GLASS = {
  text: 'rgba(255,255,255,0.92)',
  text2: 'rgba(255,255,255,0.62)',
  gold: '#d8a85a',
  goldInk: '#2a2418',
  border: 'rgba(255,255,255,0.12)',
  borderGold: 'rgba(216,168,90,0.55)',
  surface: 'rgba(255,255,255,0.06)',
} as const;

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
  theme = 'paper',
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
  if (!state || !state.lastResult) return null;
  const r = state.lastResult;
  const dealerForNext = nextDealer(state);
  const glass = theme === 'glass';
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
    r.kind === 'win'
      ? m.wonBy(r.faan, { selfDraw: r.selfDraw, from: nameOf(r.from) }, theme)
      : null;

  const panelProps = {
    ref: panelRef,
    ...(Platform.OS === 'web' && {
      role: 'region' as const,
      tabIndex: -1 as const,
      'aria-label': wonBy ? `${winnerTitle} · ${wonBy}` : m.drawnGameWallEmpty,
    }),
  };

  if (glass) {
    return (
      <View
        {...panelProps}
        style={{
          padding: compact ? 10 : 14,
          gap: compact ? 10 : 12,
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
                color: GLASS.gold,
              }}
            >
              {wonBy}
            </Text>
            <Text
              style={{
                fontSize: compact ? 24 : 28,
                fontWeight: '800',
                letterSpacing: -0.5,
                color: GLASS.text,
                paddingRight: 72,
              }}
            >
              {winnerTitle}
            </Text>
            <WinningHand
              winner={r.winner}
              winningTile={r.tile}
              selfDraw={r.selfDraw}
              glass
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
              <SaveReplayButton theme="glass" inline />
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
                color: GLASS.text2,
              }}
            >
              {m.wallEmpty}
            </Text>
            <Text
              style={{
                fontSize: compact ? 24 : 28,
                fontWeight: '800',
                letterSpacing: -0.5,
                color: GLASS.text,
              }}
            >
              {m.drawnGame}
            </Text>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 2 }}>
              <SaveReplayButton theme="glass" inline />
            </View>
          </View>
        )}

        <RulePanel
          rules={state.rules}
          isHost={isHost}
          onAction={onAction}
          theme="glass"
          collapsible
        />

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
                color: GLASS.text2,
                marginLeft: 'auto',
              }}
            >
              {m.nextDealer(nameOf(dealerForNext), theme)}
            </Text>
          )}
        </View>

        {r.kind === 'win' ? (
          <ScoringBreakdownModal
            open={breakdownOpen}
            onClose={() => setBreakdownOpen(false)}
            result={r}
            faanMin={state.rules.faanMin}
            theme="glass"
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

  return (
    <View
      {...panelProps}
      style={{
        marginTop: 16,
        padding: 14,
        backgroundColor: COLORS.paper,
        borderColor: COLORS.hairline,
        borderWidth: 1,
        borderRadius: 8,
        gap: 10,
        ...NO_FOCUS_RING,
      }}
    >
      <SaveReplayButton />
      {r.kind === 'win' ? (
        <View style={{ gap: 6 }}>
          <Text style={{ fontSize: 18, fontWeight: '900', color: COLORS.ink }}>{winnerTitle}</Text>
          <Text style={{ fontSize: 13, color: COLORS.ink3 }}>{wonBy}</Text>
          <WinningHand winner={r.winner} winningTile={r.tile} selfDraw={r.selfDraw} />
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
            <GhostButton testID="view-breakdown" onPress={() => setBreakdownOpen(true)}>
              {t.viewBreakdown}
            </GhostButton>
            {openWinInCalculator ? (
              <GhostButton testID="open-in-calculator" onPress={openWinInCalculator}>
                {t.openInCalculator}
              </GhostButton>
            ) : null}
          </View>
        </View>
      ) : (
        <Text style={{ fontSize: 18, fontWeight: '900', color: COLORS.ink }}>
          {m.drawnGameWallEmpty}
        </Text>
      )}

      <RulePanel rules={state.rules} isHost={isHost} onAction={onAction} />

      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <PrimaryButton disabled={!isHost} onPress={primary.onPress}>
          {primary.label}
        </PrimaryButton>
        {matchSummary ? (
          <GhostButton onPress={() => setSummary('open')}>{t.matchSummaryTitle}</GhostButton>
        ) : null}
        <GhostButton onPress={onLeave}>{t.menuLeaveMatch}</GhostButton>
        {matchOver ? null : (
          <Text style={{ fontSize: 12, color: COLORS.ink3 }}>
            {m.nextDealer(nameOf(dealerForNext), theme)}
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
  glass = false,
  compact = false,
  tileWidth,
}: {
  winner: Seat;
  winningTile: MTile;
  selfDraw: boolean;
  glass?: boolean;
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
  // each group's leading tile so both 360px compact glass and 852×393
  // paper landscape stay strictly within a single row.
  const tw = tileWidth ?? (glass && compact ? 22 : 26);
  const th =
    tileWidth !== undefined ? Math.round(tileWidth * (36 / 26)) : glass && compact ? 30 : 36;
  const gap = glass && compact ? 1 : 2;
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
                  backgroundColor: glass ? 'rgba(216,168,90,0.22)' : '#fff5d6',
                  borderColor: glass ? GLASS.gold : '#d4a73a',
                  borderWidth: 1,
                  boxShadow: glass ? '0 0 12px rgba(216,168,90,0.55)' : undefined,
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
function SaveReplayButton({
  theme = 'paper',
  inline = false,
}: {
  theme?: ResultPanelTheme;
  /** Glass: sit in the action row as a chip instead of the card's corner. */
  inline?: boolean;
}) {
  const { m } = useI18n();
  const glass = theme === 'glass';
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
        ...(inline
          ? { minHeight: 44, paddingHorizontal: 16, borderRadius: 12, justifyContent: 'center' }
          : {
              position: 'absolute',
              top: 10,
              right: 10,
              // RN-Web styles every View `position: relative`, so later
              // siblings paint on top by document order and intercept
              // taps on this absolute button — lift it above them.
              zIndex: 2,
              paddingHorizontal: 10,
              paddingVertical: 6,
              borderRadius: 14,
            }),
        backgroundColor: glass
          ? pressed
            ? 'rgba(216,168,90,0.22)'
            : GLASS.surface
          : pressed
            ? COLORS.cream
            : 'white',
        borderColor: saveFailed ? COLORS.red : glass ? GLASS.borderGold : COLORS.hairline,
        borderWidth: 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
      })}
    >
      {inline ? null : (
        <Text style={{ fontSize: 13 }}>{saveFailed ? '!' : savedThisMatch ? '✓' : '💾'}</Text>
      )}
      <Text
        style={{
          fontSize: inline ? 13 : 11,
          fontWeight: '800',
          color: saveFailed ? (glass ? '#e59a8b' : COLORS.red) : glass ? GLASS.text : COLORS.ink2,
          letterSpacing: inline ? 0.3 : glass ? 1.5 : 0.4,
        }}
      >
        {saveFailed
          ? m.storageFull
          : inline
            ? savedThisMatch
              ? m.replaySaved
              : m.saveReplay
            : savedThisMatch
              ? m.saved
              : m.save}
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
        backgroundColor: disabled ? 'rgba(216,168,90,0.35)' : pressed ? '#c99a4c' : GLASS.gold,
        borderWidth: 1,
        borderColor: 'rgba(255,235,190,0.55)',
        boxShadow: disabled ? undefined : '0 8px 24px rgba(216,168,90,0.28)',
        opacity: disabled ? 0.7 : 1,
        transform: [{ scale: pressed && !disabled ? 0.97 : 1 }],
      })}
    >
      <Text style={{ color: GLASS.goldInk, fontWeight: '800', fontSize: 13, letterSpacing: 0.3 }}>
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
        backgroundColor: pressed ? 'rgba(216,168,90,0.22)' : GLASS.surface,
        borderWidth: 1,
        borderColor: GLASS.borderGold,
        transform: [{ scale: pressed ? 0.97 : 1 }],
      })}
    >
      <Text style={{ color: GLASS.text, fontWeight: '800', fontSize: 13, letterSpacing: 0.3 }}>
        {label}
      </Text>
    </Pressable>
  );
}
