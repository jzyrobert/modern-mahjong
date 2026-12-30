import { SEATS, type Seat, seatWindFor, tileId } from '@mahjong/game-logic';
import { useMemo, useRef, useState } from 'react';
import {
  Animated,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
  type ViewStyle,
} from 'react-native';
import { useI18n } from '../../i18n';
import { recentReplayEvents, usePlayback } from '../../replay/playback';
import { useGame } from '../../state/game';
import { PULSE_TEMPO, usePulse } from '../animations';
import { FullscreenPrompt } from '../FullscreenPrompt';
import { Hand } from '../Hand';
import { portraitHandFit } from '../handFit';
import { MeldStrip } from '../match/MeldStrip';
import { type Position, SEAT_COLOR } from '../match/seatColor';
import { FELT_SKINS } from '../match/skins';
import { glass, MENU, TYPE } from '../menu/theme';
import { Tile } from '../Tile';
import { WindMark } from '../tableMarks';
import { useChapters, useHandNumber } from './chapters';
import { playerName } from './events';
import { GlassScrubber } from './GlassScrubber';
import {
  dataAttrs,
  EventsRail,
  EventTicker,
  MICRO,
  ReplayBackControl,
  ReplayDangerButton,
  ReplayDealerChip,
  ReplayReviewButton,
  ReplaySeatBadge,
  ReplayStatusPill,
} from './glassParts';
import { ReplayAnalysisPanel } from './ReplayAnalysisPanel';
import { ReplayAnnouncer } from './ReplayAnnouncer';
import { ReplayDangerCard } from './ReplayDangerCard';
import { ReplayFileActions, type ReplayPlayerActions } from './ReplayFileActions';
import { positionMapFor, povSeat } from './seats';
import { useDecisions } from './useDecisions';
import { useReplayKeys } from './useReplayKeys';

type Density = 'portrait' | 'landscape' | 'roomy';

const SCORE_POS = MENU.successHi;
const SCORE_NEG = MENU.redHi;
const ACTIVE_BORDER = 'rgba(216,168,90,0.9)';

/**
 * Lightweight 2D replay player styled in the shared jade/glass web identity
 * with no WebGL dependency. Preserves the full flex-based 2D board (seat cards,
 * discard well, hands, melds) while reusing the glass chrome, events surfaces,
 * danger overlay, review sheet, and `GlassScrubber`.
 */
export function ReplayBoard2D({ actions }: { actions: ReplayPlayerActions }) {
  const playback = usePlayback();
  const { state, shownSeats, header, pov, cursor, totalFrames, events } = playback;
  const decisions = useDecisions();
  useReplayKeys(decisions);
  const { width, height } = useWindowDimensions();
  const isLandscape = width > height && height < 540;
  const isCompactPortrait = !isLandscape && width < 860;
  const density: Density = isLandscape ? 'landscape' : isCompactPortrait ? 'portrait' : 'roomy';
  const portrait = density === 'portrait';
  const landscape = density === 'landscape';
  const compact = density !== 'roomy';
  const iconsOnly = compact || width < 1000;
  const buttonSize = landscape ? 38 : 44;
  const pad = compact ? COMPACT_PAD : 16;

  const localSeat = header.localSeat;
  const positions = useMemo(() => positionMapFor(pov, localSeat), [pov, localSeat]);
  const seatColor = useMemo<Record<Seat, string>>(
    () => ({
      0: SEAT_COLOR[positions[0]],
      1: SEAT_COLOR[positions[1]],
      2: SEAT_COLOR[positions[2]],
      3: SEAT_COLOR[positions[3]],
    }),
    [positions],
  );
  const seatByPosition = useMemo<Record<Position, Seat>>(() => {
    const out: Partial<Record<Position, Seat>> = {};
    for (const seat of SEATS) out[positions[seat]] = seat;
    return out as Record<Position, Seat>;
  }, [positions]);

  const handNumber = useHandNumber();
  const chapters = useChapters();
  const handStart = chapters.find((chapter) => chapter.current)?.seq ?? 0;
  const { rawFrames, visibleSeqs, pause, goto } = playback;
  const recent = useMemo(
    () => (compact ? [] : recentReplayEvents(rawFrames, visibleSeqs, cursor, handStart)),
    [compact, rawFrames, visibleSeqs, cursor, handStart],
  );
  const [dangerOpen, setDangerOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const viewerSeat = povSeat(pov, localSeat);
  const latestEvent = events.length > 0 ? events[events.length - 1]! : null;
  const nameFor = (seat: Seat) => playerName(header, seat);
  const viewportClass = portrait ? 'phone-portrait' : landscape ? 'phone-landscape' : 'desktop';

  const youBadge = (
    <ReplaySeatBadge
      name={nameFor(viewerSeat)}
      seatColor={SEAT_COLOR[positions[viewerSeat]]}
      seatWind={seatWindFor(state.dealer, viewerSeat)}
      score={state.scoreboard[viewerSeat]}
      isDealer={state.dealer === viewerSeat}
      isActive={state.phase === 'turn' && state.turn === viewerSeat}
      isYou={localSeat === viewerSeat}
      isBot={header.players[viewerSeat]?.isBot ?? false}
      fluid
      dense={compact}
      stacked={portrait && width <= 360}
      testID="replay-you-badge"
    />
  );

  const chromeRow = (
    <View
      role="banner"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: portrait && width < 360 ? 4 : landscape ? 6 : 8,
        paddingHorizontal: pad,
        paddingTop: landscape ? 4 : portrait ? 6 : 10,
        paddingBottom: landscape ? 4 : portrait ? 4 : 8,
      }}
    >
      <ReplayBackControl
        compact={compact && (landscape || width < 480)}
        size={buttonSize}
        onPress={actions.onBack}
      />
      <ReplayStatusPill
        prevailingWind={state.prevailingWind}
        handNumber={handNumber}
        cursor={cursor}
        totalFrames={totalFrames}
        wallCount={state.wall.length}
        compact={compact}
        dense={landscape || (portrait && width < 360)}
        showCounter={!portrait}
        dealt={state.phase !== 'waiting'}
      />
      <View style={{ flex: 1 }} />
      {landscape ? <FullscreenPrompt inline /> : null}
      <ReplayDangerButton
        open={dangerOpen}
        iconsOnly={iconsOnly}
        size={buttonSize}
        onToggle={() => setDangerOpen((v) => !v)}
      />
      <ReplayReviewButton size={buttonSize} onPress={() => setReviewOpen(true)} />
      <ReplayFileActions {...actions} buttonSize={buttonSize} collapsed={iconsOnly} />
    </View>
  );

  const dangerOverlay = dangerOpen ? (
    <View
      testID="replay-danger-overlay"
      pointerEvents="box-none"
      style={{
        position: 'absolute',
        zIndex: 20,
        ...(portrait
          ? { left: pad, right: pad, top: 4, bottom: 4, justifyContent: 'flex-end' }
          : landscape
            ? {
                top: 4,
                right: pad,
                bottom: 4,
                width: Math.min(320, Math.floor(width * 0.48)),
                justifyContent: 'flex-start',
              }
            : { top: 0, left: 0, right: 0, bottom: 0 }),
      }}
    >
      <ReplayDangerCard
        state={state}
        viewerSeat={viewerSeat}
        handShown={shownSeats.includes(viewerSeat)}
        header={header}
        compact={compact}
        onClose={() => setDangerOpen(false)}
      />
    </View>
  ) : null;

  return (
    <View
      testID="replay-player"
      {...dataAttrs({
        theme: 'glass',
        viewport: viewportClass,
        cursor: String(cursor),
        pov: String(pov),
      })}
      style={{ flex: 1, minHeight: 0 }}
    >
      {chromeRow}
      {density === 'roomy' ? (
        <>
          <View
            style={{
              flex: 1,
              minHeight: 0,
              flexDirection: 'row',
              gap: 12,
              paddingHorizontal: pad,
              paddingBottom: 10,
            }}
          >
            <FeltTable
              seatByPosition={seatByPosition}
              seatColor={seatColor}
              compactSide={width < 1000}
              positions={positions}
              density={density}
            />
            <View
              style={{
                width: width >= 1160 ? 320 : width >= 1000 ? 270 : 226,
                flexShrink: 0,
                minHeight: 0,
              }}
            >
              {dangerOverlay}
              <EventsRail
                events={events}
                history={{
                  entries: recent,
                  cursor,
                  total: totalFrames,
                  seek: (index) => {
                    pause();
                    goto(index);
                  },
                }}
                handNumber={handNumber}
                nameFor={nameFor}
                style={{ flex: 1, minHeight: 0, display: dangerOpen ? 'none' : 'flex' }}
              />
            </View>
          </View>
          <View style={{ paddingHorizontal: pad, paddingBottom: 12 }}>
            <View
              style={{
                ...glass({ radius: 16 }),
                maxWidth: 1180,
                width: '100%',
                alignSelf: 'center',
                paddingHorizontal: 12,
                paddingVertical: 10,
              }}
            >
              <GlassScrubber
                chapters={chapters}
                decisions={decisions}
                showMistakes={width >= 800}
                layout="row"
                compact={width < 1000}
                leading={<View style={{ flexShrink: 0, maxWidth: 260 }}>{youBadge}</View>}
              />
            </View>
          </View>
        </>
      ) : density === 'landscape' ? (
        <>
          <View
            style={{
              flex: 1,
              minHeight: 0,
              flexDirection: 'row',
              gap: 8,
              paddingHorizontal: pad,
              paddingBottom: 4,
            }}
          >
            <View style={{ flex: 1, minWidth: 0, flexDirection: 'column', gap: 4 }}>
              <MiniOppRow positions={positions} seatColor={seatColor} />
              <DiscardWell
                positions={positions}
                density={density}
                ticker={<EventTicker event={latestEvent} nameFor={nameFor} />}
              />
              <SelfStrip seat={seatByPosition.bottom} seatColor={seatColor} />
            </View>
            {dangerOverlay}
          </View>
          <View style={{ paddingHorizontal: pad, paddingBottom: 4 }}>
            <View style={{ ...glass({ radius: 14 }), paddingHorizontal: 8, paddingVertical: 5 }}>
              <GlassScrubber
                chapters={chapters}
                decisions={decisions}
                showMistakes={width >= 540}
                layout="two-rows"
                compact
                leading={
                  <View style={{ flexBasis: 160, flexShrink: 1, minWidth: 0 }}>{youBadge}</View>
                }
              />
            </View>
          </View>
        </>
      ) : (
        <>
          <View style={{ flex: 1, minHeight: 0, paddingHorizontal: pad, gap: 4 }}>
            <MiniOppRow positions={positions} seatColor={seatColor} />
            <DiscardWell positions={positions} density={density} />
            <SelfCard seat={seatByPosition.bottom} seatColor={seatColor} density={density} />
            {dangerOverlay}
          </View>
          <View style={{ paddingHorizontal: pad, paddingTop: 4, paddingBottom: 6, gap: 2 }}>
            <View
              style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 6 }}
            >
              <EventTicker event={latestEvent} nameFor={nameFor} />
              <Text
                testID="replay-frame-counter"
                style={[MICRO, { color: MENU.text2, letterSpacing: 0.6 }]}
              >
                {cursor + 1}/{totalFrames}
              </Text>
            </View>
            <GlassScrubber
              chapters={chapters}
              decisions={decisions}
              showMistakes
              layout="stack"
              compact
              leading={youBadge}
            />
          </View>
        </>
      )}
      <ReplayAnnouncer />
      <ReplayAnalysisPanel open={reviewOpen} onClose={() => setReviewOpen(false)} />
    </View>
  );
}

function useFeltSkin() {
  const skin = useGame((s) => s.settings.felt);
  return FELT_SKINS[skin];
}

function seatCardStyle(isActive: boolean, radius: number): ViewStyle {
  return {
    ...glass({ radius, quiet: !isActive, flat: !isActive }),
    borderWidth: isActive ? 1.5 : 1,
    borderColor: isActive ? ACTIVE_BORDER : MENU.hairline,
    ...(isActive
      ? {
          backgroundColor: MENU.glassSolid,
          boxShadow: '0px 0px 0px 2px rgba(216,168,90,0.2), 0px 8px 24px rgba(0,0,0,0.3)',
        }
      : {}),
  };
}

// ─── Felt table (desktop / roomy) ───────────────────────────────────

function FeltTable({
  seatByPosition,
  seatColor,
  compactSide,
  positions,
  density,
}: {
  seatByPosition: Record<Position, Seat>;
  seatColor: Record<Seat, string>;
  compactSide: boolean;
  positions: Record<Seat, Position>;
  density: Density;
}) {
  const felt = useFeltSkin();
  const sideW = compactSide ? 136 : 180;
  return (
    <View
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        backgroundColor: felt.top,
        borderRadius: 22,
        padding: compactSide ? 12 : 16,
        borderWidth: 1,
        borderColor: MENU.goldEdge,
        boxShadow: MENU.shadow,
        gap: 10,
      }}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'center' }}>
        <View style={{ width: compactSide ? 196 : 220 }}>
          <OppSeatCard seat={seatByPosition.top} position="top" seatColor={seatColor} />
        </View>
      </View>
      <View style={{ flex: 1, flexDirection: 'row', gap: 10, minHeight: 0 }}>
        <View style={{ width: sideW }}>
          <OppSeatCard seat={seatByPosition.left} position="left" seatColor={seatColor} />
        </View>
        <DiscardWell positions={positions} density={density} />
        <View style={{ width: sideW }}>
          <OppSeatCard seat={seatByPosition.right} position="right" seatColor={seatColor} />
        </View>
      </View>
      <SelfCard seat={seatByPosition.bottom} seatColor={seatColor} density={density} />
    </View>
  );
}

// ─── Opp seat card (desktop) ────────────────────────────────────────

function OppSeatCard({
  seat,
  position,
  seatColor,
}: {
  seat: Seat;
  position: Position;
  seatColor: Record<Seat, string>;
}) {
  const { m, r } = useI18n();
  const { state, shownSeats, header, pov } = usePlayback();
  const player = header.players[seat];
  const name = playerName(header, seat);
  const isBot = player?.isBot ?? false;
  const tiles = state.hands[seat];
  const melds = state.melds[seat];
  const score = state.scoreboard[seat];
  const faceUp = (pov === 'all' || pov === seat) && shownSeats.includes(seat);
  const isActive = state.phase === 'turn' && state.turn === seat;
  const isDealer = state.dealer === seat;
  const seatWind = seatWindFor(state.dealer, seat);
  const scoreColor = score > 0 ? SCORE_POS : score < 0 ? SCORE_NEG : MENU.text2;
  return (
    <View style={{ ...seatCardStyle(isActive, 12), padding: 8, gap: 6 }}>
      {isActive ? <ActiveHalo /> : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <View
          style={{
            width: 20,
            height: 20,
            borderRadius: 10,
            borderWidth: 2,
            borderColor: seatColor[seat],
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          <Text style={[TYPE.serif, { fontSize: 11, color: MENU.goldHi, lineHeight: 13 }]}>
            <WindMark wind={seatWind} />
          </Text>
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, minWidth: 0 }}>
            <Text
              style={{ fontSize: 12, fontWeight: '800', color: MENU.text, flexShrink: 1 }}
              numberOfLines={1}
            >
              {name}
            </Text>
            {isDealer ? <ReplayDealerChip /> : null}
          </View>
          <Text style={{ fontSize: 10, fontWeight: '700', color: scoreColor }} numberOfLines={1}>
            {r.tiles(tiles.length)} · {score >= 0 ? `+${score}` : score}
            {isBot ? ` · ${m.bot}` : ''}
          </Text>
        </View>
      </View>
      {faceUp ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 2, justifyContent: 'center' }}>
          {tiles.map((t, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: hidden replay tiles can share placeholder ids
            <Tile key={`${tileId(t)}-${i}`} tile={t} width={13} height={18} />
          ))}
        </View>
      ) : (
        <FaceDownRow
          count={tiles.length}
          orientation={position === 'top' ? 'horizontal' : 'vertical'}
        />
      )}
      {melds.length > 0 ? (
        <MeldStrip
          melds={melds}
          tileWidth={12}
          tileHeight={17}
          showKindLabel={false}
          revealConcealed={faceUp}
        />
      ) : null}
    </View>
  );
}

function FaceDownRow({
  count,
  orientation,
}: {
  count: number;
  orientation: 'horizontal' | 'vertical';
}) {
  const w = orientation === 'horizontal' ? 12 : 18;
  const h = orientation === 'horizontal' ? 18 : 12;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 2, justifyContent: 'center' }}>
      {Array.from({ length: count }, (_, i) => (
        <View
          // biome-ignore lint/suspicious/noArrayIndexKey: count-driven placeholders, no stable identity
          key={i}
          style={{
            width: w,
            height: h,
            borderRadius: 3,
            backgroundColor: '#4c7c9a',
            borderWidth: 0.5,
            borderColor: 'rgba(18,32,40,0.65)',
          }}
        />
      ))}
    </View>
  );
}

// ─── Mini opp pill (portrait + landscape) ───────────────────────────

function MiniOppRow({
  positions,
  seatColor,
}: {
  positions: Record<Seat, Position>;
  seatColor: Record<Seat, string>;
}) {
  const order: Position[] = ['left', 'top', 'right'];
  const seats = order.map((pos) => {
    const seat = SEATS.find((s) => positions[s] === pos);
    return seat === undefined ? null : { seat, pos };
  });
  // Keep the wind, name and score legible on narrow phones even with wide system fonts.
  const { width } = useWindowDimensions();
  return (
    <View style={{ flexDirection: 'row', gap: 6, alignItems: 'stretch' }}>
      {seats.map((s) =>
        s === null ? null : (
          <MiniOppPill
            stacked={width < 400}
            key={s.seat}
            seat={s.seat}
            seatColor={seatColor[s.seat]}
          />
        ),
      )}
    </View>
  );
}

function MiniOppPill({
  seat,
  seatColor,
  stacked,
}: {
  seat: Seat;
  seatColor: string;
  stacked: boolean;
}) {
  const { r } = useI18n();
  const { state, shownSeats, header, pov } = usePlayback();
  const name = playerName(header, seat);
  const tiles = state.hands[seat];
  const melds = state.melds[seat];
  const score = state.scoreboard[seat];
  const faceUp = (pov === 'all' || pov === seat) && shownSeats.includes(seat);
  const isActive = state.phase === 'turn' && state.turn === seat;
  const isDealer = state.dealer === seat;
  const seatWind = seatWindFor(state.dealer, seat);
  const sign = score >= 0 ? '+' : '';
  const scoreColor = score > 0 ? SCORE_POS : score < 0 ? SCORE_NEG : MENU.text2;
  return (
    <View
      style={{
        ...seatCardStyle(isActive, 10),
        flex: 1,
        minWidth: 0,
        paddingHorizontal: stacked ? 4 : 6,
        paddingVertical: 4,
        gap: 3,
      }}
    >
      {isActive ? <ActiveHalo /> : null}
      <View
        accessibilityLabel={r.seatBadge({ name, wind: seatWind, score, isDealer, isActive })}
        style={{ flexDirection: 'row', alignItems: 'center', gap: stacked ? 3 : 4 }}
      >
        {isDealer ? (
          <ReplayDealerChip wind={seatWind} seatColor={seatColor} />
        ) : (
          <View
            style={{
              width: 16,
              height: 16,
              borderRadius: 8,
              borderWidth: 1.5,
              borderColor: seatColor,
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <Text style={[TYPE.serif, { fontSize: 10, color: MENU.goldHi, lineHeight: 12 }]}>
              <WindMark wind={seatWind} />
            </Text>
          </View>
        )}

        <View
          style={{
            flex: 1,
            minWidth: 0,
            flexDirection: stacked ? 'column' : 'row',
            alignItems: stacked ? 'flex-start' : 'center',
            justifyContent: 'space-between',
            gap: stacked ? 1 : 4,
          }}
        >
          <Text
            numberOfLines={1}
            style={{
              fontSize: 11,
              fontWeight: '800',
              color: MENU.text,
              flexShrink: 1,
              minWidth: 0,
            }}
          >
            {name}
          </Text>

          <Text
            style={{
              fontSize: 10,
              fontWeight: '800',
              paddingHorizontal: stacked ? 0 : 4,
              borderRadius: 4,
              backgroundColor: stacked ? 'transparent' : MENU.fill,
              color: scoreColor,
            }}
          >
            {sign}
            {score}
          </Text>
        </View>
      </View>
      {faceUp ? (
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            gap: 1,
            justifyContent: 'center',
            alignSelf: 'center',
            // Balance partial hands across rows to avoid a single orphan tile.
            maxWidth: tiles.length > 7 ? Math.ceil(tiles.length / 2) * 11 - 1 : '100%',
          }}
        >
          {tiles.map((t, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: hidden replay tiles can share placeholder ids
            <Tile key={`${tileId(t)}-${i}`} tile={t} width={10} height={14} />
          ))}
        </View>
      ) : (
        <Text style={{ fontSize: 9, color: MENU.text2, fontWeight: '700' }}>
          {r.hiddenTiles(tiles.length)}
        </Text>
      )}
      {melds.length > 0 ? (
        <MeldStrip
          melds={melds}
          tileWidth={9}
          tileHeight={13}
          showKindLabel={false}
          revealConcealed={faceUp}
        />
      ) : null}
    </View>
  );
}

// ─── Discard well ───────────────────────────────────────────────────

function DiscardWell({
  ticker,
  positions,
  density,
}: {
  positions: Record<Seat, Position>;
  density: Density;
  ticker?: React.ReactNode;
}) {
  const { m } = useI18n();
  const { state } = usePlayback();
  const order = state.discardOrder;
  const discards = useRef<ScrollView>(null);
  // Follow the most recent row when a new row arrives or the phone rotates.
  const revealLatest = () => discards.current?.scrollToEnd({ animated: false });
  // Passing clears lastDiscard. Match the danger map's last river tile.
  // During a promoted gang the pending tile isn't in the river at all.
  const latest = state.lastDiscard ?? order[order.length - 1];
  const lastId = latest ? tileId(latest.tile) : null;
  const felt = useFeltSkin();
  const { width, height } = useWindowDimensions();
  const tileSize =
    density === 'roomy'
      ? width >= 1150 && height >= 700
        ? { w: 30, h: 42 }
        : { w: 22, h: 30 }
      : density === 'landscape'
        ? { w: 16, h: 22 }
        : height >= 740
          ? { w: 26, h: 36 }
          : { w: 20, h: 28 };
  return (
    <View
      testID="replay-discard-well"
      style={{
        flex: 1,
        minHeight: 0,
        minWidth: 0,
        backgroundColor: felt.bottom,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: density === 'roomy' ? MENU.hairlineSoft : MENU.goldEdge,
        padding: density === 'roomy' ? 12 : density === 'portrait' ? 6 : 4,
        gap: density === 'roomy' ? 5 : 3,
        boxShadow: density === 'roomy' ? undefined : MENU.shadowSoft,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Text style={[MICRO, { fontSize: 10, color: MENU.text2, letterSpacing: 0.8 }]}>
          {m.discards.toUpperCase()}
        </Text>
        <Text style={{ fontSize: 10, fontWeight: '700', color: MENU.text3 }}>· {order.length}</Text>
        {ticker}
      </View>
      <ScrollView
        testID="replay-discard-scroll"
        ref={discards}
        onContentSizeChange={revealLatest}
        onLayout={revealLatest}
        style={{ flex: 1 }}
        contentContainerStyle={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          gap: 4,
          alignContent: 'flex-start',
        }}
        showsVerticalScrollIndicator={false}
      >
        {order.map((entry, i) => {
          const id = tileId(entry.tile);
          const isLast = id === lastId;
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: discard order is append-only per hand
            <View key={`${i}-${id}`} style={{ alignItems: 'center', gap: 2 }}>
              <View
                testID={isLast ? 'replay-latest-discard' : undefined}
                style={{
                  borderRadius: 4,
                  boxShadow: isLast
                    ? `0px 0px 0px 1.5px ${MENU.gold}, 0px 0px 6px rgba(216,168,90,0.5)`
                    : undefined,
                }}
              >
                <Tile tile={entry.tile} width={tileSize.w} height={tileSize.h} />
              </View>
              <View
                style={{
                  width: tileSize.w - 4,
                  height: 2,
                  borderRadius: 1,
                  backgroundColor: SEAT_COLOR[positions[entry.from]],
                }}
              />
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

// ─── Self seat card / strip ─────────────────────────────────────────

const COMPACT_PAD = 10;
const SELF_PAD = 8;

function SelfCard({
  seat,
  seatColor,
  density,
}: {
  seat: Seat;
  seatColor: Record<Seat, string>;
  density: Density;
}) {
  const { r } = useI18n();
  const { state, shownSeats, header } = usePlayback();
  const name = playerName(header, seat);
  const tiles = state.hands[seat];
  const melds = state.melds[seat];
  const score = state.scoreboard[seat];
  const isDealer = state.dealer === seat;
  const isLocal = header.localSeat === seat;
  const isActive = state.phase === 'turn' && state.turn === seat;
  const seatWind = seatWindFor(state.dealer, seat);
  const { width, height } = useWindowDimensions();
  // Reserve the draw slot and both active seat borders. Unlike the live
  // table, playback tiles are read-only so we can fit more on one line.
  const max = height >= 680 ? 30 : 22;
  const handFit =
    density === 'portrait'
      ? portraitHandFit(
          width - 2 * (COMPACT_PAD + SELF_PAD + 2),
          Math.max(tiles.length, 14 - 3 * melds.length),
          { min: height >= 680 ? 24 : 21, max, wrapped: max },
        )
      : { tileWidth: width >= 1100 && height >= 680 ? 36 : 24, rowWidth: undefined };
  const scoreColor = score > 0 ? SCORE_POS : score < 0 ? SCORE_NEG : MENU.text2;
  return (
    <View
      style={{
        ...seatCardStyle(isActive, 14),
        padding: density === 'roomy' ? 12 : SELF_PAD,
        gap: 6,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View
          style={{
            width: density === 'roomy' ? 24 : 20,
            height: density === 'roomy' ? 24 : 20,
            borderRadius: density === 'roomy' ? 12 : 10,
            borderWidth: 2,
            borderColor: seatColor[seat],
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          <Text
            style={[
              TYPE.serif,
              { fontSize: density === 'roomy' ? 13 : 11, color: MENU.goldHi, lineHeight: 14 },
            ]}
          >
            <WindMark wind={seatWind} />
          </Text>
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, minWidth: 0 }}>
            <Text
              style={{
                fontSize: density === 'roomy' ? 13 : 11,
                fontWeight: '800',
                color: MENU.text,
                flexShrink: 1,
              }}
              numberOfLines={1}
            >
              {isLocal ? r.nameIsYou(name) : name}
            </Text>
            {isDealer ? <ReplayDealerChip /> : null}
          </View>
          <Text style={{ fontSize: 10, fontWeight: '700', color: scoreColor }}>
            {r.tiles(tiles.length)} · {score >= 0 ? `+${score}` : score}
          </Text>
        </View>
        {melds.length > 0 ? (
          <MeldStrip
            melds={melds}
            tileWidth={14}
            tileHeight={20}
            showKindLabel={false}
            revealConcealed={shownSeats.includes(seat)}
          />
        ) : null}
      </View>
      {shownSeats.includes(seat) ? (
        <View
          testID="replay-bottom-hand"
          style={{ width: handFit.rowWidth, alignSelf: handFit.rowWidth ? 'center' : 'stretch' }}
        >
          <Hand
            tiles={tiles}
            sortMode="suit"
            tileWidth={handFit.tileWidth}
            availableWidth={handFit.rowWidth}
          />
        </View>
      ) : (
        <FaceDownRow count={tiles.length} orientation="horizontal" />
      )}
    </View>
  );
}

function SelfStrip({ seat, seatColor }: { seat: Seat; seatColor: Record<Seat, string> }) {
  const { state, shownSeats } = usePlayback();
  const tiles = state.hands[seat];
  const melds = state.melds[seat];
  const isActive = state.phase === 'turn' && state.turn === seat;
  const seatWind = seatWindFor(state.dealer, seat);
  return (
    <View
      style={{
        ...seatCardStyle(isActive, 10),
        paddingHorizontal: 8,
        paddingVertical: 4,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
      }}
    >
      <View
        style={{
          width: 20,
          height: 20,
          borderRadius: 10,
          borderWidth: 2,
          borderColor: seatColor[seat],
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
        }}
      >
        <Text style={[TYPE.serif, { fontSize: 11, color: MENU.goldHi, lineHeight: 13 }]}>
          <WindMark wind={seatWind} />
        </Text>
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        {shownSeats.includes(seat) ? (
          <Hand tiles={tiles} sortMode="suit" tileWidth={18} tileHeight={26} />
        ) : (
          <FaceDownRow count={tiles.length} orientation="horizontal" />
        )}
      </View>
      {melds.length > 0 ? (
        <MeldStrip
          melds={melds}
          tileWidth={12}
          tileHeight={17}
          showKindLabel={false}
          revealConcealed={shownSeats.includes(seat)}
        />
      ) : null}
    </View>
  );
}

// ─── Active-turn halo ───────────────────────────────────────────────

function ActiveHalo() {
  const t = usePulse({ durationMs: PULSE_TEMPO.state });
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const GROWTH_PX = 3;
  const sx = size && size.w > 0 ? 1 + (GROWTH_PX * 2) / size.w : 1;
  const sy = size && size.h > 0 ? 1 + (GROWTH_PX * 2) / size.h : 1;
  const scaleX = t.interpolate({ inputRange: [0, 1], outputRange: [1, sx] });
  const scaleY = t.interpolate({ inputRange: [0, 1], outputRange: [1, sy] });
  const opacity = t.interpolate({ inputRange: [0, 1], outputRange: [0, 0.55] });
  return (
    <Animated.View
      pointerEvents="none"
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        setSize((prev) =>
          prev && prev.w === width && prev.h === height ? prev : { w: width, h: height },
        );
      }}
      style={{
        position: 'absolute',
        top: -2,
        left: -2,
        right: -2,
        bottom: -2,
        borderRadius: 12,
        borderWidth: 2,
        borderColor: MENU.gold,
        opacity,
        transform: [{ scaleX }, { scaleY }],
      }}
    />
  );
}
