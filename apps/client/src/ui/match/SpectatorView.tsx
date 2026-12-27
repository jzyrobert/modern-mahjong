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
import { Scoreboard } from '../Scoreboard';
import { TouchTarget } from '../TouchTarget';
import { GhostButton } from '../buttons';
import { COLORS } from '../colors';
import { WIND_GLYPH } from '../winds';
import { ConnectionBanner } from './ConnectionBanner';
import { GameStatusBar } from './GameStatusBar';
import { OppHandStrip } from './OppHandStrip';
import { SharedDiscardPool } from './SharedDiscardPool';
import type { Position } from './seatColor';
import { type SeatPlacement, layoutFor } from './seatPlacement';
import { FELT_SKINS } from './skins';
import {
  activeDvrFrame,
  createSpectatorDvr,
  jumpToLive,
  pushLiveFrame,
  stepBackward,
  stepForward,
} from './spectatorDvr';

/** Spectator's identity slot — neutral cream + brand-red glyph, since
 *  the watcher has no seat colour of their own. Surfaces the prevailing
 *  round wind + dealer name (the "front of the table" cues a spectator
 *  uses to orient themselves). */
const SPECTATOR_WIND_BG = '#ecd9b8';
const SPECTATOR_WIND_FG = COLORS.red;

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
        theme={show3D ? 'glass' : 'paper'}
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
        <GhostButton testID="spectator-toggle-view" onPress={() => setPreferClassic((v) => !v)}>
          {show3D ? m.classicView : m.tableView}
        </GhostButton>
      ) : null}
      <GhostButton onPress={onLeave}>{m.stopWatching}</GhostButton>
    </View>
  );

  if (show3D && ReplayTable3D) {
    return (
      <View testID="spectator-3d-shell" style={{ flex: 1, backgroundColor: '#0b120f' }}>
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
              theme="glass"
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
          theme="paper"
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
          backgroundColor: '#f0e3d0',
        }}
      >
        <Text style={{ fontSize: 9, fontWeight: '900', color: '#a16b1c', letterSpacing: 1 }}>
          {m.watching.toUpperCase()}
        </Text>
      </View>
      {code ? (
        <Text style={{ fontSize: 11, fontWeight: '800', color: COLORS.red, letterSpacing: 1.2 }}>
          #{code}
        </Text>
      ) : null}
      {viewers && viewers > 0 ? (
        <Text style={{ fontSize: 11, color: COLORS.ink3, fontWeight: '600' }}>👁 {viewers}</Text>
      ) : null}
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
        paddingVertical: 10,
        paddingHorizontal: 14,
        backgroundColor: 'rgba(255,250,234,0.95)',
        borderRadius: 10,
        borderColor: '#dca84a',
        borderWidth: 1,
      }}
    >
      <Text style={{ fontSize: 13, fontWeight: '900', color: COLORS.ink, letterSpacing: 0.4 }}>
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
  theme: 'glass' | 'paper';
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
  theme,
  onStepBack,
  onStepForward,
  onJumpToLive,
}: SpectatorDvrBarProps) {
  const { m } = useI18n();
  const glass = theme === 'glass';
  const bg = glass ? 'rgba(14,20,17,0.88)' : 'rgba(255,250,238,0.94)';
  const border = glass ? 'rgba(255,255,255,0.14)' : COLORS.hairline;
  const fg = glass ? 'rgba(255,255,255,0.92)' : COLORS.ink;
  const btnBg = glass ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)';
  const liveBg = isLive
    ? glass
      ? 'rgba(58,160,102,0.22)'
      : 'rgba(58,160,102,0.16)'
    : glass
      ? 'rgba(216,168,90,0.22)'
      : 'rgba(216,168,90,0.26)';
  const liveColor = isLive ? (glass ? '#6dd19c' : '#257949') : glass ? '#e7bc72' : '#8a5a10';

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
