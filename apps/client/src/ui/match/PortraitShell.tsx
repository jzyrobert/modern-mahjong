import {
  type Action,
  type GameState,
  type Tile as MTile,
  SEATS,
  type Seat,
  seatWindFor,
  tileId,
} from '@mahjong/game-logic';
import type { ReactNode } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useI18n } from '../../i18n';
import type { FeltSkin, LobbyState } from '../../state/game';
import { useGame } from '../../state/game';
import { ClaimBar } from '../ClaimBar';
import { Hand } from '../Hand';
import { portraitHandFit } from '../handFit';
import { displayHand } from '../handSort';
import { MENU } from '../menu/theme';
import { useChineseFont, WindMark } from '../tableMarks';
import { TutorialTarget } from '../tutorial/TargetRegistry';
import { CoachingHintBar } from './CoachingHintBar';
import { GameStatusBar } from './GameStatusBar';
import { MeldStrip } from './MeldStrip';
import {
  DenseOppRow,
  OPP_PLAYING_ORDER,
  YOUR_TURN_BADGE_WIDTH_COMPACT,
  YOUR_TURN_BADGE_WIDTH_STACKED,
  YourHandActiveHalo,
  YourTurnBadge,
} from './MobileShellShared';
import { ReadyHandBadge } from './ReadyHandBadge';
import { denseReadySize, readyTilesFit, THUMB_READY_MOST } from './readyFit';
import { SelfDrawActions } from './SelfDrawActions';
import { SharedDiscardPool } from './SharedDiscardPool';
import { type SortMode, SortPicker } from './SortPicker';
import type { Position } from './seatColor';
import type { SeatPlacement } from './seatPlacement';
import type { FELT_SKINS } from './skins';
import { ThumbControls } from './ThumbControls';
import { MatchMenuButton, ViewerCount } from './TopBar';
import type { ThumbSide } from './thumbHelpers';

const ACTION_PAD = 8;
const HALO_PAD = 4;
/**
 * Height kept under the hand for claims and the win and kong buttons when they
 * are placed for one thumb. Were it not always there, the hand would come down
 * under a finger that has just claimed.
 */
const THUMB_TRAY_H = 88;
/**
 * On shorter screens the tile to draw hangs down to a row above the sort
 * control, so a ready hand is told in the sort control's own row.
 */
const READY_ROW_MIN_H = 720;

interface PortraitShellProps {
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
  userWindBg: string;
  userWindFg: string;
  drawnTileId: number | null;
  hintTileId: number | null;
  selectedTileId?: number | null | undefined;
  onSelectTile?: ((id: number) => void) | undefined;
  /** Puts the player's controls under the hand, on this side. */
  thumbSide?: ThumbSide | null | undefined;
  /** Draws from the turn badge as well, whenever the tile to draw can be tapped. */
  onDraw?: (() => void) | undefined;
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
  menuOpen?: boolean | undefined;
  setMenuOpen: (open: boolean) => void;
}

/**
 * Portrait-orientation mobile body — top chrome row (combined status
 * pill with inline per-seat scores + ☰ pill), three transparent
 * `DenseOppRow` strips, shared centre discard pool, then the action
 * band (melds / claim bar / tsumo / sort picker / own hand). The
 * standalone `Scoreboard` card is no longer rendered here — its
 * content lives inside the status pill's `inlineScores` slot.
 *
 * Renders a fragment so the parent dispatcher can host the
 * SafeAreaView + overlays + ResultPanel + MatchModals. Pairs with
 * `LandscapeShell` for the alternate orientation, and with
 * `DesktopShell` for the perimeter-felt layout above the desktop
 * viewport threshold.
 */
export function PortraitShell({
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
  userWindBg,
  userWindFg,
  drawnTileId,
  hintTileId,
  selectedTileId = null,
  onSelectTile,
  thumbSide = null,
  onDraw,
  dismissCoach,
  readyWaits,
  sortMode,
  onSortModeChange,
  onAction,
  onTileTap,
  byPosition,
  seatToPosition,
  setPlayersOpen,
  menuOpen = false,
  setMenuOpen,
}: PortraitShellProps): ReactNode {
  const { m, locale } = useI18n();
  const denseReady = denseReadySize(locale, useChineseFont());
  const { width, height } = useWindowDimensions();
  const { left, right } = useSafeAreaInsets();
  const availableWidth = width - left - right - 2 * (ACTION_PAD + HALO_PAD);
  const stackedTurn = width - left - right < 360;
  const short = height < 640;
  const waitsCountOnly = !readyTilesFit(
    readyWaits.length,
    width - left - right - 2 * ACTION_PAD,
    'full',
  );
  const readyBySort = !thumbSide && readyWaits.length > 0 && height < READY_ROW_MIN_H;
  const turnBadgeW = stackedTurn ? YOUR_TURN_BADGE_WIDTH_STACKED : YOUR_TURN_BADGE_WIDTH_COMPACT;
  const handFit = portraitHandFit(
    availableWidth,
    Math.max(state.hands[seat].length, 14 - 3 * state.melds[seat].length),
    // Don't grow the hand after a claim on short phones. The melds share
    // this space with the controls and the discard pool.
    short ? { min: 30, max: 36, wrapped: 38 } : undefined,
  );
  const manualOrder = useGame((s) => s.manualOrder);
  // A tile still on its way into the hand can't be chosen yet, as in `Hand`.
  const arriving = useGame((s) =>
    s.drawAnimation?.phase === 'hold' ? tileId(s.drawAnimation.tile) : null,
  );
  // Not after a kong with that very tile, which takes it out of the hand.
  const drawArriving = state.hands[seat].some((t) => tileId(t) === arriving);
  const shownHand = thumbSide
    ? displayHand(state.hands[seat], sortMode, manualOrder).filter((t) => tileId(t) !== arriving)
    : [];
  const canDeclare = canTsumo || concealedGangTiles.length > 0 || promotedGangTiles.length > 0;
  const selfDrawActions = canDeclare ? (
    <SelfDrawActions
      seat={seat}
      canTsumo={canTsumo}
      tsumoFaan={tsumoFaan}
      concealedGangTiles={concealedGangTiles}
      promotedGangTiles={promotedGangTiles}
      onAction={onAction}
      thumbSide={thumbSide}
    />
  ) : null;
  // Solo's matchCode is the placeholder `'SOLO'`; the trailing chrome
  // renders a `SOLO` badge in its place so the user still knows what
  // kind of match they're in. Online / LAN matches keep the real
  // `#CODE`.
  const showCode = matchCode !== null && matchCode !== 'SOLO';
  const viewers = lobby?.viewers ?? null;
  const hasViewers = viewers !== null && viewers > 0;
  // GameStatusBar prefixes each non-null slot prop with a vertical
  // hairline divider. Only pass the slot when it has visible content,
  // otherwise the divider renders against nothing and the bar shows a
  // stray `│` (most visible on hand 1 solo: `… ∞ │ │ SOLO`).
  const hasScores = SEATS.some((s) => state.scoreboard[s] !== 0);
  const hasTrailing = showCode || matchCode === 'SOLO' || hasViewers;
  return (
    <>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          paddingHorizontal: 8,
          paddingTop: 8,
          // Floor for chrome → first-row separation at the no-scroll
          // start state. Trimmed (8 → 2) so the self-player status
          // pill sits closer to the opponent identity strips below
          // — the previous gap left ~12 px of dead felt between the
          // user's chrome and the next row, which read as a visible
          // band separating "you" from "the other players" on
          // narrow portrait viewports.
          paddingBottom: 2,
          backgroundColor: felt.top,
        }}
      >
        <View style={{ flex: 1, minWidth: 0 }}>
          <GameStatusBar
            windGlyph={userWindGlyph}
            windBg={userWindBg}
            windFg={userWindFg}
            name={userName}
            wallCount={state.wall.length}
            isMyTurn={myTurn}
            turnCountdown={myTurn ? turnCountdown : null}
            onPress={() => setPlayersOpen(true)}
            inlineScores={hasScores ? <InlineScores /> : null}
            trailing={
              hasTrailing ? (
                <ChromeTrailing showCode={showCode} matchCode={matchCode} viewers={viewers} />
              ) : null
            }
          />
        </View>
        {thumbSide ? null : <MatchMenuButton onPress={() => setMenuOpen(true)} />}
      </View>
      <View
        style={{
          paddingHorizontal: 8,
          // Trimmed (4 → 2) in concert with the chrome row's
          // tightened `paddingBottom` so the opponent strips sit
          // close to the self-player status pill above — total gap
          // collapses from ~12 px to ~4 px.
          paddingTop: 2,
          gap: 8,
          backgroundColor: felt.top,
        }}
      >
        {/* Opponent strips — compact 3-column horizontal bar so the
         *  shared discard pool gains ~40-50 px vertically when 0-1
         *  melds are exposed, while wrapping melds cleanly inside each
         *  seat column on narrow 320 px viewports. */}
        {byPosition ? (
          <View style={{ flexDirection: 'row', gap: 4 }}>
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
      </View>
      <View
        style={{
          flex: 1,
          minHeight: 0,
          // Tightened (12 → 8) so the discard pool inside can host
          // one more tile column on a ~412 CSS-wide phone. The
          // surrounding sections (opponent strips above, bottom
          // action zone below) match this horizontal margin for
          // visual consistency.
          paddingHorizontal: 8,
          // Tightened (8 → 4) so the pool sits closer to the
          // opponent strips above — saves ~4 px of dead felt
          // between the two.
          paddingTop: 4,
          // The visual gap between the pool's cream felt-bottom
          // card and the action zone's top border lives here, on
          // the pool side of the boundary. The action zone's
          // `paddingTop` stays small so its border sits close to
          // its first content row (YOUR MELDS, claim bar, hand,
          // …).
          paddingBottom: 6,
          backgroundColor: felt.top,
          // Relative parent for the absolute-positioned tsumo /
          // gang overlay below — the overlay anchors to the bottom
          // edge of this pool section so it visually sits over the
          // discards rather than competing with the hand row for
          // bottom-action-zone real estate.
          position: 'relative',
        }}
      >
        <View
          testID="portrait-pool"
          style={{
            flex: 1,
            backgroundColor: felt.bottom,
            borderColor: MENU.hairline,
            borderWidth: 1,
            borderRadius: 12,
            // Tightened (8 → 4) for the same reason — extra
            // horizontal interior so an additional tile column
            // fits on ~412 CSS phones.
            padding: 4,
            minHeight: 0,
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
        </View>
        {selfDrawActions && !thumbSide ? (
          <TutorialTarget
            id="tsumo-button"
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 12,
              alignItems: 'center',
              // pointerEvents on the wrapper so taps fall through
              // any empty area beside the button — the buttons
              // themselves are still tappable.
              pointerEvents: 'box-none',
            }}
          >
            {selfDrawActions}
          </TutorialTarget>
        ) : null}
      </View>

      {/* Fixed bottom action zone — own melds, sort picker, hand,
          and any active claim / tsumo / gang / result CTAs. Pinned
          so the hand strip never drifts off-screen as the discard
          pool grows. */}
      <View
        style={{
          // Matches the trimmed `paddingHorizontal: 8` on the
          // opponent and discard-pool sections above.
          paddingHorizontal: ACTION_PAD,
          // Small (4) — the breathing room between the pool and
          // the action zone is owned by the pool section's
          // `paddingBottom`, not by this one. Keeping this tight
          // means the action zone's top border sits close to its
          // first content row (YOUR MELDS / claim bar / hand)
          // rather than floating in dead felt.
          paddingTop: 4,
          paddingBottom: 4,
          gap: 4,
          backgroundColor: felt.top,
          borderTopColor: MENU.hairline,
          borderTopWidth: 1,
        }}
      >
        {state.melds[seat].length > 0 || (readyWaits.length > 0 && !thumbSide && !readyBySort) ? (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'flex-end',
              justifyContent: 'space-between',
              gap: 8,
              flexWrap: 'wrap',
            }}
          >
            {state.melds[seat].length > 0 ? (
              <View style={{ gap: 4, flexShrink: 1 }}>
                <Text
                  style={{
                    fontSize: 10,
                    fontWeight: '800',
                    color: MENU.text2,
                    letterSpacing: 0.5,
                  }}
                >
                  {m.yourMelds.toUpperCase()}
                </Text>
                <MeldStrip
                  melds={state.melds[seat]}
                  tileWidth={14}
                  tileHeight={20}
                  revealConcealed
                />
              </View>
            ) : (
              <View />
            )}
            {/* ReadyHandBadge anchored flush-right of the melds row.
                Surfaces tenpai status independent of phase — visible
                during opponent turns, claim windows, and the user's
                own pre-draw moment alike. The badge is its own self-
                gated component (returns null when waits.length === 0),
                so passing the array unconditionally is fine — the
                outer `||` keeps the whole row from rendering when
                both inputs are empty. */}
            {thumbSide || readyBySort ? null : (
              <TutorialTarget id="ready-hand-badge">
                <ReadyHandBadge waits={readyWaits} countOnly={waitsCountOnly} />
              </TutorialTarget>
            )}
          </View>
        ) : null}

        {hasClaimOption && !thumbSide ? (
          <TutorialTarget id="claim-bar">
            <ClaimBar onAction={onAction} seat={seat} />
          </TutorialTarget>
        ) : null}

        {dismissCoach ? (
          <CoachingHintBar
            state={state}
            seat={seat}
            size={short || thumbSide ? 'line' : 'card'}
            onDismiss={dismissCoach}
          />
        ) : null}

        {/* SortPicker sits flush-right above the hand so the user can
            switch sort order mid-hand without taking their eyes off
            the tiles. YOUR TURN pill sits flush-left on the same
            row when active. On a tall screen the ReadyHandBadge is
            pinned to the right of the YOUR MELDS strip; on a short
            one it stands here in place of the SortPicker, clear of
            the tile to draw (`READY_ROW_MIN_H`). */}
        {thumbSide ? null : (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 4,
              flexWrap: 'wrap',
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                minHeight: stackedTurn ? 38 : 26,
              }}
            >
              {/* Compact YOUR TURN pill (smaller font + width) so it
                  shares the row with the slim SortPicker on a 393-px
                  portrait viewport without wrapping. */}
              {myTurn ? (
                <YourTurnBadge
                  needsDraw={needsDraw}
                  compact
                  stacked={stackedTurn}
                  onDraw={onDraw}
                  // The ready badge and the coach's bar stand 4 px above.
                  tight={(readyWaits.length > 0 && !readyBySort) || dismissCoach !== null}
                />
              ) : null}
            </View>
            <View style={{ marginLeft: 'auto' }}>
              {/* Slim segmented picker — shrunk padding + smaller font
                  vs. the desktop variant; keeps the three-way affordance
                  (suit / num / manual) without collapsing to the
                  landscape's single cycle button. */}
              {readyBySort ? (
                <TutorialTarget id="ready-hand-badge">
                  <ReadyHandBadge
                    waits={readyWaits}
                    dense
                    tileWidth={18}
                    tileHeight={25}
                    countOnly={
                      !readyTilesFit(
                        readyWaits.length,
                        width - left - right - 2 * ACTION_PAD - turnBadgeW - 4,
                        denseReady,
                      )
                    }
                  />
                </TutorialTarget>
              ) : (
                <SortPicker mode={sortMode} onChange={onSortModeChange} slim />
              )}
            </View>
          </View>
        )}
        <TutorialTarget id="own-hand">
          {/* `position: 'relative'` + 4 px padding give the absolute
              halo room to breathe outward by GROWTH_PX without
              clipping. `alignSelf: 'center'` so the hand row sits
              centred across the portrait viewport rather than
              hugging the left edge — without this, the inner Hand
              shrinks to its tile-row content width but the wrapping
              flex stretched it left-aligned. The halo's still
              relative to this centred wrapper, so it tracks the
              hand correctly. */}
          <View
            style={{
              position: 'relative',
              padding: HALO_PAD,
              alignSelf: 'center',
              width: handFit.rowWidth + 2 * HALO_PAD,
            }}
          >
            {myTurn && !needsDraw ? <YourHandActiveHalo /> : null}
            <Hand
              tiles={state.hands[seat]}
              tileWidth={handFit.tileWidth}
              availableWidth={handFit.rowWidth}
              onTileClick={myTurn && state.hasDrawn ? onTileTap : undefined}
              sortMode={sortMode}
              drawnTileId={drawnTileId}
              hintTileId={hintTileId}
              selectedTileId={selectedTileId}
            />
          </View>
        </TutorialTarget>
        {thumbSide ? (
          <>
            <View
              testID="thumb-tray"
              style={{
                minHeight: THUMB_TRAY_H,
                justifyContent: 'center',
                alignItems: thumbSide === 'left' ? 'flex-start' : 'flex-end',
                gap: 4,
              }}
            >
              {hasClaimOption ? (
                <TutorialTarget id="claim-bar" style={{ width: '100%' }}>
                  <ClaimBar onAction={onAction} seat={seat} size="tray" thumbSide={thumbSide} />
                </TutorialTarget>
              ) : (
                <>
                  {myTurn ? <YourTurnBadge needsDraw={needsDraw} compact /> : null}
                  {readyWaits.length > 0 ? (
                    <View style={{ maxWidth: '100%' }}>
                      <ReadyHandBadge waits={readyWaits} countOnly={waitsCountOnly} />
                    </View>
                  ) : null}
                  {selfDrawActions}
                </>
              )}
            </View>
            <ThumbControls
              side={thumbSide}
              tiles={shownHand}
              drawnTileId={drawnTileId}
              drawArriving={drawArriving}
              selectedTileId={selectedTileId}
              turnKey={state}
              canDraw={needsDraw && state.wall.length > 0}
              canDiscard={myTurn && state.hasDrawn}
              onDraw={() => onAction({ t: 'draw', seat })}
              onSelect={(id) => onSelectTile?.(id)}
              onDiscard={onTileTap}
              sortMode={sortMode}
              onSortModeChange={onSortModeChange}
              menuOpen={menuOpen}
              onOpenMenu={() => setMenuOpen(true)}
              idle={
                hasClaimOption ? (
                  <View>
                    <ReadyHandBadge
                      waits={readyWaits}
                      dense
                      countOnly={readyWaits.length > THUMB_READY_MOST[denseReady]}
                    />
                  </View>
                ) : null
              }
            />
          </>
        ) : null}
      </View>
    </>
  );
}

interface ChromeTrailingProps {
  showCode: boolean;
  matchCode: string | null;
  viewers: number | null;
}

/**
 * `#CODE` (online / LAN) or `SOLO` (offline) badge plus the viewer
 * count, rendered inside `GameStatusBar`'s trailing slot on mobile.
 * Truly code-less matches collapse this away. The ☰ menu button
 * moved out of the bar in 2026-05 — it now sits in a sibling pill
 * on the top right so the GameStatusBar stays one row tall on phone
 * widths.
 */
function ChromeTrailing({ showCode, matchCode, viewers }: ChromeTrailingProps) {
  const { m } = useI18n();
  const isSolo = matchCode === 'SOLO';
  const hasViewers = viewers !== null && viewers > 0;
  if (!showCode && !isSolo && !hasViewers) return null;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 0 }}>
      {showCode && matchCode ? (
        <Text
          numberOfLines={1}
          style={{
            fontSize: 11,
            fontWeight: '800',
            color: MENU.gold,
            letterSpacing: 0.6,
          }}
        >
          #{matchCode}
        </Text>
      ) : null}
      {/* `SOLO` reads as an identity badge for the offline flow —
          no `#` prefix because there's nothing to share, and muted
          text instead of the gold used for shareable codes signals
          "informational, not actionable". */}
      {isSolo ? (
        <Text
          numberOfLines={1}
          style={{
            fontSize: 11,
            fontWeight: '800',
            color: MENU.text3,
            letterSpacing: 0.8,
          }}
        >
          {m.solo.toUpperCase()}
        </Text>
      ) : null}
      <ViewerCount viewers={viewers} />
    </View>
  );
}

/**
 * Inline per-seat score chips rendered inside the GameStatusBar pill,
 * replacing the standalone `Scoreboard` card. Each chip shows the
 * seat's relative wind glyph (anchored to the dealer) and the signed
 * score; the dealer's chip is red, others fade to ink2. Mirrors the
 * "skip when every score is 0" behaviour from `Scoreboard` so the
 * row doesn't carry redundant zeros at the start of a hand. Reads
 * from zustand directly so the host PortraitShell doesn't have to
 * thread scores through props.
 */
function InlineScores() {
  const state = useGame((s) => s.state);
  if (!state) return null;
  const allZero = SEATS.every((s) => state.scoreboard[s] === 0);
  if (allZero) return null;
  return (
    <View
      style={{ flexDirection: 'row', alignItems: 'center', gap: 5, flexShrink: 1, minWidth: 0 }}
    >
      {SEATS.map((s) => {
        const isDealer = s === state.dealer;
        const seatWind = seatWindFor(state.dealer, s);
        const score = state.scoreboard[s];
        const sign = score >= 0 ? '+' : '';
        return (
          <View key={s} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 2 }}>
            <Text
              style={{
                fontFamily: 'Noto Serif TC',
                fontSize: 11,
                fontWeight: '700',
                color: isDealer ? MENU.gold : MENU.text2,
              }}
            >
              <WindMark wind={seatWind} />
            </Text>
            <Text
              style={{
                fontSize: 10,
                fontWeight: '800',
                color: isDealer ? MENU.gold : MENU.text2,
              }}
            >
              {sign}
              {score}
            </Text>
          </View>
        );
      })}
    </View>
  );
}
