import { type GameState, SEATS, type Seat, tileId } from '@mahjong/game-logic';
import { Component, type ErrorInfo, type ReactNode, useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useI18n } from '../../i18n';
import type { TransportStatus } from '../../net/transport';
import type { LobbyState } from '../../state/game';
import { nameForSeat, useGame } from '../../state/game';
import { ReplayTable3D } from '../../three/entry';
import { hasWebGL2, resolveRenderer } from '../../three/renderer';
import { FullscreenPrompt } from '../FullscreenPrompt';
import { glass, MENU } from '../menu/theme';
import { Scoreboard } from '../Scoreboard';
import { TouchTarget } from '../TouchTarget';
import { WIND_GLYPH } from '../winds';
import { ConnectionBanner } from './ConnectionBanner';
import { GameStatusBar } from './GameStatusBar';
import { OppHandStrip } from './OppHandStrip';
import { PlayersSheet } from './PlayersSheet';
import { SharedDiscardPool } from './SharedDiscardPool';
import type { Position } from './seatColor';
import { layoutFor, type SeatPlacement } from './seatPlacement';
import { FELT_SKINS } from './skins';
import {
  activeDvrFrame,
  createSpectatorDvr,
  jumpToLive,
  pushLiveFrame,
  stepBackward,
  stepForward,
} from './spectatorDvr';
import { ViewerCount } from './TopBar';

/** Spectator's identity slot — jade/gold tint matching the glass HUD. */
const SPECTATOR_WIND_BG = MENU.goldTint;
const SPECTATOR_WIND_FG = MENU.goldHi;

interface SpectatorViewProps {
  /** Engine state at the latest delta. */
  state: GameState;
  lobby: LobbyState | null;
  matchCode: string | null;
  connectionStatus?: 'idle' | TransportStatus | undefined;
  reconnectAttempt?: number | undefined;
  reconnectExhausted?: boolean | undefined;
  onReconnect?: (() => void) | undefined;
  onLeave: () => void;
}

/**
 * Read-only watch UI.
 *
 * On web when the renderer resolves to 3D and WebGL2 is available, renders
 * the live `ReplayTable3D` table (anchored behind the dealer with all hands
 * concealed) behind a floating glass-friendly status header + scoreboard +
 * result banner, with a one-tap toggle to switch to 2D. Browsers without
 * WebGL2 open the same controls with the lightweight table.
 */
export function SpectatorView({
  state,
  lobby,
  matchCode,
  connectionStatus = 'open',
  reconnectAttempt = 0,
  reconnectExhausted = false,
  onReconnect,
  onLeave,
}: SpectatorViewProps) {
  const feltSkin = useGame((s) => s.settings.felt);
  const rendererSetting = useGame((s) => s.settings.renderer);
  const recentFrames = useGame((s) => s.spectatorRecentFrames);
  const { t, m } = useI18n();
  const felt = FELT_SKINS[feltSkin];
  const { width, height } = useWindowDimensions();
  const [playersOpen, setPlayersOpen] = useState(false);
  // Keep the room code in the status bar. Move the watching label to
  // the actions row on phones to leave space for the dealer's name.
  const stackHeader = width < 520;
  const narrowStatus = !stackHeader && width < 700;
  const sideRail = width >= 540;
  const pairSeats = !sideRail && height < 700;
  const short = width > height && height < 540;
  const [preferClassic, setPreferClassic] = useState(false);
  const [webglFailed, setWebglFailed] = useState(false);
  const [dvr, setDvr] = useState(() => createSpectatorDvr(state, recentFrames));

  useEffect(() => {
    setDvr((prev) => pushLiveFrame(prev, state));
  }, [state]);

  useEffect(() => {
    if (recentFrames && recentFrames.length > 0) {
      setDvr((prev) => (prev.frames.length <= 1 ? createSpectatorDvr(state, recentFrames) : prev));
    }
  }, [recentFrames, state]);

  const dvrView = useMemo(() => activeDvrFrame(dvr), [dvr]);
  const viewState = dvrView.state;

  const can3D =
    Platform.OS === 'web' &&
    resolveRenderer(rendererSetting) === '3d' &&
    hasWebGL2() &&
    ReplayTable3D !== null &&
    !webglFailed;
  const show3D = can3D && !preferClassic;

  // POV seat — dealer anchors the four strips so the layout has a
  // stable "bottom of the table." `layoutFor` returns the positions
  // (top/right/bottom/left) relative to whichever seat is asked for.
  // Derived lookups (seat → placement, seat → position) are memoised
  // off the same `placements` array so a state delta that didn't
  // change the dealer doesn't re-allocate the maps.
  const { placementBySeat, seatToPosition } = useMemo(() => {
    const placements = layoutFor(viewState.dealer, viewState.dealer);
    const byPlacement = {} as Record<Seat, SeatPlacement>;
    const byPosition = {} as Record<Seat, Position>;
    for (const p of placements) {
      byPlacement[p.seat] = p;
      byPosition[p.seat] = p.position;
    }
    return { placementBySeat: byPlacement, seatToPosition: byPosition };
  }, [viewState.dealer]);

  const dealerName =
    lobby?.players.find((p) => p.seat === viewState.dealer)?.displayName ??
    m.seat(viewState.dealer);
  const latestDiscardId =
    viewState.phase === 'awaitingClaims' && viewState.lastDiscard
      ? tileId(viewState.lastDiscard.tile)
      : null;
  const showCode = matchCode !== null && matchCode !== 'SOLO';
  const viewers = lobby?.viewers ?? null;

  const dvrBar =
    dvrView.totalFrames > 1 ? (
      <SpectatorDvrBar
        isLive={dvrView.isLive}
        turnsBehind={dvrView.turnsBehind}
        canStepBack={dvrView.canStepBack}
        canStepForward={dvrView.canStepForward}
        liveLabel={t.dvrLive}
        jumpLabel={t.dvrJumpToLive}
        backLabel={t.dvrStepBack}
        forwardLabel={t.dvrStepForward}
        onStepBack={() => setDvr((prev) => stepBackward(prev))}
        onStepForward={() => setDvr((prev) => stepForward(prev))}
        onJumpToLive={() => setDvr((prev) => jumpToLive(prev))}
      />
    ) : null;

  const headerBar = (
    <View
      testID="spectator-header"
      style={{
        flexDirection: stackHeader ? 'column' : 'row',
        alignItems: stackHeader ? 'stretch' : 'center',
        gap: 6,
        paddingHorizontal: short || stackHeader ? 8 : 12,
        paddingVertical: short ? 4 : 8,
      }}
    >
      <View style={stackHeader ? undefined : { flex: 1, minWidth: 0 }}>
        <GameStatusBar
          windGlyph={WIND_GLYPH[viewState.prevailingWind]}
          windBg={SPECTATOR_WIND_BG}
          windFg={SPECTATOR_WIND_FG}
          name={dealerName}
          wallCount={viewState.wall.length}
          isMyTurn={false}
          compact={narrowStatus}
          onPress={() => setPlayersOpen(true)}
          trailing={
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              {!stackHeader && <WatchingBadge />}
              {showCode && (
                <Text
                  style={{ fontSize: 11, fontWeight: '800', color: MENU.gold, letterSpacing: 1 }}
                >
                  #{matchCode}
                </Text>
              )}
              <ViewerCount viewers={viewers} />
            </View>
          }
        />
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        {stackHeader && (
          <View style={{ flexGrow: 1, alignItems: 'flex-start' }}>
            <WatchingBadge />
          </View>
        )}
        {can3D && (
          <SpectatorActionButton
            testID="spectator-toggle-view"
            onPress={() => setPreferClassic((v) => !v)}
          >
            {show3D ? m.classicView : m.tableView}
          </SpectatorActionButton>
        )}
        <SpectatorActionButton testID="spectator-leave" onPress={onLeave}>
          {m.stopWatching}
        </SpectatorActionButton>
        <FullscreenPrompt inline="table" />
      </View>
    </View>
  );

  // The compact 2D table gives discards their own scroll region. On short
  // screens a column of four players, melds and scores can fill the screen.
  const board = !show3D ? (
    <View
      testID="spectator-2d-board"
      style={{
        flex: 1,
        minHeight: 0,
        marginHorizontal: 8,
        borderWidth: 1,
        borderColor: MENU.goldEdge,
        backgroundColor: felt.top,
        borderRadius: 16,
        padding: short || stackHeader ? 8 : 14,
        flexDirection: sideRail ? 'row' : 'column',
        gap: 8,
      }}
    >
      <ScrollView
        testID="spectator-seats"
        style={
          sideRail
            ? { flexGrow: 0, width: Math.min(300, Math.max(190, width * 0.29)) }
            : { flexGrow: 0, maxHeight: '46%' }
        }
        contentContainerStyle={{ gap: 6, padding: 2 }}
      >
        <ResultBanner state={viewState} lobby={lobby} />
        <Scoreboard state={viewState} />
        <View style={{ flexDirection: pairSeats ? 'row' : 'column', flexWrap: 'wrap', gap: 6 }}>
          {SEATS.map((seat) => {
            const placement = placementBySeat[seat];
            return (
              <View
                key={seat}
                style={pairSeats ? { flexBasis: '47%', flexGrow: 1, minWidth: 0 } : undefined}
              >
                <OppHandStrip
                  seat={seat}
                  seatWind={placement.seatWind}
                  position={placement.position}
                  lobby={lobby}
                  melds={viewState.melds[seat]}
                  revealConcealed={viewState.phase === 'resolved'}
                  isActive={viewState.turn === seat && viewState.phase === 'turn'}
                  compact={pairSeats}
                />
              </View>
            );
          })}
        </View>
      </ScrollView>
      <View
        testID="spectator-discards"
        style={{
          flex: 1,
          minWidth: 0,
          minHeight: 0,
          backgroundColor: felt.bottom,
          borderColor: MENU.hairline,
          borderWidth: 1,
          borderRadius: 12,
          padding: 8,
        }}
      >
        <SharedDiscardPool
          dealer={viewState.dealer}
          lobby={lobby}
          discardOrder={viewState.discardOrder}
          seatToPosition={seatToPosition}
          latestId={latestDiscardId}
        />
      </View>
    </View>
  ) : null;

  return (
    <View
      testID={show3D ? 'spectator-3d-shell' : 'spectator-2d-shell'}
      style={{ flex: 1, backgroundColor: MENU.void0 }}
    >
      {show3D && ReplayTable3D && (
        <View
          style={{
            position: 'absolute',
            top: short ? 12 : 0,
            right: 0,
            bottom: short ? 26 : 0,
            left: 0,
          }}
        >
          <Spectator3DErrorBoundary onError={() => setWebglFailed(true)}>
            <ReplayTable3D
              state={viewState}
              me={viewState.dealer}
              revealAll={false}
              concealOwn={viewState.phase !== 'resolved'}
              drawnTileId={null}
              latestDiscardId={latestDiscardId}
              topInset={0}
              onFatal={() => setWebglFailed(true)}
            />
          </Spectator3DErrorBoundary>
        </View>
      )}
      <SafeAreaView style={{ flex: 1 }} pointerEvents="box-none">
        <ConnectionBanner
          status={connectionStatus}
          isSolo={matchCode === 'SOLO'}
          reconnectAttempt={reconnectAttempt}
          reconnectExhausted={reconnectExhausted}
          onReconnect={onReconnect}
          onLeave={onLeave}
        />
        {headerBar}
        {board ?? <View pointerEvents="none" style={{ flex: 1 }} />}
        <View
          pointerEvents="box-none"
          style={{
            paddingHorizontal: 8,
            paddingVertical: short ? 4 : 8,
            gap: 6,
            // Keep the table still when the first live update enables rewind.
            minHeight: short ? 58 : 66,
            alignItems: 'center',
            justifyContent: 'center',
            flexDirection: sideRail ? 'row' : 'column',
            flexWrap: 'wrap',
          }}
        >
          {dvrBar}
          {show3D && <Scoreboard state={viewState} />}
          {show3D && <ResultBanner state={viewState} lobby={lobby} />}
        </View>
        {playersOpen && (
          <PlayersSheet
            open
            mySeat={null}
            frame={viewState}
            onClose={() => setPlayersOpen(false)}
          />
        )}
      </SafeAreaView>
    </View>
  );
}

function SpectatorActionButton({
  testID,
  onPress,
  children,
}: {
  testID?: string;
  onPress: () => void;
  children: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => ({
        ...glass({ radius: 10, quiet: true }),
        minHeight: 44,
        paddingHorizontal: 10,
        justifyContent: 'center',
        borderColor: pressed ? MENU.goldEdge : MENU.hairline,
        backgroundColor: pressed ? MENU.fillHi : MENU.glassBg,
      })}
    >
      <Text style={{ fontSize: 12, fontWeight: '700', color: MENU.text }}>{children}</Text>
    </Pressable>
  );
}

function WatchingBadge() {
  const { m } = useI18n();
  return (
    <View
      style={{
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 6,
        backgroundColor: MENU.goldTint,
        borderWidth: 1,
        borderColor: MENU.goldEdge,
      }}
    >
      <Text style={{ fontSize: 9, fontWeight: '900', color: MENU.goldHi, letterSpacing: 1 }}>
        {m.watching.toUpperCase()}
      </Text>
    </View>
  );
}

/**
 * Compact between-hand summary for the spectator. Shows the result
 * line ("X wins for N faan" / "Drawn — wall empty") without the
 * play-restart affordances the seated `ResultPanel` carries. The
 * spectator hasn't joined a lobby roster, so winners are labelled by
 * seat number — matches the seated `ResultPanel`'s fallback.
 */
function ResultBanner({ state, lobby }: { state: GameState; lobby: LobbyState | null }) {
  const { t, m } = useI18n();
  if (!state.lastResult) return null;
  const r = state.lastResult;
  const label =
    r.kind === 'draw'
      ? t.drawnWallEmpty
      : m.wonInBrief(nameForSeat(lobby, r.winner, m.seat), r.faan, r.selfDraw);
  return (
    <View
      style={{
        ...glass({ radius: 10 }),
        paddingVertical: 10,
        paddingHorizontal: 14,
        borderColor: MENU.goldEdge,
      }}
    >
      <Text style={{ fontSize: 13, fontWeight: '900', color: MENU.text, letterSpacing: 0.4 }}>
        {label}
      </Text>
    </View>
  );
}

class Spectator3DErrorBoundary extends Component<
  { onError: () => void; children: ReactNode },
  { hasError: boolean }
> {
  override state = { hasError: false };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.warn('Spectator 3D table failed; falling back to 2D:', error, info.componentStack);
    this.props.onError();
  }

  override render(): ReactNode {
    if (this.state.hasError) return null;
    return this.props.children;
  }
}

interface SpectatorDvrBarProps {
  isLive: boolean;
  turnsBehind: number;
  canStepBack: boolean;
  canStepForward: boolean;
  liveLabel: string;
  jumpLabel: string;
  backLabel: string;
  forwardLabel: string;
  onStepBack: () => void;
  onStepForward: () => void;
  onJumpToLive: () => void;
}

function SpectatorDvrBar({
  isLive,
  turnsBehind,
  canStepBack,
  canStepForward,
  liveLabel,
  jumpLabel,
  backLabel,
  forwardLabel,
  onStepBack,
  onStepForward,
  onJumpToLive,
}: SpectatorDvrBarProps) {
  const { m } = useI18n();
  const bg = MENU.glassSolid;
  const border = MENU.hairline;
  const fg = MENU.text;
  const btnBg = MENU.fillHi;
  const liveBg = isLive ? MENU.successTint : MENU.goldTint;
  const liveColor = isLive ? MENU.successHi : MENU.goldHi;
  const position = isLive ? liveLabel : `${m.turnsBehind(turnsBehind)} · ${jumpLabel}`;

  return (
    <View
      testID="spectator-dvr-controls"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        paddingHorizontal: 10,
        maxWidth: '100%',
        paddingVertical: 4,
        borderRadius: 999,
        backgroundColor: bg,
        borderWidth: 1,
        borderColor: border,
        alignSelf: 'center',
      }}
    >
      <TouchTarget
        testID="spectator-dvr-back"
        disabled={!canStepBack}
        onPress={onStepBack}
        slop={{ top: 6, bottom: 6, left: 6, right: 6 }}
        accessibilityRole="button"
        accessibilityLabel={backLabel}
        style={({ pressed }) => ({
          width: 36,
          height: 36,
          borderRadius: 999,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: pressed ? 'rgba(216,168,90,0.24)' : btnBg,
          opacity: canStepBack ? 1 : 0.38,
        })}
      >
        <Text style={{ fontSize: 12, fontWeight: '800', color: fg }}>◀</Text>
      </TouchTarget>
      <Pressable
        testID="spectator-dvr-live"
        disabled={isLive}
        onPress={onJumpToLive}
        accessibilityRole="button"
        accessibilityLabel={position}
        style={({ pressed }) => ({
          minHeight: 40,
          flexShrink: 1,
          justifyContent: 'center',
          paddingHorizontal: 10,
          paddingVertical: 4,
          borderRadius: 999,
          backgroundColor: pressed && !isLive ? 'rgba(216,168,90,0.34)' : liveBg,
          borderWidth: 1,
          borderColor: isLive ? 'rgba(109,209,156,0.45)' : 'rgba(216,168,90,0.55)',
        })}
      >
        <Text
          style={{
            fontSize: 11,
            fontWeight: '900',
            color: liveColor,
            textAlign: 'center',
            letterSpacing: 0.6,
          }}
        >
          {isLive ? `● ${position}` : position}
        </Text>
      </Pressable>
      <TouchTarget
        testID="spectator-dvr-forward"
        disabled={!canStepForward}
        onPress={onStepForward}
        slop={{ top: 6, bottom: 6, left: 6, right: 6 }}
        accessibilityRole="button"
        accessibilityLabel={forwardLabel}
        style={({ pressed }) => ({
          width: 36,
          height: 36,
          borderRadius: 999,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: pressed ? 'rgba(216,168,90,0.24)' : btnBg,
          opacity: canStepForward ? 1 : 0.38,
        })}
      >
        <Text style={{ fontSize: 12, fontWeight: '800', color: fg }}>▶</Text>
      </TouchTarget>
    </View>
  );
}
