import type { Action, Tile as MTile, Seat } from '@mahjong/game-logic';
import { nextDealer, sameTile, seatWindFor, tileId } from '@mahjong/game-logic';
import { isMatchComplete } from '@mahjong/match-session';
import type { MatchSummary } from '@mahjong/protocol';
import { type Href, useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Text, useWindowDimensions, View } from 'react-native';
import { useI18n } from '../i18n';
import { buildRematchAction } from '../net/rematch';
import { useTransport } from '../net/transport-context';
import { nameForSeat, useGame } from '../state/game';
import { useTutorial } from '../state/tutorial';
import { randomSeed } from '../util';
import { buildCalculatorPathFromState } from './calculator/calculatorHelpers';
import { MatchSummaryModal } from './match/MatchSummaryModal';
import { MeldStrip } from './match/MeldStrip';
import { GLASS_SHEET } from './match/sheetTheme';
import type { ThumbSide } from './match/thumbHelpers';
import { useReplaySave } from './match/useReplaySave';
import { GlassButton, GoldButton } from './menu/MenuButtons';
import { MENU, webStyle } from './menu/theme';
import { focusPanel } from './modalFocus';
import { RulePanel } from './RulePanel';
import { groupWinningConcealedTiles } from './resultGrouping';
import { ScoringBreakdownModal } from './ScoringBreakdownModal';
import { Tile } from './Tile';
import { DISMISS_MS } from './timing';
import { WinStamp } from './WinStamp';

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
  /** Tighter spacing + smaller winning-hand tiles. */
  compact?: boolean;
  /** Override the winning-hand tile width (height follows at 36/26);
   *  the 3D desktop veil bumps it to ~40 px inside its 700 px card. */
  handTileWidth?: number | undefined;
  /** One-handed play: the actions stay at the bottom, the next one lowest and
   *  the others above it from this side. The host leaves no space below the panel
   *  in what scrolls, or they would move up at the end of it. */
  thumbSide?: ThumbSide | null;
}

/** Room that a scrolling host leaves for the two rows of one-handed actions, px. */
export const THUMB_ACTIONS_H = 140;
/** Under the lowest action: 35 px to the edge of the screen, of which `ResultVeil`
 *  has 13 outside its card's padding. */
const THUMB_ACTIONS_BELOW = { card: 35, veil: 22 } as const;

/** Standings the player has closed. Outlives the panel, which a rotation can rebuild. */
const closedStandings = new WeakSet<MatchSummary>();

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
  compact = false,
  handTileWidth,
  thumbSide = null,
}: ResultPanelProps) {
  const replay = useReplaySave();
  const { height } = useWindowDimensions();
  const quality = useGame((s) => s.settings.quality);
  const short = compact && height < 400;
  const compactShort = compact && height < 760;
  const skipBlur = compact || quality === 'low';
  const actionStyle = compact
    ? { flexGrow: 1, flexBasis: 92, minHeight: 44, paddingHorizontal: 8 }
    : { minHeight: 44 };
  const nextActionStyle = thumbSide
    ? { minHeight: 44, flexBasis: '100%' as const }
    : { ...actionStyle, ...(compact ? { flexBasis: 104 } : null) };
  const otherActionStyle = thumbSide ? { minHeight: 44, paddingHorizontal: 8 } : actionStyle;
  const saveAction =
    replay && !replay.autoRecord ? (
      <GlassButton
        size="sm"
        testID="result-save-replay"
        onPress={replay.toggle}
        style={actionStyle}
      >
        {replay.label}
      </GlassButton>
    ) : null;
  const state = useGame((s) => s.state);
  const lobby = useGame((s) => s.lobby);
  const matchSummary = useGame((s) => s.matchSummary);
  const tutorialActive = useTutorial((s) => s.active !== null);
  const transport = useTransport();
  const router = useRouter();
  const { t, m } = useI18n();
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  const [summary, setSummary] = useState<'waiting' | 'open' | 'closed'>('waiting');
  // The match stays mounted under a screen opened from it, but a dialog is a portal
  // on the page and would cover that screen too, so dialogs wait until it is gone.
  const [onScreen, setOnScreen] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setOnScreen(true);
      return () => setOnScreen(false);
    }, []),
  );
  useEffect(() => {
    setSummary(matchSummary && closedStandings.has(matchSummary) ? 'closed' : 'waiting');
  }, [matchSummary]);
  // The standings open by themselves once the winning hand has had its moment on screen.
  useEffect(() => {
    if (!matchSummary || !onScreen || summary !== 'waiting') return;
    const timer = setTimeout(() => setSummary('open'), DISMISS_MS);
    return () => clearTimeout(timer);
  }, [matchSummary, onScreen, summary]);
  const closeStandings = () => {
    if (matchSummary) closedStandings.add(matchSummary);
    setSummary('closed');
  };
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
    closeStandings();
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
        padding: card
          ? compactShort
            ? 10
            : compact
              ? 14
              : 18
          : compactShort
            ? 8
            : compact
              ? 10
              : 14,
        ...(short ? { paddingVertical: card ? 8 : 6 } : null),
        gap: compactShort ? 6 : compact ? 10 : 12,
        ...(card
          ? {
              borderRadius: 20,
              backgroundColor: MENU.glassSolid,
              borderWidth: 1,
              borderColor: r.kind === 'win' ? MENU.goldEdge : MENU.hairline,
              boxShadow: MENU.shadow,
              ...(thumbSide
                ? { borderBottomWidth: 0, borderBottomLeftRadius: 0, borderBottomRightRadius: 0 }
                : null),
              ...(skipBlur
                ? null
                : webStyle({
                    backdropFilter: 'blur(16px) saturate(140%)',
                    WebkitBackdropFilter: 'blur(16px) saturate(140%)',
                  })),
            }
          : null),
        // The actions end the panel, so they rest where they stick.
        ...(thumbSide ? { paddingBottom: 0 } : null),
        ...NO_FOCUS_RING,
      }}
    >
      {r.kind === 'win' ? (
        <View style={{ gap: compactShort ? 4 : 6 }}>
          <View style={{ flexDirection: 'row', gap: compactShort ? 6 : 10, alignItems: 'center' }}>
            <View style={{ flex: 1, minWidth: 0, gap: compactShort ? 3 : 6 }}>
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
                }}
              >
                {winnerTitle}
              </Text>
            </View>
            {Platform.OS === 'web' ? (
              <WinStamp
                key={`${r.winner}-${r.from}-${tileId(r.tile)}-${r.faan}`}
                compact={compact}
              />
            ) : null}
          </View>
          <WinningHand
            winner={r.winner}
            winningTile={r.tile}
            selfDraw={r.selfDraw}
            compact={compact}
            short={compactShort}
            tileWidth={handTileWidth}
          />
          <View
            style={{
              flexDirection: 'row',
              gap: compactShort ? 6 : 8,
              marginTop: compactShort ? 0 : 2,
              flexWrap: 'wrap',
            }}
          >
            <GlassButton
              size="sm"
              style={actionStyle}
              testID="view-breakdown"
              onPress={() => setBreakdownOpen(true)}
            >
              {t.viewBreakdown}
            </GlassButton>
            {openWinInCalculator ? (
              <GlassButton
                size="sm"
                style={actionStyle}
                testID="open-in-calculator"
                onPress={openWinInCalculator}
              >
                {t.openInCalculator}
              </GlassButton>
            ) : null}
            {saveAction}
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
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 2 }}>{saveAction}</View>
        </View>
      )}

      {replay?.feedback ? (
        <Text
          testID="result-save-feedback"
          accessibilityLiveRegion="polite"
          style={{ color: replay.failed ? MENU.redHi : MENU.text2, fontSize: 13, lineHeight: 18 }}
        >
          {replay.feedback}
        </Text>
      ) : null}
      <View
        style={short ? { marginVertical: -6 } : compactShort ? { marginVertical: -4 } : undefined}
      >
        <RulePanel rules={state.rules} isHost={isHost} onAction={onAction} collapsible />
      </View>

      <View
        testID="result-actions"
        style={{
          flexDirection: thumbSide === 'right' ? 'row-reverse' : 'row',
          gap: compactShort ? 6 : 8,
          alignItems: 'center',
          // Reversed, the first line is the lowest.
          flexWrap: thumbSide ? 'wrap-reverse' : 'wrap',
          ...(thumbSide
            ? {
                paddingTop: 8,
                paddingBottom: card ? THUMB_ACTIONS_BELOW.card : THUMB_ACTIONS_BELOW.veil,
                borderTopWidth: 1,
                borderColor: MENU.hairline,
                backgroundColor: MENU.voidMid,
                // A long result scrolls behind them.
                ...webStyle({ position: 'sticky', bottom: 0, zIndex: 1 }),
              }
            : null),
        }}
      >
        <GoldButton size="sm" style={nextActionStyle} disabled={!isHost} onPress={primary.onPress}>
          {primary.label}
        </GoldButton>
        {matchSummary ? (
          <GlassButton size="sm" style={otherActionStyle} onPress={() => setSummary('open')}>
            {t.matchSummaryTitle}
          </GlassButton>
        ) : null}
        <GlassButton size="sm" style={otherActionStyle} onPress={onLeave}>
          {t.menuLeaveMatch}
        </GlassButton>
        {matchOver ? null : (
          <Text
            style={{
              fontSize: 11,
              fontWeight: '800',
              letterSpacing: 1.5,
              textTransform: 'uppercase',
              color: GLASS_SHEET.text2,
              marginLeft: 'auto',
              flexShrink: 1,
              maxWidth: '100%',
              // Beside Leave, however long the name is.
              ...(thumbSide
                ? { marginLeft: 0, flexGrow: 1, flexBasis: 0, textAlign: thumbSide }
                : null),
            }}
          >
            {m.nextDealer(nameOf(dealerForNext))}
          </Text>
        )}
      </View>

      {r.kind === 'win' ? (
        <ScoringBreakdownModal
          open={breakdownOpen && onScreen}
          onClose={() => setBreakdownOpen(false)}
          result={r}
          faanMin={state.rules.faanMin}
          nameOf={nameOf}
        />
      ) : null}
      <MatchSummaryModal
        open={summary === 'open' && onScreen}
        summary={matchSummary}
        mySeat={mySeat}
        onClose={closeStandings}
        onLeave={onLeave}
        onRematch={onRematch}
        thumbSide={thumbSide}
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
  short = false,
  tileWidth,
}: {
  winner: Seat;
  winningTile: MTile;
  selfDraw: boolean;
  compact?: boolean;
  short?: boolean;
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
      style={{ gap: short ? 4 : 6, marginTop: short ? 0 : 4 }}
    >
      {melds.length > 0 ? (
        <MeldStrip
          melds={melds}
          tileWidth={short ? 18 : 22}
          tileHeight={short ? 25 : 30}
          revealConcealed
        />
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
