import { SEATS, type Seat, seatWindFor, tileId } from '@mahjong/game-logic';
import { type ReactNode, useMemo, useState } from 'react';
import { Animated, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useI18n } from '../../i18n';
import { PlaybackProvider, usePlayback } from '../../replay/playback';
import type { ReplayRecord } from '../../replay/types';
import { useGame } from '../../state/game';
import { PULSE_TEMPO, usePulse } from '../animations';
import { CAPTION_ON_FELT, COLORS, PANEL_ON_FELT, SUCCESS_PILL } from '../colors';
import { FullscreenPrompt } from '../FullscreenPrompt';
import { Hand } from '../Hand';
import { Main } from '../Main';
import { MeldStrip } from '../match/MeldStrip';
import { type Position, SEAT_COLOR } from '../match/seatColor';
import { FELT_SKINS } from '../match/skins';
import { ChevronLeftIcon } from '../menu/icons';
import { LobbyBackdrop } from '../menu/LobbyBackdrop';
import { MENU } from '../menu/theme';
import { Tile } from '../Tile';
import { WIND_GLYPH } from '../winds';
import { useChapters, useHandNumber } from './chapters';
import { describeEvent, EVENT_BORDER, eventKind, playerName } from './events';
import { GlassReplayPlayer } from './GlassReplayPlayer';
import { ReplayAnalysisPanel } from './ReplayAnalysisPanel';
import { ReplayAnnouncer } from './ReplayAnnouncer';
import { ReplayDangerCard } from './ReplayDangerCard';
import { ReplayFileActions, type ReplayPlayerActions } from './ReplayFileActions';
import { Scrubber } from './Scrubber';
import { positionMapFor, povSeat } from './seats';
import { useDecisions } from './useDecisions';
import { useReplayKeys } from './useReplayKeys';

/** One set of file actions for both renderers. Classic keeps its paper
 * toolbar outside the felt, leaving the status pill for play and review. */
export function ReplayPlayer({
  glass,
  record,
  actions,
  initialCursor,
  children,
}: {
  glass: boolean;
  record: ReplayRecord;
  actions: ReplayPlayerActions;
  initialCursor?: number | undefined;
  children?: ReactNode;
}) {
  const { r } = useI18n();
  return (
    <SafeAreaView
      testID={glass ? 'replay-route-glass' : undefined}
      edges={glass ? [] : ['top', 'left', 'right', 'bottom']}
      style={{ flex: 1, backgroundColor: glass ? MENU.void0 : COLORS.cream }}
    >
      {glass ? (
        <LobbyBackdrop scene={false} backs={false} glow={{ x: 0.5, y: 0.4 }} />
      ) : (
        <View
          role="banner"
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 6,
            paddingHorizontal: 8,
            paddingVertical: 4,
          }}
        >
          <Pressable
            testID="replay-back"
            accessibilityRole="button"
            accessibilityLabel={r.backLink}
            onPress={actions.onBack}
            style={({ pressed }) => ({
              minHeight: 44,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 5,
              paddingHorizontal: 10,
              borderRadius: 10,
              backgroundColor: pressed ? COLORS.creamLow : COLORS.paperHi,
              borderWidth: 1,
              borderColor: COLORS.hairline,
            })}
          >
            <ChevronLeftIcon size={12} color={COLORS.ink} />
            <Text style={{ fontSize: 13, fontWeight: '700', color: COLORS.ink }}>{r.library}</Text>
          </Pressable>
          <View style={{ flex: 1 }} />
          <FullscreenPrompt inline />
          <ReplayFileActions {...actions} paper buttonSize={44} collapsed={false} />
        </View>
      )}
      <PlaybackProvider key={record.header.id} record={record} initialCursor={initialCursor}>
        <Main style={{ flex: 1 }}>
          {glass ? <GlassReplayPlayer actions={actions} /> : <PaperReplayPlayer />}
        </Main>
      </PlaybackProvider>
      {children}
    </SafeAreaView>
  );
}

/**
 * "Table replay" — read-only match shell rendered for a `ReplayRecord`'s
 * current frame. Mounts inside a `<PlaybackProvider>` so the cursor /
 * pov / autoplay state come from `usePlayback()`. No transport, no
 * engine; everything derives from `frames[cursor].state`.
 *
 * The redesign brings the live match's visual vocabulary into playback:
 *   - Felt-coloured perimeter (felt skin follows the user's settings)
 *   - GameStatusBar-style pill at the top
 *   - 4 seats arranged around a centre discard well, with the local
 *     seat anchored at the bottom (or whichever seat the POV picker
 *     selects)
 *   - Events transcript rail to the right on desktop, single-line
 *     ticker on portrait
 *   - Chapter-marked scrubber along the bottom — each hand is a
 *     horizontally-flexed card sized by its duration with a one-line
 *     result label
 *
 * Three viewport variants, mapped from the existing density branching:
 *   - `roomy`     (landscape ≥ 720 px wide): full perimeter felt with
 *                 all four seat cards + events rail
 *   - `portrait`  (< 480 px wide, height ≥ width): 3 mini opp pills,
 *                 felt-bordered discard pool, self card, latest-event
 *                 ticker
 *   - `landscape` (width > height, height < 540): two-column main —
 *                 felt left, events rail right
 */
function PaperReplayPlayer() {
  const playback = usePlayback();
  const decisions = useDecisions();
  useReplayKeys(decisions);
  const { width, height } = useWindowDimensions();
  const isLandscape = width > height && height < 540;
  const isCompactPortrait = !isLandscape && width < 480;
  const density: Density = isLandscape ? 'landscape' : isCompactPortrait ? 'portrait' : 'roomy';

  const localSeat = playback.header.localSeat;
  const pov = playback.pov;
  // Seat-keyed colour palette: each seat's wind ring, hand-strip
  // accent, and discard underline share the same hue so the user can
  // trace a discard back to its source. POV anchors the chosen seat at
  // the bottom (matches the live perimeter convention).
  const positions = useMemo(() => positionMapFor(pov, localSeat), [pov, localSeat]);
  const seatColor = useMemo<Record<Seat, string>>(() => {
    return {
      0: SEAT_COLOR[positions[0]],
      1: SEAT_COLOR[positions[1]],
      2: SEAT_COLOR[positions[2]],
      3: SEAT_COLOR[positions[3]],
    };
  }, [positions]);

  const seatByPosition = useMemo<Record<Position, Seat>>(() => {
    const out: Partial<Record<Position, Seat>> = {};
    for (const seat of SEATS) out[positions[seat]] = seat;
    return out as Record<Position, Seat>;
  }, [positions]);

  const chapters = useChapters();
  const [dangerOpen, setDangerOpen] = useState(false);
  const viewerSeat = povSeat(pov, localSeat);
  const dangerOverlay = dangerOpen ? (
    <View
      testID="replay-danger-overlay"
      pointerEvents="box-none"
      style={{
        position: 'absolute',
        zIndex: 20,
        ...(density === 'portrait'
          ? {
              left: 10,
              right: 10,
              top: 4,
              bottom: 4,
              justifyContent: 'flex-end',
            }
          : density === 'landscape'
            ? {
                top: 4,
                right: 10,
                bottom: 4,
                width: Math.min(320, Math.floor(width * 0.48)),
                justifyContent: 'flex-start',
              }
            : {
                top: 4,
                right: 16,
                bottom: 12,
                width: Math.min(340, width - 32),
                justifyContent: 'flex-start',
              }),
      }}
    >
      <ReplayDangerCard
        state={playback.state}
        viewerSeat={viewerSeat}
        handShown={playback.shownSeats.includes(viewerSeat)}
        header={playback.header}
        theme="paper"
        compact={density !== 'roomy'}
        onClose={() => setDangerOpen(false)}
      />
    </View>
  ) : null;

  if (density === 'roomy') {
    return (
      <FeltPage density={density}>
        <StatusPill
          density={density}
          dangerOpen={dangerOpen}
          onToggleDanger={() => setDangerOpen((v) => !v)}
        />
        <View
          style={{
            flex: 1,
            minHeight: 0,
            flexDirection: 'row',
            gap: 12,
            paddingHorizontal: 16,
            paddingBottom: 12,
          }}
        >
          <FeltTable
            seatByPosition={seatByPosition}
            seatColor={seatColor}
            positions={positions}
            density={density}
          />
          <EventsRail density={density} />
          {dangerOverlay}
        </View>
        <Scrubber chapters={chapters} decisions={decisions} />
      </FeltPage>
    );
  }

  if (density === 'landscape') {
    return (
      <FeltPage density={density}>
        <StatusPill
          density={density}
          dangerOpen={dangerOpen}
          onToggleDanger={() => setDangerOpen((v) => !v)}
        />
        <View
          style={{
            flex: 1,
            minHeight: 0,
            flexDirection: 'row',
            gap: 8,
            paddingHorizontal: 10,
            paddingBottom: 4,
          }}
        >
          <View style={{ flex: 1, minWidth: 0, flexDirection: 'column', gap: 4 }}>
            <MiniOppRow positions={positions} seatColor={seatColor} density={density} />
            <DiscardWell positions={positions} seatColor={seatColor} density={density} />
            <SelfStrip seat={seatByPosition.bottom} seatColor={seatColor} />
          </View>
          <EventsRail density={density} />
          {dangerOverlay}
        </View>
        <Scrubber chapters={chapters} decisions={decisions} compact short />
      </FeltPage>
    );
  }

  return (
    <FeltPage density={density}>
      <StatusPill
        density={density}
        dangerOpen={dangerOpen}
        onToggleDanger={() => setDangerOpen((v) => !v)}
      />
      <View style={{ flex: 1, minHeight: 0 }}>
        <View style={{ paddingHorizontal: 10, paddingBottom: 4 }}>
          <MiniOppRow positions={positions} seatColor={seatColor} density={density} />
        </View>
        <View style={{ flex: 1, minHeight: 0, paddingHorizontal: 10, paddingBottom: 4 }}>
          <DiscardWell positions={positions} seatColor={seatColor} density={density} />
        </View>
        <View style={{ paddingHorizontal: 10, paddingBottom: 4 }}>
          <SelfCard seat={seatByPosition.bottom} seatColor={seatColor} density={density} />
        </View>
        {dangerOverlay}
      </View>
      <View style={{ paddingHorizontal: 10, paddingBottom: 4 }}>
        <LatestEventTicker />
      </View>
      <Scrubber chapters={chapters} decisions={decisions} compact />
    </FeltPage>
  );
}

type Density = 'portrait' | 'landscape' | 'roomy';

function FeltPage({ density, children }: { density: Density; children: React.ReactNode }) {
  const felt = useFeltSkin();
  return (
    <View testID="replay-player" style={{ flex: 1, backgroundColor: felt.top }}>
      <View style={{ flex: 1, paddingTop: density === 'roomy' ? 4 : 0 }}>{children}</View>
      <ReplayAnnouncer />
    </View>
  );
}

function useFeltSkin() {
  const skin = useGame((s) => s.settings.felt);
  return FELT_SKINS[skin];
}

// ─── Status pill ────────────────────────────────────────────────────

const PILL_BUTTON = {
  minHeight: 32,
  justifyContent: 'center',
  paddingHorizontal: 8,
  borderRadius: 6,
} as const;

function StatusPill({
  density,
  dangerOpen,
  onToggleDanger,
}: {
  density: Density;
  dangerOpen: boolean;
  onToggleDanger: () => void;
}) {
  const playback = usePlayback();
  const { t, m, r } = useI18n();
  const { state, header, cursor, totalFrames } = playback;
  const handNumber = useHandNumber();
  const dealer = state.dealer;
  const dealerName = playerName(header, dealer);
  const compact = density !== 'roomy';
  const { width } = useWindowDimensions();
  const narrow = density === 'portrait' && width < 376;
  const ringSize = compact ? 22 : 26;
  return (
    <View
      style={{
        flexDirection: 'row',
        justifyContent: 'center',
        paddingHorizontal: 12,
        paddingVertical: density === 'landscape' ? 3 : compact ? 6 : 10,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: narrow ? 5 : compact ? 8 : 10,
          flexWrap: 'wrap',
          maxWidth: '100%',
          paddingHorizontal: narrow ? 6 : compact ? 10 : 14,
          paddingVertical: compact ? 3 : 6,
          ...PANEL_ON_FELT,
        }}
      >
        {/* The round name is also spelled out. Keep both actions on one line. */}
        {narrow ? null : (
          <View
            style={{
              width: ringSize,
              height: ringSize,
              borderRadius: ringSize / 2,
              backgroundColor: '#ecd9b8',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text
              style={{
                fontFamily: 'Noto Serif TC',
                fontSize: compact ? 12 : 14,
                fontWeight: '700',
                color: COLORS.red,
              }}
            >
              {WIND_GLYPH[state.prevailingWind]}
            </Text>
          </View>
        )}
        <View style={{ gap: 1 }}>
          <Text
            style={{
              fontSize: compact ? 10 : 11,
              fontWeight: '900',
              color: COLORS.ink,
              letterSpacing: 0.4,
            }}
          >
            {r.roundAndHand(state.prevailingWind, handNumber)}
          </Text>
          {compact ? null : (
            <Text style={{ fontSize: 10, fontWeight: '700', color: COLORS.ink3 }} numberOfLines={1}>
              {dealerName} · {m.wind[seatWindFor(dealer, dealer)].toUpperCase()} · {m.dealer}
            </Text>
          )}
        </View>
        <Divider />
        <Text
          style={{
            fontSize: compact ? 10 : 11,
            fontWeight: '700',
            color: COLORS.ink,
            letterSpacing: 0.3,
          }}
        >
          {density === 'portrait'
            ? m.tilesLeft(state.wall.length)
            : r.tilesInWall(state.wall.length)}
        </Text>
        {/* The scrubber shows the frame too, and a phone has no room for both. */}
        {density === 'portrait' ? null : (
          <>
            <Divider />
            <Text
              style={{
                fontSize: 10,
                fontWeight: '700',
                color: COLORS.ink3,
                fontFamily: 'Courier',
              }}
            >
              {r.frameOf(cursor + 1, totalFrames)}
            </Text>
            <Divider />
          </>
        )}
        <Pressable
          onPress={onToggleDanger}
          testID="toggle-replay-danger"
          accessibilityRole="switch"
          accessibilityState={{ checked: dangerOpen }}
          aria-checked={dangerOpen}
          accessibilityLabel={t.replayDangerMap}
          style={({ pressed }) => ({
            ...PILL_BUTTON,
            backgroundColor: dangerOpen
              ? '#f0e3d0'
              : pressed
                ? COLORS.creamLow
                : 'rgba(255,255,255,0.75)',
            borderWidth: 1,
            borderColor: dangerOpen ? '#dca84a' : COLORS.hairline,
          })}
        >
          <Text
            style={{
              fontSize: 10,
              fontWeight: '800',
              color: dangerOpen ? '#8a5912' : COLORS.ink3,
            }}
          >
            {t.replayDangerMap}
          </Text>
        </Pressable>
        <ReviewPillButton />
      </View>
    </View>
  );
}

function ReviewPillButton() {
  const { t, r } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        testID="replay-review"
        accessibilityRole="button"
        accessibilityLabel={r.reviewDecisions}
        style={({ pressed }) => ({
          ...PILL_BUTTON,
          backgroundColor: pressed ? COLORS.creamLow : '#f0e3d0',
          borderWidth: 1,
          borderColor: '#dca84a',
        })}
      >
        <Text style={{ fontSize: 10, fontWeight: '800', color: '#8a5912' }}>{t.replayReview}</Text>
      </Pressable>
      <ReplayAnalysisPanel open={open} onClose={() => setOpen(false)} />
    </>
  );
}

function Divider() {
  return <View style={{ width: 1, height: 14, backgroundColor: COLORS.hairline, opacity: 0.6 }} />;
}

// ─── Felt table (desktop / roomy) ───────────────────────────────────

function FeltTable({
  seatByPosition,
  seatColor,
  positions,
  density,
}: {
  seatByPosition: Record<Position, Seat>;
  seatColor: Record<Seat, string>;
  positions: Record<Seat, Position>;
  density: Density;
}) {
  const felt = useFeltSkin();
  return (
    <View
      style={{
        flex: 1,
        minWidth: 0,
        backgroundColor: felt.top,
        borderRadius: 24,
        padding: 16,
        borderWidth: 4,
        borderColor: 'rgba(216,168,90,0.45)',
        boxShadow: '0px 12px 32px rgba(0,0,0,0.22)',
        gap: 12,
      }}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'center' }}>
        <View style={{ width: 220 }}>
          <OppSeatCard
            seat={seatByPosition.top}
            position="top"
            seatColor={seatColor}
            density={density}
          />
        </View>
      </View>
      <View style={{ flex: 1, flexDirection: 'row', gap: 12, minHeight: 0 }}>
        <View style={{ width: 180 }}>
          <OppSeatCard
            seat={seatByPosition.left}
            position="left"
            seatColor={seatColor}
            density={density}
          />
        </View>
        <DiscardWell positions={positions} seatColor={seatColor} density={density} />
        <View style={{ width: 180 }}>
          <OppSeatCard
            seat={seatByPosition.right}
            position="right"
            seatColor={seatColor}
            density={density}
          />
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
  density,
}: {
  seat: Seat;
  position: Position;
  seatColor: Record<Seat, string>;
  density: Density;
}) {
  const { m, r } = useI18n();
  const playback = usePlayback();
  const { state, shownSeats, header, pov } = playback;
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
  const ringColor = seatColor[seat];
  const handTile = density === 'roomy' ? { w: 13, h: 18 } : { w: 10, h: 14 };
  return (
    <View
      style={{
        backgroundColor: isActive ? COLORS.red : 'rgba(255,255,255,0.92)',
        borderRadius: 12,
        borderWidth: 2,
        borderColor: isActive ? '#f3c54a' : COLORS.hairline,
        padding: 8,
        gap: 6,
        boxShadow: isActive ? '0px 4px 12px rgba(219,93,74,0.45)' : '0px 4px 12px rgba(0,0,0,0.18)',
      }}
    >
      {isActive ? <ActiveHalo /> : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <View
          style={{
            width: 20,
            height: 20,
            borderRadius: 10,
            borderWidth: 2,
            borderColor: ringColor,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text
            style={{
              fontFamily: 'Noto Serif TC',
              fontSize: 11,
              fontWeight: '700',
              color: isActive ? 'white' : COLORS.red,
            }}
          >
            {WIND_GLYPH[seatWind]}
          </Text>
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            style={{
              fontSize: 12,
              fontWeight: '800',
              color: isActive ? 'white' : COLORS.ink,
            }}
            numberOfLines={1}
          >
            {name}
            {isBot ? ` · ${m.bot.toUpperCase()}` : ''}
            {isDealer ? ` · ${m.dealer.toUpperCase()}` : ''}
          </Text>
          <Text
            style={{
              fontSize: 10,
              fontWeight: '700',
              color: isActive ? 'white' : COLORS.ink3,
            }}
          >
            {r.tiles(tiles.length)} · {score >= 0 ? `+${score}` : score}
          </Text>
        </View>
      </View>
      {faceUp ? (
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            gap: 2,
            justifyContent: 'center',
          }}
        >
          {tiles.map((t, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: hidden replay tiles can share placeholder ids
            <Tile key={`${tileId(t)}-${i}`} tile={t} width={handTile.w} height={handTile.h} />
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
    <View
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 2,
        justifyContent: 'center',
      }}
    >
      {Array.from({ length: count }, (_, i) => (
        <View
          // biome-ignore lint/suspicious/noArrayIndexKey: count-driven placeholders, no stable identity
          key={i}
          style={{
            width: w,
            height: h,
            borderRadius: 3,
            backgroundColor: '#5a8cb0',
            borderWidth: 0.5,
            borderColor: 'rgba(50,80,100,0.6)',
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
  density,
}: {
  positions: Record<Seat, Position>;
  seatColor: Record<Seat, string>;
  density: Density;
}) {
  // Three non-bottom seats, ordered left → top → right so the visual
  // perimeter reads counter-clockwise from the local seat.
  const order: Position[] = ['left', 'top', 'right'];
  const seats = order.map((pos) => {
    const seat = SEATS.find((s) => positions[s] === pos);
    return seat === undefined ? null : { seat, pos };
  });
  return (
    <View style={{ flexDirection: 'row', gap: 6, alignItems: 'stretch' }}>
      {seats.map((s) =>
        s === null ? null : (
          <MiniOppPill key={s.seat} seat={s.seat} seatColor={seatColor[s.seat]} density={density} />
        ),
      )}
    </View>
  );
}

function MiniOppPill({
  seat,
  seatColor,
  density: _density,
}: {
  seat: Seat;
  seatColor: string;
  density: Density;
}) {
  const { r } = useI18n();
  const playback = usePlayback();
  const { state, shownSeats, header, pov } = playback;
  const name = playerName(header, seat);
  const tiles = state.hands[seat];
  const melds = state.melds[seat];
  const score = state.scoreboard[seat];
  const faceUp = (pov === 'all' || pov === seat) && shownSeats.includes(seat);
  const isActive = state.phase === 'turn' && state.turn === seat;
  const seatWind = seatWindFor(state.dealer, seat);
  const sign = score >= 0 ? '+' : '';
  return (
    <View
      style={{
        flex: 1,
        minWidth: 0,
        backgroundColor: isActive ? COLORS.red : 'rgba(255,255,255,0.92)',
        borderRadius: 10,
        borderWidth: 2,
        borderColor: isActive ? '#f3c54a' : COLORS.hairline,
        paddingHorizontal: 6,
        paddingVertical: 4,
        gap: 3,
        boxShadow: isActive ? '0px 2px 8px rgba(219,93,74,0.45)' : '0px 2px 6px rgba(0,0,0,0.18)',
      }}
    >
      {isActive ? <ActiveHalo /> : null}
      {/* The score drops under a name that needs the whole width. */}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 5 }}>
        <View
          style={{ flexDirection: 'row', alignItems: 'center', gap: 5, flexGrow: 1, flexShrink: 1 }}
        >
          <View
            style={{
              width: 16,
              height: 16,
              borderRadius: 8,
              borderWidth: 1.5,
              borderColor: seatColor,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text
              style={{
                fontFamily: 'Noto Serif TC',
                fontSize: 10,
                fontWeight: '700',
                color: isActive ? 'white' : COLORS.red,
                lineHeight: 12,
              }}
            >
              {WIND_GLYPH[seatWind]}
            </Text>
          </View>
          <Text
            style={{
              fontSize: 11,
              fontWeight: '800',
              color: isActive ? 'white' : COLORS.ink,
              flexShrink: 1,
              minWidth: 0,
            }}
          >
            {name}
          </Text>
        </View>
        <Text
          style={{
            fontSize: 10,
            fontWeight: '900',
            fontFamily: 'Courier',
            paddingHorizontal: 4,
            borderRadius: 3,
            backgroundColor: isActive ? 'rgba(0,0,0,0.18)' : COLORS.creamLow,
            color: isActive ? 'white' : score >= 0 ? SUCCESS_PILL.fg : COLORS.red,
          }}
        >
          {sign}
          {score}
        </Text>
      </View>
      {faceUp ? (
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            gap: 1,
            justifyContent: 'center',
          }}
        >
          {tiles.map((t, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: hidden replay tiles can share placeholder ids
            <Tile key={`${tileId(t)}-${i}`} tile={t} width={10} height={14} />
          ))}
        </View>
      ) : (
        <Text
          style={{
            fontSize: 9,
            color: isActive ? 'white' : COLORS.ink3,
            fontWeight: '700',
          }}
        >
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
  positions,
  seatColor: _seatColor,
  density,
}: {
  positions: Record<Seat, Position>;
  seatColor: Record<Seat, string>;
  density: Density;
}) {
  const { m } = useI18n();
  const playback = usePlayback();
  const { state } = playback;
  const order = state.discardOrder;
  const lastId = state.lastDiscard ? tileId(state.lastDiscard.tile) : null;
  const felt = useFeltSkin();
  const tileSize = discardTileSizeFor(density);
  const tileColor = (seat: Seat): string => SEAT_COLOR[positions[seat]];
  return (
    <View
      testID="replay-discard-well"
      style={{
        flex: 1,
        minHeight: 0,
        minWidth: 0,
        backgroundColor: felt.bottom,
        borderRadius: 16,
        borderWidth: density === 'roomy' ? 1 : 3,
        borderColor: density === 'roomy' ? 'rgba(255,255,255,0.12)' : 'rgba(216,168,90,0.45)',
        padding: density === 'roomy' ? 12 : density === 'portrait' ? 6 : 10,
        gap: density === 'portrait' ? 3 : 6,
        boxShadow: density === 'roomy' ? undefined : '0px 6px 18px rgba(0,0,0,0.22)',
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Text
          style={{
            fontSize: 9,
            fontWeight: '900',
            letterSpacing: 0.6,
            color: 'rgba(255,255,255,0.72)',
          }}
        >
          {m.discards.toUpperCase()}
        </Text>
        <Text style={{ fontSize: 9, fontWeight: '700', color: CAPTION_ON_FELT }}>
          · {order.length}
        </Text>
      </View>
      <ScrollView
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
                style={{
                  borderRadius: 4,
                  boxShadow: isLast
                    ? '0px 0px 0px 1.5px #d8a85a, 0px 0px 6px rgba(216,168,90,0.5)'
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
                  backgroundColor: tileColor(entry.from),
                }}
              />
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

function discardTileSizeFor(density: Density): { w: number; h: number } {
  if (density === 'roomy') return { w: 22, h: 30 };
  if (density === 'landscape') return { w: 16, h: 22 };
  return { w: 20, h: 28 };
}

// ─── Self seat card / strip ─────────────────────────────────────────

function SelfCard({
  seat,
  seatColor,
  density,
}: {
  seat: Seat;
  seatColor: Record<Seat, string>;
  density: Density;
}) {
  const { m, r } = useI18n();
  const playback = usePlayback();
  const { state, shownSeats, header } = playback;
  const name = playerName(header, seat);
  const tiles = state.hands[seat];
  const melds = state.melds[seat];
  const score = state.scoreboard[seat];
  const isDealer = state.dealer === seat;
  const isLocal = header.localSeat === seat;
  const seatWind = seatWindFor(state.dealer, seat);
  const handSize = density === 'roomy' ? { w: 24, h: 34 } : { w: 22, h: 30 };
  return (
    <View
      style={{
        backgroundColor: 'rgba(251,248,240,0.94)',
        borderRadius: 14,
        borderWidth: 2,
        borderColor: COLORS.hairline,
        padding: density === 'roomy' ? 12 : 10,
        gap: 6,
        boxShadow: '0px -2px 12px rgba(0,0,0,0.12)',
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View
          style={{
            width: density === 'roomy' ? 24 : 20,
            height: density === 'roomy' ? 24 : 20,
            borderRadius: density === 'roomy' ? 12 : 10,
            borderWidth: 2,
            borderColor: seatColor[seat],
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text
            style={{
              fontFamily: 'Noto Serif TC',
              fontSize: density === 'roomy' ? 13 : 11,
              fontWeight: '700',
              color: COLORS.red,
            }}
          >
            {WIND_GLYPH[seatWind]}
          </Text>
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            style={{
              fontSize: density === 'roomy' ? 13 : 11,
              fontWeight: '900',
              color: COLORS.ink,
            }}
            numberOfLines={1}
          >
            {isLocal ? r.nameIsYou(name) : name}
            {isDealer ? ` · ${m.dealer.toUpperCase()}` : ''}
          </Text>
          <Text style={{ fontSize: 10, fontWeight: '700', color: COLORS.ink3 }}>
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
        <Hand tiles={tiles} sortMode="suit" tileWidth={handSize.w} tileHeight={handSize.h} />
      ) : (
        <FaceDownRow count={tiles.length} orientation="horizontal" />
      )}
    </View>
  );
}

function SelfStrip({ seat, seatColor }: { seat: Seat; seatColor: Record<Seat, string> }) {
  const { m } = useI18n();
  // Landscape variant — single horizontal row with name + score
  // inline + the hand to the right. Keeps the felt + events visible
  // above without a tall card.
  const playback = usePlayback();
  const { state, shownSeats, header } = playback;
  const name = playerName(header, seat);
  const tiles = state.hands[seat];
  const score = state.scoreboard[seat];
  const seatWind = seatWindFor(state.dealer, seat);
  const isLocal = header.localSeat === seat;
  return (
    <View
      style={{
        backgroundColor: 'rgba(251,248,240,0.94)',
        borderRadius: 10,
        borderWidth: 1,
        borderColor: COLORS.hairline,
        paddingHorizontal: 8,
        paddingVertical: 4,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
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
        }}
      >
        <Text
          style={{
            fontFamily: 'Noto Serif TC',
            fontSize: 11,
            fontWeight: '700',
            color: COLORS.red,
          }}
        >
          {WIND_GLYPH[seatWind]}
        </Text>
      </View>
      <Text style={{ fontSize: 10, fontWeight: '900', color: COLORS.ink, flexShrink: 0 }}>
        {isLocal ? m.you : name} · {score >= 0 ? `+${score}` : score}
      </Text>
      <View style={{ flex: 1, minWidth: 0 }}>
        {shownSeats.includes(seat) ? (
          <Hand tiles={tiles} sortMode="suit" tileWidth={18} tileHeight={26} />
        ) : (
          <FaceDownRow count={tiles.length} orientation="horizontal" />
        )}
      </View>
    </View>
  );
}

// ─── Events transcript ─────────────────────────────────────────────

function EventsRail({ density }: { density: Density }) {
  const { r } = useI18n();
  const playback = usePlayback();
  const handNumber = useHandNumber();
  const events = playback.events;
  if (events.length === 0 && density !== 'roomy') return null;
  const compact = density !== 'roomy';
  return (
    <View
      style={{
        width: compact ? 200 : 320,
        flexShrink: 0,
        backgroundColor: 'rgba(255,255,255,0.94)',
        borderRadius: compact ? 12 : 16,
        borderWidth: 1,
        borderColor: COLORS.hairline,
        padding: compact ? 8 : 12,
        gap: compact ? 4 : 6,
        boxShadow: compact ? '0px 4px 16px rgba(0,0,0,0.2)' : '0px 8px 24px rgba(0,0,0,0.2)',
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          paddingBottom: 4,
          borderBottomWidth: 1,
          borderBottomColor: COLORS.hairline,
        }}
      >
        <Text
          style={{
            fontSize: compact ? 9 : 10,
            fontWeight: '900',
            color: COLORS.ink3,
            letterSpacing: 0.8,
          }}
        >
          {r.events.toUpperCase()}
        </Text>
        <View style={{ flex: 1 }} />
        <Text
          style={{
            fontSize: compact ? 8 : 9,
            fontWeight: '700',
            color: COLORS.ink3,
            letterSpacing: 0.4,
          }}
        >
          {r.hand(handNumber).toUpperCase()}
        </Text>
      </View>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ gap: 2 }}
        showsVerticalScrollIndicator={false}
      >
        {events.length === 0 ? (
          <Text style={{ fontSize: 11, color: COLORS.ink3, fontWeight: '600', padding: 4 }}>
            {r.noEvents}
          </Text>
        ) : (
          events.map((e, i) => (
            <EventRow
              // biome-ignore lint/suspicious/noArrayIndexKey: events array is stable per frame
              key={i}
              event={e}
              latest={i === events.length - 1}
              compact={compact}
            />
          ))
        )}
      </ScrollView>
    </View>
  );
}

function EventRow({
  event,
  latest,
  compact,
}: {
  event: ReturnType<typeof usePlayback>['events'][number];
  latest: boolean;
  compact: boolean;
}) {
  const i18n = useI18n();
  const { header } = usePlayback();
  const kind = eventKind(event);
  const borderColor = latest ? COLORS.red : EVENT_BORDER[kind];
  return (
    <View
      style={{
        flexDirection: 'row',
        gap: compact ? 6 : 8,
        paddingHorizontal: compact ? 4 : 4,
        paddingVertical: compact ? 4 : 6,
        borderRadius: compact ? 4 : 6,
        borderLeftWidth: 3,
        borderLeftColor: borderColor,
        paddingLeft: compact ? 6 : 8,
        backgroundColor: latest ? '#fdf1e6' : 'transparent',
      }}
    >
      <Text
        style={{
          fontFamily: 'Courier',
          fontSize: compact ? 9 : 10,
          fontWeight: '800',
          color: COLORS.ink3,
          width: compact ? 32 : 38,
          flexShrink: 0,
        }}
      >
        ·
      </Text>
      <Text
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: compact ? 10 : 12,
          color: COLORS.ink,
          fontWeight: '600',
          lineHeight: compact ? 14 : 16,
        }}
        numberOfLines={2}
      >
        {describeEvent(event, (seat) => playerName(header, seat), i18n)}
      </Text>
    </View>
  );
}

function LatestEventTicker() {
  const i18n = useI18n();
  const playback = usePlayback();
  const { header } = playback;
  const events = playback.events;
  if (events.length === 0) return null;
  const latest = events[events.length - 1]!;
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: COLORS.hairline,
        borderLeftWidth: 3,
        borderLeftColor: COLORS.red,
        backgroundColor: 'rgba(255,255,255,0.94)',
      }}
    >
      <Text
        style={{
          flex: 1,
          minWidth: 0,
          fontSize: 11,
          fontWeight: '700',
          color: COLORS.ink,
        }}
      >
        {describeEvent(latest, (seat) => playerName(header, seat), i18n)}
      </Text>
    </View>
  );
}

// ─── Active-turn halo (ported from OppHandStrip.ActiveHalo) ─────────

function ActiveHalo() {
  const t = usePulse({ durationMs: PULSE_TEMPO.state });
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const GROWTH_PX = 3;
  const sx = size && size.w > 0 ? 1 + (GROWTH_PX * 2) / size.w : 1;
  const sy = size && size.h > 0 ? 1 + (GROWTH_PX * 2) / size.h : 1;
  const scaleX = t.interpolate({ inputRange: [0, 1], outputRange: [1, sx] });
  const scaleY = t.interpolate({ inputRange: [0, 1], outputRange: [1, sy] });
  const opacity = t.interpolate({ inputRange: [0, 1], outputRange: [0, 0.6] });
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
        borderColor: COLORS.gold,
        opacity,
        transform: [{ scaleX }, { scaleY }],
      }}
    />
  );
}
