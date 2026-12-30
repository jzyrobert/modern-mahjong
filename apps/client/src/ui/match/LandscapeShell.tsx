import type { Action, GameState, Tile as MTile, Seat } from '@mahjong/game-logic';
import { seatWindFor } from '@mahjong/game-logic';
import { type ReactNode, useCallback, useState } from 'react';
import {
  type LayoutChangeEvent,
  Pressable,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useI18n } from '../../i18n';
import type { FeltSkin, LobbyState } from '../../state/game';
import { nameForSeat } from '../../state/game';
import { ClaimBar } from '../ClaimBar';
import { FullscreenPrompt } from '../FullscreenPrompt';
import { Hand } from '../Hand';
import {
  LANDSCAPE_HAND_HALO_PAD,
  landscapeHandAvailableWidth,
  landscapeHandRowMetrics,
} from '../handFit';
import { MENU } from '../menu/theme';
import { tableMarks, useChineseFont } from '../tableMarks';
import { TutorialTarget } from '../tutorial/TargetRegistry';
import { CoachingHintBar } from './CoachingHintBar';
import { WALL_LOW_THRESHOLD } from './GameStatusBar';
import { MeldStrip } from './MeldStrip';
import {
  DenseOppRow,
  OPP_PLAYING_ORDER,
  YOUR_TURN_BADGE_WIDTH_STACKED,
  YourHandActiveHalo,
  YourTurnBadge,
} from './MobileShellShared';
import { ReadyHandBadge } from './ReadyHandBadge';
import { SelfDrawActions } from './SelfDrawActions';
import { SharedDiscardPool } from './SharedDiscardPool';
import { type SortMode, SortPicker } from './SortPicker';
import { type Position, SEAT_COLOR } from './seatColor';
import type { SeatPlacement } from './seatPlacement';
import type { FELT_SKINS } from './skins';
import { MatchMenuButton, ViewerCount } from './TopBar';

/** Right-rail width — fixed so the SharedDiscardPool's flex middle
 *  doesn't reflow when the rail's content changes (claim takeover,
 *  tsumo CTA appearing, melds growing). 190 px matches the Alt D
 *  handoff spec. */
const RAIL_WIDTH = 190;

const RAIL_CARD = {
  backgroundColor: MENU.glassSolid,
  borderColor: MENU.hairline,
  borderWidth: 1,
  borderRadius: 12,
  boxShadow: MENU.shadowSoft,
} as const;

const RAIL_SECTION_LABEL_STYLE = {
  fontSize: 9,
  fontWeight: '800' as const,
  color: MENU.text3,
  letterSpacing: 0.6,
  marginBottom: 4,
};

interface LandscapeShellProps {
  state: GameState;
  seat: Seat;
  lobby: LobbyState | null;
  matchCode: string | null;
  felt: (typeof FELT_SKINS)[FeltSkin];
  myTurn: boolean;
  needsDraw: boolean;
  canTsumo: boolean;
  tsumoFaan: number | null;
  concealedGangTiles: readonly MTile[];
  promotedGangTiles: readonly MTile[];
  hasClaimOption: boolean;
  nextDrawerSeat: Seat | null;
  aboutToDraw: boolean;
  drawCountdown: number | null;
  turnCountdown: number | null;
  latestDiscardId: number | null;
  userName: string;
  userWindGlyph: string;
  drawnTileId: number | null;
  hintTileId: number | null;
  selectedTileId?: number | null | undefined;
  /** Sends the coach's bar away; `null` while the coach has nothing to say. */
  dismissCoach: (() => void) | null;
  readyWaits: readonly MTile[];
  sortMode: SortMode;
  onSortModeChange: (m: SortMode) => void;
  onAction: (a: Action) => void;
  onTileTap: (t: MTile) => void;
  byPosition: Record<Position, SeatPlacement> | null;
  seatToPosition: Record<Seat, Position>;
  setPlayersOpen: (open: boolean) => void;
  setMenuOpen: (open: boolean) => void;
}

/**
 * Landscape-orientation mobile body — "Match Alt D" layout.
 *
 *   ┌─ chrome row ─────────────────────────────────────────────────┐
 *   │ ☰  [Top opp][Left opp][Right opp]                            │
 *   ├──────────────────────────────────────────────┬───────────────┤
 *   │                                              │               │
 *   │   SharedDiscardPool                          │   Right rail  │
 *   │   (Order / Player toggle, unified            │   (InfoRail   │
 *   │    centre pool with seat-coloured            │    or full-   │
 *   │    underlines)                               │    height     │
 *   │                                              │    ClaimBar)  │
 *   ├──────────────────────────────────────────────┴───────────────┤
 *   │       [Hand tiles × 13 + drawn]   [⇅ SUIT picker]            │
 *   └──────────────────────────────────────────────────────────────┘
 *
 * The previous landscape layout stacked a `Scoreboard` card + 3
 * opponent columns (each with their own per-seat discard pile) on
 * the left. Match Alt D collapses the per-seat discards into the
 * shared centre pool (`SharedDiscardPool`, the same component portrait
 * uses) and folds the per-seat identity info into the chrome row's
 * `DenseOppRow` strips at the top. The right rail switches between an
 * `LandscapeInfoRail` (self identity + round state + own melds +
 * tenpai/empty) and a full-height `ClaimBar` when a claim window is
 * open.
 *
 * Renders a fragment so the parent dispatcher can host the
 * SafeAreaView + overlays + ResultPanel + MatchModals. Pairs with
 * `PortraitShell` for the alternate orientation.
 */
export function LandscapeShell({
  state,
  seat,
  lobby,
  matchCode,
  felt,
  myTurn,
  needsDraw,
  canTsumo,
  tsumoFaan,
  concealedGangTiles,
  promotedGangTiles,
  hasClaimOption,
  nextDrawerSeat,
  aboutToDraw,
  drawCountdown,
  turnCountdown,
  latestDiscardId,
  userName,
  userWindGlyph,
  drawnTileId,
  hintTileId,
  selectedTileId = null,
  dismissCoach,
  readyWaits,
  sortMode,
  onSortModeChange,
  onAction,
  onTileTap,
  byPosition,
  seatToPosition,
  setPlayersOpen,
  setMenuOpen,
}: LandscapeShellProps): ReactNode {
  const { m } = useI18n();
  const { width: viewportWidth } = useWindowDimensions();
  const [handSlotWidth, setHandSlotWidth] = useState<number | null>(null);
  const onHandSlotLayout = useCallback((e: LayoutChangeEvent) => {
    const width = Math.floor(e.nativeEvent.layout.width);
    // 0 while another screen covers the match: the row keeps its fit.
    if (width > 0) setHandSlotWidth(width);
  }, []);
  const handRowMetrics = landscapeHandRowMetrics(viewportWidth);
  const handAvailableWidth =
    handSlotWidth !== null && handSlotWidth > 0
      ? Math.max(0, handSlotWidth - LANDSCAPE_HAND_HALO_PAD * 2)
      : landscapeHandAvailableWidth(viewportWidth, YOUR_TURN_BADGE_WIDTH_STACKED);
  const viewers = lobby?.viewers ?? null;
  const dealerName = nameForSeat(lobby, state.dealer, m.seat);

  return (
    <>
      {/* Top chrome row — ☰ menu pill on the left, three equal-flex
          DenseOppRow strips for the opponent identities. Replaces the
          previous landscape `Scoreboard` + `OppHandStrip` headers
          above the opp discard columns. */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: 8,
          paddingTop: 6,
          paddingBottom: 4,
          gap: 4,
        }}
      >
        <MatchMenuButton onPress={() => setMenuOpen(true)} />
        {byPosition ? (
          <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', gap: 4 }}>
            {OPP_PLAYING_ORDER.map((pos) => {
              const placement = byPosition[pos];
              const seatAbout = aboutToDraw && nextDrawerSeat === placement.seat;
              return (
                <View key={pos} style={{ flex: 1, minWidth: 0 }}>
                  <DenseOppRow
                    placement={placement}
                    state={state}
                    lobby={lobby}
                    aboutToDraw={seatAbout}
                    drawCountdown={seatAbout ? drawCountdown : null}
                    turnCountdown={turnCountdown}
                    compact
                  />
                </View>
              );
            })}
          </View>
        ) : null}
        <FullscreenPrompt inline="table" />
      </View>

      {/* Middle — flex row: SharedDiscardPool (left, flex:1) +
          fixed-width right rail. The InfoRail collapses into a
          full-height ClaimBar when a claim window is open. */}
      <View
        style={{
          flex: 1,
          minHeight: 0,
          flexDirection: 'row',
          paddingHorizontal: 12,
          paddingTop: 2,
          paddingBottom: 4,
          gap: 8,
          backgroundColor: felt.top,
        }}
      >
        <View style={{ flex: 1, minHeight: 0, gap: 6 }}>
          <View
            style={{
              flex: 1,
              minHeight: 0,
              backgroundColor: felt.bottom,
              borderColor: MENU.hairline,
              borderWidth: 1,
              borderRadius: 12,
              padding: 6,
              // Relative parent for the absolute-positioned tsumo /
              // gang overlay below — the overlay anchors over the
              // discard pool's lower edge so it sits above the hand
              // row visually without competing for InfoRail space.
              position: 'relative',
            }}
          >
            <TutorialTarget id="shared-discards" style={{ flex: 1, minHeight: 0 }}>
              <SharedDiscardPool
                dealer={state.dealer}
                lobby={lobby}
                discardOrder={state.discardOrder}
                seatToPosition={seatToPosition}
                latestId={latestDiscardId}
              />
            </TutorialTarget>
            {canTsumo || concealedGangTiles.length > 0 || promotedGangTiles.length > 0 ? (
              <TutorialTarget
                id="tsumo-button"
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  bottom: 8,
                  alignItems: 'center',
                  pointerEvents: 'box-none',
                }}
              >
                <SelfDrawActions
                  seat={seat}
                  canTsumo={canTsumo}
                  tsumoFaan={tsumoFaan}
                  concealedGangTiles={concealedGangTiles}
                  promotedGangTiles={promotedGangTiles}
                  onAction={onAction}
                />
              </TutorialTarget>
            ) : null}
          </View>
          {dismissCoach ? (
            <CoachingHintBar
              state={state}
              seat={seat}
              size="brief"
              maxWidth="100%"
              onDismiss={dismissCoach}
            />
          ) : null}
        </View>
        <View style={{ width: RAIL_WIDTH, minHeight: 0 }}>
          {hasClaimOption ? (
            <TutorialTarget id="claim-bar" style={{ flex: 1, minHeight: 0 }}>
              <ClaimBar onAction={onAction} seat={seat} orientation="landscape" />
            </TutorialTarget>
          ) : (
            <LandscapeInfoRail
              state={state}
              seat={seat}
              myTurn={myTurn}
              turnCountdown={turnCountdown}
              userName={userName}
              userWindGlyph={userWindGlyph}
              matchCode={matchCode}
              viewers={viewers}
              dealerName={dealerName}
              readyWaits={readyWaits}
              onOpenPlayers={() => setPlayersOpen(true)}
            />
          )}
        </View>
      </View>

      {/* Bottom action zone — YOUR TURN pill flush-left of the hand
          row when active, hand centred via flex, compact sort picker
          flush-right. The claim / tsumo / melds slots live in the
          right rail in landscape, so this row stays minimal. */}
      <View
        style={{
          paddingHorizontal: handRowMetrics.paddingHorizontal,
          paddingTop: 6,
          paddingBottom: 4,
          gap: 6,
          backgroundColor: felt.top,
          borderTopColor: MENU.hairline,
          borderTopWidth: 1,
        }}
      >
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: handRowMetrics.gap,
          }}
        >
          {/* Both side slots are as wide as the badge, so the hand sits
              centred and keeps its place and size when it comes and goes. */}
          <View style={{ minWidth: YOUR_TURN_BADGE_WIDTH_STACKED, alignItems: 'flex-start' }}>
            {myTurn ? <YourTurnBadge needsDraw={needsDraw} stacked /> : null}
          </View>
          <View
            onLayout={onHandSlotLayout}
            style={{ flex: 1, minWidth: 0, alignItems: 'center', justifyContent: 'center' }}
          >
            <TutorialTarget id="own-hand">
              {/* `position: 'relative'` + 4 px padding give the
                  absolute halo room to breathe outward by GROWTH_PX
                  without clipping. */}
              <View style={{ position: 'relative', padding: LANDSCAPE_HAND_HALO_PAD }}>
                {myTurn && !needsDraw ? <YourHandActiveHalo /> : null}
                <Hand
                  tiles={state.hands[seat]}
                  onTileClick={myTurn && state.hasDrawn ? onTileTap : undefined}
                  sortMode={sortMode}
                  drawnTileId={drawnTileId}
                  hintTileId={hintTileId}
                  selectedTileId={selectedTileId}
                  singleRow
                  availableWidth={handAvailableWidth}
                />
              </View>
            </TutorialTarget>
          </View>
          <View style={{ minWidth: YOUR_TURN_BADGE_WIDTH_STACKED, alignItems: 'flex-end' }}>
            <SortPicker mode={sortMode} onChange={onSortModeChange} compact />
          </View>
        </View>
      </View>
    </>
  );
}

interface LandscapeInfoRailProps {
  state: GameState;
  seat: Seat;
  myTurn: boolean;
  turnCountdown: number | null;
  userName: string;
  userWindGlyph: string;
  matchCode: string | null;
  viewers: number | null;
  dealerName: string;
  readyWaits: readonly MTile[];
  onOpenPlayers: () => void;
}

/**
 * Idle right-rail content — dark glass card with four stacked sections:
 *
 *  1. Self player card — coral bar + user's wind glyph + name +
 *     #CODE / SOLO badge (or viewer count). Tappable, opens the
 *     players sheet.
 *  2. ROUND — prevailing wind ring with localised name, wall depth
 *     (red when low), and dealer name.
 *  3. YOUR MELDS — small inline `MeldStrip` of the user's exposed
 *     melds (only rendered when melds.length > 0).
 *  4. Bottom — either:
 *       - the `ReadyHandBadge` pill with wait-tile glyphs when the
 *         user's 13-tile hand is at shanten 0 (regardless of whose
 *         turn it is), or
 *       - empty (no scores here — the player card's #CODE already
 *         carries the game context per the Alt D spec).
 *
 * Claim windows hide this rail entirely (see the parent shell) and
 * replace it with the full-height `ClaimBar` so the user's attention
 * belongs on the claim decision.
 */
function LandscapeInfoRail({
  state,
  seat,
  myTurn,
  turnCountdown,
  userName,
  userWindGlyph,
  matchCode,
  viewers,
  dealerName,
  readyWaits,
  onOpenPlayers,
}: LandscapeInfoRailProps) {
  const { m } = useI18n();
  const showCode = matchCode !== null && matchCode !== 'SOLO';
  const isSolo = matchCode === 'SOLO';
  const hasViewers = viewers !== null && viewers > 0;
  const lowWall = state.wall.length <= WALL_LOW_THRESHOLD;
  const ownMelds = state.melds[seat];
  // Compact 2-line ROUND header + inline wallCount on short landscape
  // viewports (`height <= 420`) to reduce vertical scroll in the rail.
  const { height } = useWindowDimensions();
  const tight = height <= 420;
  const chineseFont = useChineseFont();
  const prevailingGlyph = tableMarks(chineseFont).wind[state.prevailingWind];
  const userSeatWind = seatWindFor(state.dealer, seat);
  const wallCount = (
    <Text
      style={{
        fontSize: 10,
        fontWeight: '800',
        color: lowWall ? MENU.redHi : MENU.text,
      }}
    >
      {m.tileCount(state.wall.length)}
    </Text>
  );
  return (
    <ScrollView
      style={{
        ...RAIL_CARD,
        flex: 1,
        minHeight: 0,
      }}
      contentContainerStyle={{
        padding: tight ? 6 : 8,
        gap: tight ? 5 : 8,
      }}
      showsVerticalScrollIndicator={false}
    >
      {/* Keep the current player and timer together above online room details. */}
      <Pressable
        testID="landscape-player"
        onPress={onOpenPlayers}
        accessibilityRole="button"
        accessibilityLabel={m.openPlayers}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          paddingVertical: tight ? 4 : 6,
          paddingHorizontal: 8,
          backgroundColor: pressed ? MENU.fillHi : MENU.fill,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: MENU.hairline,
        })}
      >
        {/* Coral seat-bar — the user always sits at the bottom-position,
            so the bar reads the user's own seat colour. */}
        <View
          style={{
            width: 3,
            alignSelf: 'stretch',
            borderRadius: 2,
            backgroundColor: SEAT_COLOR.bottom,
          }}
        />
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text
              style={{
                fontFamily: 'Noto Serif TC',
                fontSize: 12,
                fontWeight: '700',
                color: MENU.gold,
              }}
            >
              {userWindGlyph}
            </Text>
            <Text
              testID="landscape-player-name"
              style={{ fontSize: 12, fontWeight: '800', color: MENU.text, flex: 1, minWidth: 0 }}
              numberOfLines={1}
            >
              {userName}
            </Text>
            {myTurn ? (
              <View
                accessibilityLabel={m.yourTurn}
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: 4,
                  backgroundColor: MENU.gold,
                  boxShadow: `0px 0px 4px ${MENU.gold}99`,
                }}
              />
            ) : null}
            {myTurn ? (
              <Text
                accessibilityLabel={
                  turnCountdown !== null ? m.secondsLeft(turnCountdown) : m.noTurnTimer
                }
                style={{ fontSize: 10, fontWeight: '800', color: MENU.gold }}
              >
                {turnCountdown !== null ? m.countdown(turnCountdown) : '∞'}
              </Text>
            ) : null}
            {isSolo ? (
              <Text
                style={{ fontSize: 10, fontWeight: '800', color: MENU.text3, letterSpacing: 1 }}
              >
                {m.solo.toUpperCase()}
              </Text>
            ) : null}
          </View>
          {showCode || hasViewers ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              {showCode ? (
                <Text
                  style={{ fontSize: 10, fontWeight: '800', color: MENU.gold, letterSpacing: 1 }}
                  numberOfLines={1}
                >
                  #{matchCode}
                </Text>
              ) : null}
              <ViewerCount viewers={viewers} />
            </View>
          ) : null}
        </View>
      </Pressable>

      {/* ROUND section */}
      <View style={{ gap: tight ? 2 : 4 }}>
        {tight ? null : (
          <Text style={RAIL_SECTION_LABEL_STYLE}>{m.roundHeading.toUpperCase()}</Text>
        )}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View
            style={{
              width: 22,
              height: 22,
              borderRadius: 11,
              backgroundColor: MENU.goldTint,
              borderWidth: 1,
              borderColor: MENU.goldEdge,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text
              style={{
                fontFamily: 'Noto Serif TC',
                fontSize: 12,
                fontWeight: '700',
                color: MENU.gold,
              }}
            >
              {prevailingGlyph}
            </Text>
          </View>
          <Text style={{ fontSize: 10, fontWeight: '700', color: MENU.text }}>
            {m.windRound(state.prevailingWind)}
          </Text>
          {tight ? (
            <>
              <View style={{ flex: 1 }} />
              {wallCount}
            </>
          ) : null}
        </View>
        {tight ? null : (
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={{ fontSize: 10, fontWeight: '700', color: MENU.text3 }}>{m.wall}</Text>
            {wallCount}
          </View>
        )}
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
          <Text style={{ fontSize: 10, fontWeight: '700', color: MENU.text3 }}>{m.dealer}</Text>
          <Text
            style={{
              fontSize: 10,
              fontWeight: '800',
              color: MENU.gold,
              flexShrink: 1,
              minWidth: 0,
            }}
            numberOfLines={1}
          >
            {dealerName}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Text style={{ fontSize: 10, fontWeight: '700', color: MENU.text3 }}>{m.yourSeat}</Text>
          <Text style={{ fontSize: 10, fontWeight: '800', color: MENU.text, letterSpacing: 0.4 }}>
            {chineseFont ? m.seatWind(userSeatWind) : m.wind[userSeatWind]}
          </Text>
        </View>
      </View>

      {/* YOUR MELDS section — only when there's something to show. */}
      {ownMelds.length > 0 ? (
        <View style={{ gap: 4 }}>
          <Text style={RAIL_SECTION_LABEL_STYLE}>{m.yourMelds.toUpperCase()}</Text>
          <MeldStrip
            melds={ownMelds}
            tileWidth={14}
            tileHeight={20}
            showKindLabel={false}
            revealConcealed
          />
        </View>
      ) : null}

      {/* Bottom section — tenpai waiting-on tiles when applicable.
          Empty when neither: the spec deliberately leaves this slot
          blank rather than backfill it with scores, since the
          player card's #CODE already carries enough game context.
          Tsumo / gang CTAs live as an absolute overlay above the
          discard pool in the parent shell, NOT in this rail — they
          need to read as time-critical actions over the centre of
          the table, not stacked at the bottom of an info card. */}
      {readyWaits.length > 0 ? (
        <TutorialTarget id="ready-hand-badge">
          <ReadyHandBadge waits={readyWaits} tileWidth={16} tileHeight={22} />
        </TutorialTarget>
      ) : null}
    </ScrollView>
  );
}
