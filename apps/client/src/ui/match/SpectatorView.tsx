import { type GameState, SEATS, type Seat, tileId } from '@mahjong/game-logic';
import { Component, type ErrorInfo, type ReactNode, useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useI18n } from '../../i18n';
import type { TransportStatus } from '../../net/transport';
import type { LobbyState } from '../../state/game';
import { nameForSeat, useGame } from '../../state/game';
import { ReplayTable3D } from '../../three/entry';
import { hasWebGL2, resolveRenderer } from '../../three/renderer';
import { glass, MENU } from '../menu/theme';
import { Scoreboard } from '../Scoreboard';
import { TouchTarget } from '../TouchTarget';
import { WIND_GLYPH } from '../winds';
import { ConnectionBanner } from './ConnectionBanner';
import { GameStatusBar } from './GameStatusBar';
import { OppHandStrip } from './OppHandStrip';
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
 * result banner, with a one-tap toggle to switch back to the classic 2D
 * stack. Native and non-WebGL browsers render the classic 2D layout directly.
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
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 12,
        paddingTop: 12,
        paddingBottom: 8,
      }}
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        <GameStatusBar
          windGlyph={WIND_GLYPH[viewState.prevailingWind]}
          windBg={SPECTATOR_WIND_BG}
          windFg={SPECTATOR_WIND_FG}
          name={dealerName}
          wallCount={viewState.wall.length}
          isMyTurn={false}
          trailing={<WatchingBadge code={showCode ? matchCode : null} viewers={viewers} />}
        />
      </View>
      {can3D ? (
        <SpectatorActionButton
          testID="spectator-toggle-view"
          onPress={() => setPreferClassic((v) => !v)}
        >
          {show3D ? m.classicView : m.tableView}
        </SpectatorActionButton>
      ) : null}
      <SpectatorActionButton onPress={onLeave}>{m.stopWatching}</SpectatorActionButton>
    </View>
  );

  if (show3D && ReplayTable3D) {
    return (
      <View testID="spectator-3d-shell" style={{ flex: 1, backgroundColor: MENU.void0 }}>
        <View style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}>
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
        <SafeAreaView style={{ flex: 1, justifyContent: 'space-between' }} pointerEvents="box-none">
          <View pointerEvents="box-none">
            <ConnectionBanner
              status={connectionStatus}
              isSolo={matchCode === 'SOLO'}
              reconnectAttempt={reconnectAttempt}
              reconnectExhausted={reconnectExhausted}
              onReconnect={onReconnect}
              onLeave={onLeave}
            />
            {headerBar}
          </View>
          <View
            pointerEvents="box-none"
            style={{
              paddingHorizontal: 12,
              paddingBottom: 12,
              gap: 8,
              maxWidth: 560,
              width: '100%',
              alignSelf: 'center',
            }}
          >
            {dvrBar}
            <ResultBanner state={viewState} lobby={lobby} />
            <Scoreboard state={viewState} />
          </View>
        </SafeAreaView>
      </View>
    );
  }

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
        {headerBar}
        {dvrBar ? <View style={{ paddingHorizontal: 12, paddingBottom: 6 }}>{dvrBar}</View> : null}
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{
            padding: 12,
            gap: 10,
          }}
        >
          <Scoreboard state={viewState} />
          {SEATS.map((seat) => {
            const placement = placementBySeat[seat];
            const isActive = viewState.turn === seat && viewState.phase === 'turn';
            return (
              <OppHandStrip
                key={seat}
                seat={seat}
                seatWind={placement.seatWind}
                position={placement.position}
                lobby={lobby}
                melds={viewState.melds[seat]}
                revealConcealed={viewState.phase === 'resolved'}
                isActive={isActive}
                aboutToDraw={false}
                turnCountdown={null}
              />
            );
          })}
          <View
            style={{
              backgroundColor: felt.bottom,
              borderColor: 'rgba(255,255,255,0.12)',
              borderWidth: 1,
              borderRadius: 12,
              padding: 8,
              minHeight: 200,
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
          <ResultBanner state={viewState} lobby={lobby} />
        </ScrollView>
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
        minHeight: 36,
        paddingHorizontal: 12,
        justifyContent: 'center',
        borderColor: pressed ? MENU.goldEdge : MENU.hairline,
        backgroundColor: pressed ? MENU.fillHi : MENU.glassBg,
      })}
    >
      <Text style={{ fontSize: 12, fontWeight: '700', color: MENU.text }}>{children}</Text>
    </Pressable>
  );
}

interface WatchingBadgeProps {
  code: string | null;
  viewers: number | null;
}

function WatchingBadge({ code, viewers }: WatchingBadgeProps) {
  const { m } = useI18n();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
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
      {code ? (
        <Text style={{ fontSize: 11, fontWeight: '800', color: MENU.gold, letterSpacing: 1.2 }}>
          #{code}
        </Text>
      ) : null}
      <ViewerCount viewers={viewers} />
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
    console.warn(
      'Spectator 3D table failed; falling back to classic view:',
      error,
      info.componentStack,
    );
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

  return (
    <View
      testID="spectator-dvr-controls"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        paddingHorizontal: 10,
        paddingVertical: 6,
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
        accessibilityLabel={isLive ? liveLabel : jumpLabel}
        style={({ pressed }) => ({
          paddingHorizontal: 12,
          paddingVertical: 5,
          borderRadius: 999,
          backgroundColor: pressed && !isLive ? 'rgba(216,168,90,0.34)' : liveBg,
          borderWidth: 1,
          borderColor: isLive ? 'rgba(109,209,156,0.45)' : 'rgba(216,168,90,0.55)',
        })}
      >
        <Text style={{ fontSize: 11, fontWeight: '900', color: liveColor, letterSpacing: 0.6 }}>
          {isLive ? `● ${liveLabel}` : `${m.turnsBehind(turnsBehind)} · ${jumpLabel}`}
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
