import type { Action, GameState, Tile as MTile, Seat } from '@mahjong/game-logic';
import { Platform, ScrollView, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { TransportStatus } from '../../net/transport';
import type { FeltSkin, LobbyState } from '../../state/game';
import { compactResultTileWidth } from '../handFit';
import { ResultPanel } from '../ResultPanel';
import { TutorialTarget } from '../tutorial/TargetRegistry';
import { ChatBubbles } from './ChatBubbles';
import { ClaimAnnouncementToast } from './ClaimAnnouncementToast';
import { ClaimMissedToast } from './ClaimMissedToast';
import { ConnectionBanner } from './ConnectionBanner';
import { DrawTileOverlay } from './DrawTileOverlay';
import { LandscapeShell } from './LandscapeShell';
import { MatchModals } from './MatchModals';
import { MobileDrawCue } from './MobileDrawCue';
import { PortraitShell } from './PortraitShell';
import type { SortMode } from './SortPicker';
import type { Position } from './seatColor';
import type { SeatPlacement } from './seatPlacement';
import type { FELT_SKINS } from './skins';

interface MobileShellProps {
  state: GameState;
  seat: Seat;
  lobby: LobbyState | null;
  matchCode: string | null;
  felt: (typeof FELT_SKINS)[FeltSkin];
  isHost: boolean;
  myTurn: boolean;
  needsDraw: boolean;
  canTsumo: boolean;
  /** Faan the user would score by declaring tsumo right now — surfaced
   *  on the "Declare win" label so they can decide whether to commit.
   *  Null when `canTsumo` is false. */
  tsumoFaan: number | null;
  concealedGangTiles: readonly MTile[];
  promotedGangTiles: readonly MTile[];
  connectionStatus?: 'idle' | TransportStatus | undefined;
  reconnectAttempt?: number | undefined;
  reconnectExhausted?: boolean | undefined;
  onReconnect?: (() => void) | undefined;
  hasClaimOption: boolean;
  /** Seat that would draw next once claims resolve. Drives the
   *  "next about to draw" gold halo on the next-seat's `OppHandStrip`
   *  badge. `null` outside `awaitingClaims`. */
  nextDrawerSeat: Seat | null;
  /** True once `pendingClaims.deadlineMs` has elapsed. */
  aboutToDraw: boolean;
  /** Whole seconds until `hardDeadlineMs` once `softExpiryMs` is crossed. */
  drawCountdown: number | null;
  /** Whole seconds until `state.turnDeadlineMs` for the active seat —
   *  `null` when the rule is off, in solo, or outside `phase: 'turn'`. */
  turnCountdown: number | null;
  latestDiscardId: number | null;
  /** Identity surfaced in the GameStatusBar pill — pre-computed in
   *  `Match.tsx` (user's own name + seat wind glyph + accent colour);
   *  the shells just forward it through. */
  userName: string;
  userWindGlyph: string;
  userWindBg: string;
  userWindFg: string;
  drawnTileId: number | null;
  /** When non-null, `Hand` highlights the matching `tileId` as the
   *  heuristic ranker's recommended discard. */
  hintTileId: number | null;
  selectedTileId?: number | null | undefined;
  /** Sends the coach's bar away; `null` while the coach has nothing to say. */
  dismissCoach: (() => void) | null;
  /** Distinct wait faces when the user's concealed hand is at shanten
   *  0 (聽牌). Empty array → no badge rendered. */
  readyWaits: readonly MTile[];
  sortMode: SortMode;
  onSortModeChange: (m: SortMode) => void;
  onAction: (a: Action) => void;
  onLeave: () => void;
  onSendChat: (text: string) => void;
  onTileTap: (t: MTile) => void;
  /** `null` when the layout helper hasn't run (transport between
   *  hands). The shell omits the per-seat strips in that case. */
  byPosition: Record<Position, SeatPlacement> | null;
  seatToPosition: Record<Seat, Position>;
  /** True when the viewport is a landscape phone (width > height but
   *  still below the desktop threshold). Flattens the 3 opponent
   *  strips into a single horizontal row so the discard pool keeps
   *  vertical real estate — vertical-stack opp strips otherwise eat
   *  ~150 px and crush the flex middle to zero on a ~393 px landscape. */
  isLandscape: boolean;
  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;
  logOpen: boolean;
  setLogOpen: (open: boolean) => void;
  referenceOpen: boolean;
  setReferenceOpen: (open: boolean) => void;
  scoringOpen: boolean;
  setScoringOpen: (open: boolean) => void;
  playersOpen: boolean;
  setPlayersOpen: (open: boolean) => void;
  menuOpen: boolean;
  setMenuOpen: (open: boolean) => void;
}

/**
 * Mobile match body dispatcher. Picks `PortraitShell` or
 * `LandscapeShell` based on `isLandscape` and hosts the shared
 * overlay surface (chat bubbles, claim toasts, draw-tile overlay,
 * the absolute-positioned `ResultPanel` between-hand summary, and
 * the `MatchModals` bottom-sheet container).
 *
 * Split out of `Match.tsx` to keep that file as a thin orchestrator;
 * pairs with `DesktopShell.tsx` for the perimeter-felt layout above
 * the desktop viewport threshold (see `Match.tsx`).
 *
 * The chrome row + scroll body + bottom band live inside the
 * orientation-specific shells. The outer felt-coloured `View` wraps
 * the SafeAreaView here so the background extends beneath the
 * safe-area inset, including the extra space when the URL bar retracts.
 */
export function MobileShell(props: MobileShellProps) {
  const { width } = useWindowDimensions();
  const {
    state,
    seat,
    lobby,
    matchCode,
    felt,
    isHost,
    myTurn,
    needsDraw,
    canTsumo,
    tsumoFaan,
    concealedGangTiles,
    promotedGangTiles,
    connectionStatus = 'open',
    reconnectAttempt = 0,
    reconnectExhausted = false,
    onReconnect,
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
    dismissCoach,
    readyWaits,
    sortMode,
    onSortModeChange,
    onAction,
    onLeave,
    onSendChat,
    onTileTap,
    byPosition,
    seatToPosition,
    isLandscape,
    settingsOpen,
    setSettingsOpen,
    logOpen,
    setLogOpen,
    referenceOpen,
    setReferenceOpen,
    scoringOpen,
    setScoringOpen,
    playersOpen,
    setPlayersOpen,
    menuOpen,
    setMenuOpen,
  } = props;
  const resolved = Boolean(state.lastResult);

  return (
    <View style={{ flex: 1, backgroundColor: felt.top }}>
      <SafeAreaView style={{ flex: 1, backgroundColor: felt.top }}>
        <ConnectionBanner
          status={connectionStatus}
          isSolo={matchCode === 'SOLO'}
          reconnectAttempt={reconnectAttempt}
          reconnectExhausted={reconnectExhausted}
          onReconnect={onReconnect}
          onLeave={onLeave}
        />
        <View
          testID="mobile-table-backdrop"
          style={{ flex: 1 }}
          aria-hidden={resolved || undefined}
          accessibilityElementsHidden={resolved}
          importantForAccessibility={resolved ? 'no-hide-descendants' : 'auto'}
          {...(Platform.OS === 'web' && resolved ? ({ inert: true } as object) : null)}
        >
          {isLandscape ? (
            <LandscapeShell
              state={state}
              seat={seat}
              lobby={lobby}
              matchCode={matchCode}
              felt={felt}
              myTurn={myTurn}
              needsDraw={needsDraw}
              canTsumo={canTsumo}
              tsumoFaan={tsumoFaan}
              concealedGangTiles={concealedGangTiles}
              promotedGangTiles={promotedGangTiles}
              hasClaimOption={hasClaimOption}
              nextDrawerSeat={nextDrawerSeat}
              aboutToDraw={aboutToDraw}
              drawCountdown={drawCountdown}
              turnCountdown={turnCountdown}
              latestDiscardId={latestDiscardId}
              userName={userName}
              userWindGlyph={userWindGlyph}
              drawnTileId={drawnTileId}
              hintTileId={hintTileId}
              selectedTileId={selectedTileId}
              dismissCoach={dismissCoach}
              readyWaits={readyWaits}
              sortMode={sortMode}
              onSortModeChange={onSortModeChange}
              onAction={onAction}
              onTileTap={onTileTap}
              byPosition={byPosition}
              seatToPosition={seatToPosition}
              setPlayersOpen={setPlayersOpen}
              setMenuOpen={setMenuOpen}
            />
          ) : (
            <PortraitShell
              state={state}
              seat={seat}
              lobby={lobby}
              matchCode={matchCode}
              felt={felt}
              myTurn={myTurn}
              needsDraw={needsDraw}
              canTsumo={canTsumo}
              tsumoFaan={tsumoFaan}
              concealedGangTiles={concealedGangTiles}
              promotedGangTiles={promotedGangTiles}
              hasClaimOption={hasClaimOption}
              nextDrawerSeat={nextDrawerSeat}
              aboutToDraw={aboutToDraw}
              drawCountdown={drawCountdown}
              turnCountdown={turnCountdown}
              latestDiscardId={latestDiscardId}
              userName={userName}
              userWindGlyph={userWindGlyph}
              userWindBg={userWindBg}
              userWindFg={userWindFg}
              drawnTileId={drawnTileId}
              hintTileId={hintTileId}
              selectedTileId={selectedTileId}
              dismissCoach={dismissCoach}
              readyWaits={readyWaits}
              sortMode={sortMode}
              onSortModeChange={onSortModeChange}
              onAction={onAction}
              onTileTap={onTileTap}
              byPosition={byPosition}
              seatToPosition={seatToPosition}
              setPlayersOpen={setPlayersOpen}
              setMenuOpen={setMenuOpen}
            />
          )}

          {/* Floating emote bubbles overlay (absolute-positioned). */}
          <ChatBubbles seatToPosition={seatToPosition} />
          <ClaimMissedToast />
          <ClaimAnnouncementToast />
          {/* Centre-of-felt draw cue + the post-tap flip/fly overlay.
            Both anchor at the same screen rect (`viewportW/2`,
            `viewportH*0.4`, 64×88), so the cue unmounts and the
            popup mounts at the same coordinates — the tap reads as
            "this tile flipped and flew into my hand" rather than
            "I tapped over there and a thing happened in the middle". */}
          <MobileDrawCue
            tile={needsDraw && state.wall.length > 0 ? state.wall[state.wall.length - 1]! : null}
            onPress={() => onAction({ t: 'draw', seat })}
          />
        </View>
        <DrawTileOverlay />

        {/* ResultPanel — between-hand summary. Lifted out of the
            scrollable middle so it can overlay the felt cleanly when
            present. Wrapped in a ScrollView because in landscape (≤
            ~393 px tall) the panel's win summary + winning hand +
            rule editor + button row are taller than the viewport
            and would otherwise clip top-and-bottom with no way to
            reach the "Start next hand" button. `flexGrow: 1` on the
            content container keeps `justifyContent: 'center'`
            working when the content does fit. */}
        {state.lastResult ? (
          <ScrollView
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              top: 0,
              backgroundColor: 'rgba(0,0,0,0.55)',
            }}
            contentContainerStyle={{
              flexGrow: 1,
              justifyContent: 'center',
              padding: 16,
            }}
          >
            {/* Wrap in TutorialTarget so the `scoring-intro` /
                `yaku-gallery` lessons can anchor their captions to
                the panel rect rather than overlapping it with a
                centered card. The target only registers while
                `state.lastResult` is set (this branch only renders
                in that case), so the rect mounts/unmounts cleanly.
                On landscape phones the panel is capped to ~480 px
                wide so the tutorial caption has a clear side strip
                to dock into without occluding the winning-hand row
                at the top of the panel. Portrait stays full-width
                — its panel content (large win heading + wide 13-
                tile concealed row + rule grid) reads cleanest
                using the full viewport, and the caption falls back
                to a bottom-dock that leaves the panel's top
                exposed. */}
            <View
              style={isLandscape ? { alignSelf: 'center', maxWidth: 440, width: '100%' } : null}
            >
              <TutorialTarget id="result-panel">
                {/* Outer gutter, compact panel padding and border on both sides. */}
                <ResultPanel
                  compact
                  handTileWidth={compactResultTileWidth(width - 2 * (16 + 14 + 1))}
                  onAction={onAction}
                  mySeat={seat}
                  isHost={isHost}
                  onLeave={onLeave}
                />
              </TutorialTarget>
            </View>
          </ScrollView>
        ) : null}

        {/* The persistent emote bar that lives on the desktop felt is
            folded into `MenuSheet` here — see `onSendChat` below.
            Keeps the mobile body to play-relevant rows only. */}
        <MatchModals
          mySeat={seat}
          settingsOpen={settingsOpen}
          setSettingsOpen={setSettingsOpen}
          logOpen={logOpen}
          setLogOpen={setLogOpen}
          referenceOpen={referenceOpen}
          setReferenceOpen={setReferenceOpen}
          scoringOpen={scoringOpen}
          setScoringOpen={setScoringOpen}
          playersOpen={playersOpen}
          setPlayersOpen={setPlayersOpen}
          menuOpen={menuOpen}
          setMenuOpen={setMenuOpen}
          onLeave={onLeave}
          onSendChat={onSendChat}
        />
      </SafeAreaView>
    </View>
  );
}
