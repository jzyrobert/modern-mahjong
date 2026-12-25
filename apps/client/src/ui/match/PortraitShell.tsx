import {
  type Action,
  type GameState,
  type Tile as MTile,
  SEATS,
  type Seat,
  seatWindFor,
  tileId,
  tileLabel,
} from '@mahjong/game-logic';
import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { LobbyState } from '../../state/game';
import type { FeltSkin } from '../../state/game';
import { useGame } from '../../state/game';
import { ClaimBar } from '../ClaimBar';
import { Hand } from '../Hand';
import { PrimaryButton } from '../buttons';
import { COLORS, PANEL_ON_FELT } from '../colors';
import { TutorialTarget } from '../tutorial/TargetRegistry';
import { WIND_GLYPH } from '../winds';
import { GameStatusBar } from './GameStatusBar';
import { MeldStrip } from './MeldStrip';
import {
  DenseOppRow,
  OPP_PLAYING_ORDER,
  YourHandActiveHalo,
  YourTurnBadge,
} from './MobileShellShared';
import { ReadyHandBadge } from './ReadyHandBadge';
import { SharedDiscardPool } from './SharedDiscardPool';
import { type SortMode, SortPicker } from './SortPicker';
import type { Position } from './seatColor';
import type { SeatPlacement } from './seatPlacement';
import type { FELT_SKINS } from './skins';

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
  readyWaits,
  sortMode,
  onSortModeChange,
  onAction,
  onTileTap,
  byPosition,
  seatToPosition,
  setPlayersOpen,
  setMenuOpen,
}: PortraitShellProps): ReactNode {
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
          gap: 8,
          paddingHorizontal: 12,
          paddingTop: 12,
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
        <MenuPill onPress={() => setMenuOpen(true)} />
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
        {/* Opponent strips — transparent dense rows (~28 px each) so the
         *  shared discard pool gains the ~60 px previously consumed by
         *  the OppHandStrip cream cards. Bot label sits next to the
         *  name, before the flex spacer, so countdowns stay right-aligned
         *  without competing for prominence with the player identity. */}
        {byPosition ? (
          <View style={{ flexDirection: 'column', gap: 3 }}>
            {OPP_PLAYING_ORDER.map((pos) => {
              const placement = byPosition[pos];
              const seatAbout = aboutToDraw && nextDrawerSeat === placement.seat;
              return (
                <DenseOppRow
                  key={pos}
                  placement={placement}
                  state={state}
                  lobby={lobby}
                  aboutToDraw={seatAbout}
                  drawCountdown={seatAbout ? drawCountdown : null}
                  turnCountdown={turnCountdown}
                />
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
          paddingBottom: 8,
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
          style={{
            flex: 1,
            backgroundColor: felt.bottom,
            borderColor: 'rgba(255,255,255,0.12)',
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
              discardOrder={state.discardOrder}
              seatToPosition={seatToPosition}
              latestId={latestDiscardId}
            />
          </TutorialTarget>
        </View>
        {canTsumo || concealedGangTiles.length > 0 || promotedGangTiles.length > 0 ? (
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
            <View
              pointerEvents="box-none"
              style={{
                flexDirection: 'row',
                gap: 8,
                flexWrap: 'wrap',
                justifyContent: 'center',
              }}
            >
              {canTsumo ? (
                <PrimaryButton onPress={() => onAction({ t: 'declareWin', seat, selfDraw: true })}>
                  {tsumoFaan !== null
                    ? `Declare win (tsumo, ${tsumoFaan} faan)`
                    : 'Declare win (tsumo)'}
                </PrimaryButton>
              ) : null}
              {concealedGangTiles.map((tile) => (
                <PrimaryButton
                  key={`cg-${tileId(tile)}`}
                  onPress={() => onAction({ t: 'declareGangConcealed', seat, tile })}
                >
                  {concealedGangTiles.length > 1
                    ? `Declare gang (${tileLabel(tile)})`
                    : 'Declare gang'}
                </PrimaryButton>
              ))}
              {promotedGangTiles.length > 0 ? (
                <TutorialTarget id="promote-gang">
                  <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                    {promotedGangTiles.map((tile) => (
                      <PrimaryButton
                        key={`pg-${tileId(tile)}`}
                        onPress={() => onAction({ t: 'declareGangPromoted', seat, tile })}
                      >
                        {promotedGangTiles.length > 1
                          ? `Promote gang (${tileLabel(tile)})`
                          : 'Promote gang'}
                      </PrimaryButton>
                    ))}
                  </View>
                </TutorialTarget>
              ) : null}
            </View>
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
          paddingHorizontal: 8,
          // Small (4) — the breathing room between the pool and
          // the action zone is owned by the pool section's
          // `paddingBottom`, not by this one. Keeping this tight
          // means the action zone's top border sits close to its
          // first content row (YOUR MELDS / claim bar / hand)
          // rather than floating in dead felt.
          paddingTop: 4,
          paddingBottom: 4,
          gap: 8,
          backgroundColor: felt.top,
          borderTopColor: 'rgba(0,0,0,0.12)',
          borderTopWidth: 1,
        }}
      >
        {state.melds[seat].length > 0 || readyWaits.length > 0 ? (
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
                    color: 'rgba(255,255,255,0.7)',
                    letterSpacing: 0.5,
                  }}
                >
                  YOUR MELDS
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
            <TutorialTarget id="ready-hand-badge">
              <ReadyHandBadge waits={readyWaits} />
            </TutorialTarget>
          </View>
        ) : null}

        {hasClaimOption ? (
          <TutorialTarget id="claim-bar">
            <ClaimBar onAction={onAction} seat={seat} />
          </TutorialTarget>
        ) : null}

        {/* SortPicker sits flush-right above the hand so the user can
            switch sort order mid-hand without taking their eyes off
            the tiles. YOUR TURN pill sits flush-left on the same
            row when active. The ReadyHandBadge no longer lives on
            this row — it's pinned to the right of the YOUR MELDS
            strip so it stays visible regardless of whose turn it
            is, and so it doesn't have to compete with the YOUR TURN
            pill for the same flush-left slot. */}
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
            {/* Compact YOUR TURN pill (smaller font + width) so it
                shares the row with the slim SortPicker on a 393-px
                portrait viewport without wrapping. */}
            {myTurn ? <YourTurnBadge needsDraw={needsDraw} compact /> : null}
          </View>
          <View style={{ marginLeft: 'auto' }}>
            {/* Slim segmented picker — shrunk padding + smaller font
                vs. the desktop variant; keeps the three-way affordance
                (suit / num / manual) without collapsing to the
                landscape's single cycle button. */}
            <SortPicker mode={sortMode} onChange={onSortModeChange} slim />
          </View>
        </View>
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
          <View style={{ position: 'relative', padding: 4, alignSelf: 'center' }}>
            {myTurn && !needsDraw ? <YourHandActiveHalo /> : null}
            <Hand
              tiles={state.hands[seat]}
              onTileClick={myTurn && state.hasDrawn ? onTileTap : undefined}
              sortMode={sortMode}
              drawnTileId={drawnTileId}
              hintTileId={hintTileId}
              selectedTileId={selectedTileId}
            />
          </View>
        </TutorialTarget>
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
  const isSolo = matchCode === 'SOLO';
  const hasViewers = viewers !== null && viewers > 0;
  if (!showCode && !isSolo && !hasViewers) return null;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      {showCode && matchCode ? (
        <Text
          style={{
            fontSize: 11,
            fontWeight: '800',
            color: COLORS.red,
            letterSpacing: 1.2,
          }}
        >
          #{matchCode}
        </Text>
      ) : null}
      {/* `SOLO` reads as an identity badge for the offline flow —
          no `#` prefix because there's nothing to share, and the
          ink3 grey instead of the red used for shareable codes
          signals "informational, not actionable". */}
      {isSolo ? (
        <Text
          style={{
            fontSize: 11,
            fontWeight: '800',
            color: COLORS.ink3,
            letterSpacing: 1.2,
          }}
        >
          SOLO
        </Text>
      ) : null}
      {viewers && viewers > 0 ? (
        <Text style={{ fontSize: 11, color: COLORS.ink3, fontWeight: '600' }}>👁 {viewers}</Text>
      ) : null}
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
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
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
                color: isDealer ? COLORS.red : COLORS.ink2,
              }}
            >
              {WIND_GLYPH[seatWind]}
            </Text>
            <Text
              style={{
                fontSize: 10,
                fontWeight: '800',
                color: isDealer ? COLORS.red : COLORS.ink2,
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

/**
 * Standalone ☰ pill rendered next to `GameStatusBar` on mobile.
 * Hosts its own background so it can sit outside the status pill
 * — keeping the GameStatusBar a single row even with `YOUR TURN`
 * surfaced.
 */
function MenuPill({ onPress }: { onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="Open menu"
      style={({ pressed }) => ({
        paddingHorizontal: 12,
        paddingVertical: 7,
        ...PANEL_ON_FELT,
        ...(pressed ? { backgroundColor: COLORS.creamLow } : null),
      })}
    >
      <Text style={{ fontSize: 16, fontWeight: '700', color: COLORS.ink }}>☰</Text>
    </Pressable>
  );
}
