import type { Action, GameState, Tile as MTile, Seat } from '@mahjong/game-logic';
import { seatWindFor, tileId } from '@mahjong/game-logic';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Matrix4 } from 'three';
import { useI18n } from '../../i18n';
import { tileName } from '../../i18n/tiles';
import type { TransportStatus } from '../../net/transport';
import { type LobbyState, nameForSeat, useGame } from '../../state/game';
import { useActiveTutorialStep, useTutorial } from '../../state/tutorial';
import { ClaimBar, claimFooterPad } from '../../ui/ClaimBar';
import { ChatBubbles } from '../../ui/match/ChatBubbles';
import { ClaimAnnouncementToast } from '../../ui/match/ClaimAnnouncementToast';
import { ClaimMissedToast } from '../../ui/match/ClaimMissedToast';
import { CoachingHintBar } from '../../ui/match/CoachingHintBar';
import { ConnectionBanner } from '../../ui/match/ConnectionBanner';
import { claimOffer } from '../../ui/match/claimOffer';
import { MatchModals } from '../../ui/match/MatchModals';
import { denseReadySize, readyTilesFit, THUMB_READY_MOST } from '../../ui/match/readyFit';
import type { SortMode } from '../../ui/match/SortPicker';
import { type Position, SEAT_COLOR } from '../../ui/match/seatColor';
import { layoutFor } from '../../ui/match/seatPlacement';
import { computeStripToastLayout } from '../../ui/match/stripToastLayout';
import { ThumbControls } from '../../ui/match/ThumbControls';
import { GLASS, GlassButton, isLowQualityTier, quietButtonStyle } from '../../ui/match/tableGlass';
import type { ThumbSide } from '../../ui/match/thumbHelpers';
import { MENU } from '../../ui/menu/palette';
import { useChineseFont } from '../../ui/tableMarks';
import { TutorialTarget } from '../../ui/tutorial/TargetRegistry';
import { useReducedMotion } from '../../ui/tutorial/useReducedMotion';
import { type SceneContext, type SceneHandle, SceneHost } from '../core/SceneHost';
import { publishClaimTile } from '../core/sceneRects';
import { TILE_H } from '../tiles/geometry';
import { type DiscardBox, useDiscardBrowser } from './browseDiscards';
import {
  cameraFor,
  classifyViewport,
  fitZoomBlockToShelf,
  growZoomBlock,
  heldHandFrameFor,
  heldHandParkedBaseline,
  heldHandTilePx,
  heldHandTopPx,
  landscapeZoomCameraFor,
  matchRowFor,
  ownRowGap,
  PORTRAIT_BAND_BIAS,
  PORTRAIT_BAND_GAP,
  PORTRAIT_BAND_TOP,
  PORTRAIT_CHROME_TOP,
  PORTRAIT_FAR_RAIL_POINT,
  PORTRAIT_RIVER_SCALE,
  PORTRAIT_STRIP_H,
  PORTRAIT_STRIP_PAD,
  PORTRAIT_STRIP_TOP,
  portraitDiceBandShort,
  portraitMetrics,
  type RiverZoomBlock,
  riverZoomBlock,
  riverZoomCameraFor,
  rowOverhangFeltFor,
  sheetCameraFor,
  sideSeamFeltFor,
  TABLE_PARALLAX,
  type ViewportClass,
  type WideRow,
  ZOOM_BLOCK_RESERVED,
  zoomBlockForHand,
  zoomNearPoint,
} from './cameraPresets';
import { discardBoxCorners } from './choreography';
import { desktopFooterFit, FOOTER_GAP, OWN_BADGE_W } from './desktopFooter';
import {
  ActionCtas,
  ActionRow,
  FOOTER_LEADING_MAX,
  hasActionCtas,
  ReadyBadgeCta,
} from './hud/ActionRow';
import { DrawPill, HandRail } from './hud/HandRail';
import { HIDDEN_TEXT, HitTargets, type HitTargetsHandle, type HudRects } from './hud/HitTargets';
import { MenuButtons } from './hud/MenuButtons';
import { PortraitSeatBadge } from './hud/PortraitSeatBadge';
import { ResultVeil } from './hud/ResultVeil';
import { SeatBadge, type SeatBadgeModel } from './hud/SeatBadges';
import { SeatPiles } from './hud/SeatPiles';
import { StatusPill } from './hud/StatusPill';
import { TableChip } from './hud/TableChip';
import { TurnChip } from './hud/TurnChip';
import {
  CENTRE_PLATE_RADIUS,
  FAR_SEAT_OUT,
  FELT_HALF,
  HAND_Z,
  type HeldHandFrame,
  heldRowSplit,
  type Layout,
  meldsRowWidth,
  orderOwnHand,
  RAIL_MELD_Z,
  RAIL_TOP,
  RAIL_WIDTH,
  type Rel,
  rowTuningFor,
  SIDE_MELD_GAP_BEHIND,
  SIDE_MELD_SCALE_PORTRAIT,
  SIDE_SEAT_OUT_DESKTOP,
  SIDE_SEAT_OUT_LOW,
  SIDE_SEAT_OUT_PORTRAIT,
  SIDE_WALL_IN_LOW,
  toWorld,
  WALL_OVERHANG_OUTER,
  zoomMeldShelf,
} from './layout';
import {
  growRect,
  padRect,
  rectsClose,
  type ScreenRect,
  type TileCornerPoint,
  topFaceRect,
  unionRects,
  wallTargetRect,
} from './picking';
import {
  acquireTableScene,
  releaseTableScene,
  TABLE_POOL_KEY,
  type TableDebugSnapshot,
  type TableDebugTile,
  type TableScene,
} from './TableScene';

/**
 * The Three.js match shell `Match.tsx` mounts when the renderer
 * resolves to `'3d'`. Composes `SceneHost` (canvas + loop + camera
 * rig) with `TableScene` (felt, walls, hands, rivers, melds, plate,
 * dice — every tile through one `TilePool`) and a DOM glass HUD that
 * reuses the classic shells' logic components (`ClaimBar`,
 * `ResultPanel`, `MatchModals`, toasts, chat bubbles).
 *
 * Game state flows in through `sharedProps` (the same contract the
 * classic shells take) and is projected into the scene by `sync()`;
 * motion lives in the loop, never in React state. Anything tappable in
 * 3D is mirrored by a projected DOM hit-target (`hud/HitTargets`).
 *
 * Three viewport classes, three compositions:
 *   - phone portrait — the whole table fills the width under a chrome
 *     row + seat strip; the user's hand is *held* near the camera in
 *     two rows (`heldHandFrameFor`) so tiles stay ≥ 44 CSS px, a lit
 *     apron with the table's contact shadow between the near rail and
 *     the hand, and an action tray under the hand (turn chip, or the
 *     claim strip / declare CTAs) above the footer row.
 *   - phone landscape — low wide camera, hand across the bottom, 38 px
 *     chrome in the top-left (the root `FullscreenPrompt` owns the
 *     top-right), side badges in the top corners, a dense claim strip
 *     just above the hand, a 40 px footer tucked under it.
 *   - desktop — cinematic 3/4 view, badges projected beside each seat,
 *     claim strip in the footer's centre slot under the hand, CTAs
 *     inline in the action row, sort control at the right.
 */
export interface Table3DShellProps {
  state: GameState;
  seat: Seat;
  lobby: LobbyState | null;
  matchCode: string | null;
  isHost: boolean;
  myTurn: boolean;
  needsDraw: boolean;
  canTsumo: boolean;
  tsumoFaan: number | null;
  concealedGangTiles: readonly MTile[];
  promotedGangTiles: readonly MTile[];
  connectionStatus?: 'idle' | TransportStatus | undefined;
  reconnectAttempt?: number | undefined;
  reconnectExhausted?: boolean | undefined;
  onReconnect?: (() => void) | undefined;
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
  onSelectTile?: ((id: number) => void) | undefined;
  /** Phone portrait: puts the player's controls on this side, under the hand. */
  thumbSide?: ThumbSide | null | undefined;
  /** Sends the coach's bar away; `null` while the coach has nothing to say. */
  dismissCoach: (() => void) | null;
  readyWaits: readonly MTile[];
  sortMode?: SortMode | undefined;
  onSortModeChange?: ((m: SortMode) => void) | undefined;
  seatToPosition?: Record<Seat, Position> | undefined;
  onAction: (a: Action) => void;
  onLeave: () => void;
  onSendChat: (text: string) => void;
  onTileTap: (t: MTile) => void;
  settingsOpen: boolean;
  setSettingsOpen: (v: boolean) => void;
  logOpen: boolean;
  setLogOpen: (v: boolean) => void;
  referenceOpen: boolean;
  setReferenceOpen: (v: boolean) => void;
  scoringOpen: boolean;
  setScoringOpen: (v: boolean) => void;
  playersOpen: boolean;
  setPlayersOpen: (v: boolean) => void;
  menuOpen: boolean;
  setMenuOpen: (v: boolean) => void;
  /** WebGL can't draw this table (any more) — the caller shows the classic one. */
  onFatal: () => void;
}

declare global {
  // eslint-disable-next-line no-var
  var __MAHJONG_DEBUG_TILE_SHEET__: boolean | undefined;
  // eslint-disable-next-line no-var
  var __MAHJONG_TABLE_3D_DEBUG__:
    | ((opts?: TableDebugOptions) => TableDebugSnapshotWithRects | null)
    | undefined;
}

/** `__MAHJONG_TABLE_3D_DEBUG__` options: `corners` adds every tile's box corners (`TableScene.tileCorners`). */
export interface TableDebugOptions {
  corners?: boolean | undefined;
}
/**
 * The scene's debug snapshot with every tile's projected screen rect and,
 * on request, its box corners (test seam). The corners are opt-in so the
 * motion samplers, which poll this at 40 ms, keep their snapshot cheap.
 */
export interface TableDebugSnapshotWithRects extends TableDebugSnapshot {
  tiles: (TableDebugTile & { rect: ScreenRect | null; corners?: TileCornerPoint[] | null })[];
}

/**
 * Wide-preset void: the parlour lamp over the table. Two warm radials in
 * the accent gold (rgba 216,168,90) — a lamp cone from the top edge and
 * a wide low falloff behind the table centre — so a probe in desktop's
 * side voids reads warm-olive (R within ~15 % of G) rather than the flat
 * green-black of the bare gradient (round-4 #8: every sample was neutral
 * green); the cooler green radial under them keeps the felt's halo.
 */
const VOID_BG =
  'radial-gradient(ellipse 70% 45% at 50% 0%, rgba(216,168,90,0.15) 0%, rgba(216,168,90,0.06) 55%, rgba(216,168,90,0) 100%), ' +
  'radial-gradient(ellipse 95% 70% at 50% 45%, rgba(216,168,90,0.1) 0%, rgba(216,168,90,0.065) 50%, rgba(216,168,90,0) 90%), ' +
  'radial-gradient(ellipse 80% 45% at 50% 34%, rgba(58,74,58,0.28), rgba(58,74,58,0) 70%), ' +
  'linear-gradient(180deg, #0b120f 0%, #16241d 100%)';
/**
 * Portrait void. The table is width-bound, so the band above it (the
 * far rail under the seat strip, where toasts land) and the apron below
 * it (between the near rail and the held hand) are structural. The apron
 * is painted as the lit edge of the parlour floor under the table: a
 * contact shadow that takes the top ~10 px to near-black (rgba 0.78 →
 * the floor reads as *under* the rail), then a warm lacquer-brown floor
 * tone (#2a1d14 at 0.55) that fades into the void by the hand's top edge
 * (`apronH`), so the table stands on something and the hand is held in
 * front of it. Round-4 #5: the earlier radial glow measured as an ~8-unit
 * RGB dip across the band — the floor is now a stop-to-stop linear band
 * whose colours are chosen to be seen, not implied.
 */
function portraitVoidBg(
  centrePct: number,
  nearRailBottom: number | null,
  apronH: number | null,
): string {
  const c = Math.round(centrePct * 10) / 10;
  const top = nearRailBottom !== null ? Math.round(nearRailBottom) : null;
  const h = Math.max(24, Math.round(apronH ?? 36));
  const apron =
    top !== null
      ? `linear-gradient(180deg, rgba(0,0,0,0) ${top - 1}px, rgba(4,6,5,0.85) ${top}px, rgba(8,10,8,0.7) ${top + 9}px, rgba(42,29,20,0.58) ${top + 16}px, rgba(46,32,20,0.42) ${top + Math.round(h * 0.6)}px, rgba(30,26,18,0.12) ${top + h - 2}px, rgba(30,26,18,0) ${top + h + 2}px), ` +
        `radial-gradient(ellipse 70% ${Math.round(h * 1.3)}px at 50% ${top + Math.round(h * 0.55)}px, rgba(176,132,72,0.28) 0%, rgba(120,96,56,0.14) 55%, rgba(58,74,58,0) 100%), `
      : '';
  // The lamp above the table: a warm radial behind the chrome + seat
  // strip, so the band over the far rail reads as lit rather than as
  // neutral void (round-4 #8).
  return (
    `${apron}radial-gradient(ellipse 110% 28% at 50% 4%, rgba(216,168,90,0.12) 0%, rgba(216,168,90,0.05) 50%, rgba(216,168,90,0) 100%), ` +
    `radial-gradient(ellipse 150% 46% at 50% ${c}%, rgba(138,118,72,0.5) 0%, rgba(98,108,68,0.3) 40%, rgba(58,74,58,0.1) 62%, rgba(58,74,58,0) 78%), ` +
    `linear-gradient(180deg, #080c0a 0%, #16241c ${c}%, #0d1511 100%)`
  );
}
/**
 * Landscape river zoom: tiles cropped by the frame's side edges fade out
 * under these — opaque for the first 12 px so a wall column at the very
 * edge is hidden, not merely darkened. The portrait zoom lays out no
 * wall and no side seat (`hideWalls` / `hideSideSeats`), so nothing
 * reaches its edges and the veils would only dim the side rivers' far
 * rows.
 */
const ZOOM_EDGE_W = 28;
const ZOOM_EDGE_SOLID = 12;
/**
 * Wide presets: the user's seat badge hangs off this world x on the own
 * hand's line, its right edge 14 px further left. The left wall's
 * pinwheel overhang (`layout.WALL_STAGGER`) runs down to z ≈ 10.8 and
 * its yawed tip swings out to x ≈ −9.88 (`layout.WALL_OVERHANG_OUTER`),
 * so the badge anchors a third of a tile outside that tip's outer face
 * rather than on the old −8.6, which put its right edge under the
 * overhanging stack (round-4 pinwheel).
 */
const BOTTOM_BADGE_X = -WALL_OVERHANG_OUTER - 0.3;
/**
 * Desktop: the user's badge is anchored on the near *rail's* top, not
 * the own-hand line. On the hand line (y 0.9, z 11.05) it shared the
 * left wall's tip stack's screen band — the stack's near end stands at
 * z 10.76, its silhouette runs to the badge's right edge — and read as
 * crowding the stack (round-6). The rail's centre line (`RAIL_MELD_Z`,
 * 1.4 nearer the camera, `RAIL_TOP` 0.53 up) projects ≈ 50 px lower:
 * the badge's top clears the stack's base corner by ~20 px and the
 * glass sits on wood, the one table surface that never holds a tile
 * (the portrait toast's rule).
 */
const BOTTOM_BADGE_Z = RAIL_MELD_Z;

const EMPTY_RECTS: HudRects = {
  ownHand: null,
  wallDraw: null,
  river: null,
  riverTap: null,
  discards: null,
  plateBottom: null,
  farRailTop: null,
  farRowTop: null,
  nearRailBottom: null,
  riverBlockBottom: null,
  feltNearRight: null,
  ownBadgeRight: null,
};
const POSITIONS: Position[] = ['bottom', 'right', 'top', 'left'];
const REL_OF_POSITION: Record<Position, Rel> = { bottom: 0, right: 1, top: 2, left: 3 };
/** Height of the top chrome row (pill / menu buttons), CSS px. */
const CHROME_H = 44;
/**
 * Landscape chrome runs 38 px under an 8 px pad so the row's bottom edge
 * (y = 46) clears the far seat's rail-standing melds (tops at y ≈ 56 from
 * the 27° preset) and the far wall's projected top (y ≈ 79) by ≥ 8 px
 * instead of touching them.
 */
const CHROME_H_LANDSCAPE = 38;
/**
 * Landscape footer: 5 px safe pad + 40 px dense pills (37 px claim
 * strip) fit under the hand with ≥ 8 px between the strip's top border
 * and the tiles' bottom edge.
 */
const LANDSCAPE_FOOTER_PAD = 5;
/** Landscape footer width below which the user's badge is only its wind while a claim is open. */
const CLAIM_BADGE_MIN_W = 700;
/** The same with a ready-hand badge, which then takes the user's badge's place. */
const CLAIM_READY_MIN_W = 900;
/** Room the player's own badge keeps beside a ready-hand badge in portrait's footer. */
const FOOTER_BADGE_MIN_W = { narrow: 110, wide: 150 };
/** Portrait's tray: the widest its row gets, and the gap between its two halves. */
const TRAY_ROW_MAX_W = 480;
const TRAY_ROW_GAP = 12;
/** Room for the turn chip beside a ready-hand badge in landscape's footer. */
const LANDSCAPE_TURN_W = 210;
/** Room for the claim strip at its fullest: peng, gang, pass and three runs. */
const CLAIM_STRIP_FULL_W = 470;
/**
 * Desktop footer: 12 px safe pad (the chrome keeps 24). The footer's one
 * row grows upward from here into the void band under the hand row; see
 * `desktopBand`.
 */
const DESKTOP_FOOTER_PAD = 12;
/**
 * Air kept between the hand row's projected extent (`hudRects.ownHand`,
 * which already carries a 6 px pad) and any footer control.
 */
const DESKTOP_HAND_CLEAR = 4;
/**
 * Height of the desktop claim strip at `size="large"` (48 × 66 live
 * tile + 6 px pads + border + countdown bar). The strip only takes the
 * large size while the band under the hand can hold it; otherwise it
 * falls back to the 37 px `footer` strip rather than climbing onto the
 * tiles (round-FB1 critic: 10 px of every tile under the strip covered).
 */
const CLAIM_STRIP_LARGE_H = 84;
/** The coach's `brief` bar with two lines of text, and the width it needs for no more. */
const COACH_BRIEF_H = 76;
const COACH_BRIEF_W = 400;
/** Any narrower and the coach's `line` bar cannot say which tile to discard. */
const COACH_MIN_W = 240;
/** What the seat badge and the sort control take of the coach's row, gaps included. */
const COACH_BESIDE = { landscape: 374, desktop: 466 };
/** What one gang button takes. */
const COACH_GANG_W = 170;
/**
 * Portrait phones ≤ 420 CSS px wide render at DPR 2 even on the `low`
 * tier: the canvas is small (≈ 1.5 MP) and the full-table river tiles
 * are ~19 CSS px, where the 1.5 clamp visibly softens the glyphs.
 */
const PORTRAIT_SHARP_MAX_WIDTH = 420;

/**
 * Table preset for a viewport. The river zoom (tap the discards) applies
 * on both phone classes: portrait eases the table in under the held
 * hand; landscape lifts the camera to `LANDSCAPE_ZOOM_ELEV_DEG` (62°)
 * over the river block, framed between the chrome row and the footer
 * (the hand leaves the frame — the ✕ in the chrome or the footer's hand
 * rail brings it back; a claim window or a declare CTA ends the zoom by
 * itself). Desktop rivers read at 38–40 px and stay inert. `shelfDepth`
 * is the felt the portrait zoom's meld shelf takes past the near river
 * (`zoomMeldShelf`), which the plan view keeps in frame above the hand;
 * `block` the river block the portrait zoom frames (`riverZoomBlock`);
 * `row` the user's row, which the wide cameras keep on screen.
 */
function presetFor(
  width: number,
  height: number,
  topInset: number,
  zoom: boolean,
  shelfDepth = 0,
  block: RiverZoomBlock = ZOOM_BLOCK_RESERVED,
  row?: WideRow,
  bottomInset = 0,
) {
  const cls = classifyViewport(width, height);
  if (zoom && cls === 'phone-portrait')
    return riverZoomCameraFor(width, height, topInset, shelfDepth, block, bottomInset);
  if (zoom && cls === 'phone-landscape') {
    const yTop = 8 + topInset + CHROME_H_LANDSCAPE + 6;
    // The near wall's inner top edge lands just off the bottom edge.
    return landscapeZoomCameraFor(width, height, yTop, height + 3);
  }
  return cameraFor(width, height, topInset, row, bottomInset);
}
/**
 * Held-hand frame for a viewport, or null outside phone portrait.
 * `parked` lays the hand out below the viewport (`heldHandParkedBaseline`)
 * — the tutorial's opening-dice step on short phones — from the same
 * preset, so the camera holds still and the hand springs up on exit.
 */
function heldFrameFor(
  width: number,
  height: number,
  topInset: number,
  zoom: boolean,
  parked: boolean,
  shelfDepth = 0,
  block: RiverZoomBlock = ZOOM_BLOCK_RESERVED,
  bottomInset = 0,
): HeldHandFrame | null {
  if (classifyViewport(width, height) !== 'phone-portrait') return null;
  const preset = presetFor(
    width,
    height,
    topInset,
    zoom,
    shelfDepth,
    block,
    undefined,
    bottomInset,
  );
  return parked
    ? heldHandFrameFor(preset, width, height, heldHandParkedBaseline(width, height), bottomInset)
    : heldHandFrameFor(preset, width, height, undefined, bottomInset);
}
/**
 * Approximate height of a glass toast, CSS px (anchor maths only): the
 * claim toast's 32 px glyph line + 7 px pads + border.
 */
const TOAST_H = 50;
/** The same of the `compact` one, for the seat strip's row. */
const STRIP_TOAST_H = 44;
/** The score strip mirrors the table: left seat, far seat, right seat. */
const STRIP_CELL_ALIGN: Record<Position, 'start' | 'center' | 'end'> = {
  left: 'start',
  top: 'center',
  right: 'end',
  bottom: 'center',
};
/** Width the root `FullscreenPrompt` reserves at the landscape top-right. */
const FULLSCREEN_PROMPT_W = 124;

export function Table3DShell(props: Table3DShellProps) {
  const { m, locale } = useI18n();
  const chineseFont = useChineseFont();
  const reducedMotion = useReducedMotion();
  const felt = useGame((s) => s.settings.felt);
  const tileBack = useGame((s) => s.settings.tileBack);
  const tileAssist = useGame((s) => s.settings.tileAssist);
  const manualOrder = useGame((s) => s.manualOrder);
  const shuffling = useGame((s) => s.shuffling);
  const drawAnimation = useGame((s) => s.drawAnimation);
  const clearDrawAnimation = useGame((s) => s.clearDrawAnimation);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const vpClass: ViewportClass = classifyViewport(width, height);
  const compact = vpClass !== 'desktop';
  const portrait = vpClass === 'phone-portrait';
  const denseReady = denseReadySize(locale, chineseFont, portrait);
  const landscape = vpClass === 'phone-landscape';
  const thumbSide = portrait ? (props.thumbSide ?? null) : null;
  const pad = compact ? 12 : 24;
  const chromeH = landscape ? CHROME_H_LANDSCAPE : CHROME_H;
  // Portrait HUD metrics under the hand (`portraitMetrics`).
  const { trayH, footGap } = portraitMetrics(height, insets.bottom);
  const sortMode: SortMode = props.sortMode ?? 'suit';
  const tileSheet = globalThis.__MAHJONG_DEBUG_TILE_SHEET__ === true;

  const sceneRef = useRef<TableScene | null>(null);
  const hoverIdRef = useRef<number | null>(null);
  useEffect(() => {
    sceneRef.current?.setHover(props.selectedTileId ?? hoverIdRef.current);
  }, [props.selectedTileId]);
  const onHoverTile = useCallback(
    (id: number | null) => {
      hoverIdRef.current = id;
      sceneRef.current?.setHover(id ?? props.selectedTileId ?? null);
    },
    [props.selectedTileId],
  );
  const ctxRef = useRef<SceneContext | null>(null);
  const hitRef = useRef<HitTargetsHandle | null>(null);
  const badgeEls = useRef<Partial<Record<Position, HTMLDivElement | null>>>({});
  const badgeSizeCache = useRef(new WeakMap<HTMLElement, { w: number; h: number }>());
  const badgeTransformCache = useRef(new WeakMap<HTMLElement, string>());
  const badgeRoRef = useRef<ResizeObserver | null>(null);
  const lastCam = useRef(new Matrix4());
  const lastRects = useRef<HudRects>(EMPTY_RECTS);
  const lastRectPush = useRef(Number.NEGATIVE_INFINITY);
  const settleFrames = useRef(0);
  const heldRef = useRef<HeldHandFrame | null>(null);
  const topInsetRef = useRef(insets.top);
  topInsetRef.current = insets.top;
  const bottomInsetRef = useRef(insets.bottom);
  bottomInsetRef.current = insets.bottom;
  const [hudRects, setHudRects] = useState<HudRects>(EMPTY_RECTS);
  const rootRef = useRef<HTMLDivElement | null>(null);
  // What a press on the rivers picks from. Faces, because a tile's whole box
  // takes in its side, which lies over the next tile's face. They are projected
  // when a press asks, and kept until `reproject` sees something move.
  const discardFaces = useRef<readonly DiscardBox[] | null>(null);
  const readDiscardFaces = useCallback((): readonly DiscardBox[] => {
    if (discardFaces.current) return discardFaces.current;
    const scene = sceneRef.current;
    if (!scene?.layout) return [];
    const faces: DiscardBox[] = [];
    for (const s of scene.layout) {
      const rect = s?.zone === 'discard' ? scene.tileFaceRect(s.id) : null;
      if (s && rect) faces.push({ id: s.id, rect });
    }
    discardFaces.current = faces;
    return faces;
  }, []);
  const settledDiscards = useRef<{ layout: Layout | null; rects: ScreenRect[]; ids: number[] }>({
    layout: null,
    rects: [],
    ids: [],
  });
  // The box around the settled discards, kept until the layout changes.
  const discardBox = useRef<{ layout: Layout; corners: [number, number, number][] } | null>(null);
  // The frame around the discard being read, and that discard.
  const browseFrame = useRef<HTMLDivElement | null>(null);
  const browsedId = useRef<number | null>(null);
  const placeBrowseFrame = useCallback(() => {
    const el = browseFrame.current;
    if (!el || browsedId.current === null) return;
    const face = sceneRef.current?.tileFaceRect(browsedId.current);
    el.style.display = face ? 'block' : 'none';
    if (!face) return;
    el.style.transform = `translate(${face.left.toFixed(1)}px, ${face.top.toFixed(1)}px)`;
    el.style.width = `${face.width.toFixed(1)}px`;
    el.style.height = `${face.height.toFixed(1)}px`;
  }, []);
  // Phone river zoom (tap the discards). Camera-only: the engine state
  // and the held hand are untouched, so it can flip at any time.
  const [riverZoom, setRiverZoom] = useState(false);
  const riverZoomRef = useRef(false);
  riverZoomRef.current = riverZoom && compact;
  // The portrait zoom's table runs on under the header and the tray. Their
  // ground stays after the zoom ends until the far rail is below the names.
  const [tableUnderHud, setTableUnderHud] = useState(false);
  // Portrait zoom river block: the rows present plus one, grown but never
  // shrunk while a zoom lasts (`riverZoomBlock` / `growZoomBlock` — a
  // claim takes a tile back out of a river; the frame must not zoom back
  // in). The held block clears when the zoom ends or a new hand starts,
  // so the next zoom fits the table as it stands then.
  const discards = props.state.discards;
  const ownMelds = props.state.melds[props.seat];
  const ownMeldsWidth = useMemo(() => meldsRowWidth(ownMelds, props.seat), [ownMelds, props.seat]);
  const blockNow = useMemo(
    () =>
      zoomBlockForHand(
        fitZoomBlockToShelf(
          riverZoomBlock(
            [discards[0].length, discards[1].length, discards[2].length, discards[3].length],
            props.seat,
          ),
          ownMeldsWidth,
        ),
        ownMelds.length,
      ),
    [discards, props.seat, ownMeldsWidth, ownMelds.length],
  );
  // The user's row at its widest, which the wide cameras keep on screen.
  const { left: rowLeft, right: rowRight } = matchRowFor(vpClass, ownMelds);
  const ownRow = useMemo<WideRow>(
    () => ({
      left: rowLeft,
      right: rowRight,
      insetLeft: insets.left,
      insetRight: insets.right,
    }),
    [rowLeft, rowRight, insets.left, insets.right],
  );
  const ownRowRef = useRef(ownRow);
  ownRowRef.current = ownRow;
  const heldBlock = useRef<RiverZoomBlock | null>(null);
  const zoomingPortrait = riverZoom && portrait && props.state.discardOrder.length > 0;
  heldBlock.current = zoomingPortrait ? growZoomBlock(heldBlock.current, blockNow) : null;
  const zoomBlock = heldBlock.current ?? blockNow;
  const zoomBlockRef = useRef(zoomBlock);
  zoomBlockRef.current = zoomBlock;
  // Portrait zoom meld shelf: the felt the user's melds take past the
  // block's near edge while zoomed (`zoomMeldShelf`), which the zoom
  // camera keeps above the held hand. Read live by the imperative side
  // (build / resize) through the ref; the zoom effect re-fits the camera
  // when it changes mid-zoom (a claim lands, a gang promotes).
  const shelfDepth = useMemo(
    () => zoomMeldShelf(PORTRAIT_RIVER_SCALE, ownMeldsWidth, zoomBlock).depth,
    [ownMeldsWidth, zoomBlock],
  );
  const shelfDepthRef = useRef(0);
  shelfDepthRef.current = shelfDepth;
  const zoomShelfDepth = riverZoom && portrait ? shelfDepth : 0;
  // Tutorial opening-dice step on a short portrait phone: the dense dice
  // card and the lesson card need the whole band under the seat strip,
  // so the held hand parks below the viewport (with its tray + footer)
  // until the step advances (`heldHandParkedBaseline`).
  const tutorialStep = useActiveTutorialStep();
  const inLessonRef = useRef(false);
  inLessonRef.current = tutorialStep !== null;
  const handParked =
    portrait &&
    tutorialStep?.step.targetId === 'dice-ceremony' &&
    portraitDiceBandShort(width, height, insets.top, insets.bottom);
  const handParkedRef = useRef(false);
  handParkedRef.current = handParked;
  // A lesson step about the wall (`wall-draw`, the drawn-game "watch the
  // wall run out") anchors its coach-mark ring on the next live wall tile
  // even while a bot is the one drawing: the projected rect is registered
  // under the same `wall-draw` id the user's own draw cue uses, so the
  // overlay rings the tile and docks its card beside it instead of a
  // centred card over the table. The draw *button* stays gated on
  // `needsDraw`; only the tutorial anchor is forced.
  const tutorialWallAnchor = tutorialStep?.step.targetId === 'wall-draw';
  const tutorialWallAnchorRef = useRef(false);
  tutorialWallAnchorRef.current = tutorialWallAnchor;
  // Only a claim lesson's card needs the bounds of the tile on offer.
  const tutorialClaimTile = tutorialStep?.step.targetId === 'claim-bar';
  const tutorialClaimTileRef = useRef(false);
  tutorialClaimTileRef.current = tutorialClaimTile;
  // Portrait toasts that have taken the seat strip's row (see `toastTop`).
  const [announceUp, setAnnounceUp] = useState(false);
  const [missedUp, setMissedUp] = useState(false);

  // The 3D layer animates its own draw; drop the classic overlay's
  // pending draw-animation record so a later renderer switch doesn't
  // find a stale one.
  useEffect(() => {
    if (drawAnimation) clearDrawAnimation();
  }, [drawAnimation, clearDrawAnimation]);

  // Test / debug seam: the e2e spec + the screenshot verifier read the
  // live tile poses through this (never used by the app itself).
  useEffect(() => {
    globalThis.__MAHJONG_TABLE_3D_DEBUG__ = (opts) => {
      const scene = sceneRef.current;
      if (!scene) return null;
      const snap = scene.debugSnapshot(performance.now());
      return {
        ...snap,
        tiles: snap.tiles.map((t) => ({
          ...t,
          rect: scene.tileRect(t.id),
          ...(opts?.corners ? { corners: scene.tileCorners(t.id) } : {}),
        })),
      };
    };
    return () => {
      globalThis.__MAHJONG_TABLE_3D_DEBUG__ = undefined;
    };
  }, []);

  // The tile to mark as "just drawn". A gang replacement comes out of
  // the dead wall without a `drew` event, so the store's `drawnTileId`
  // keeps pointing at the tile that has just gone *into* the meld — the
  // meld tile wore the drawn glow and the real replacement sorted into
  // the hand unmarked (round-FB1: "the wrong tile" on a promoted gang).
  // Diff the hand across a replacement to find the tile that arrived.
  const drawnTileId = useEffectiveDrawnTile(props.state, props.seat, props.drawnTileId);
  const shellProps = drawnTileId === props.drawnTileId ? props : { ...props, drawnTileId };

  // Latest inputs for the imperative side (built once, read live).
  const inputRef = useRef({
    props: shellProps,
    manualOrder,
    shuffling,
    sortMode,
    landscape,
    compact,
    deadTiles: m.deadTiles,
  });
  inputRef.current = {
    props: shellProps,
    manualOrder,
    shuffling,
    sortMode,
    landscape,
    compact,
    deadTiles: m.deadTiles,
  };

  const syncScene = useCallback(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    const {
      props: p,
      manualOrder: mo,
      shuffling: sh,
      sortMode: sm,
      landscape: ls,
      compact: cp,
      deadTiles,
    } = inputRef.current;
    // The camera the rows are sized for: the rig's goal preset (every
    // caller sets it before syncing), so the gaps follow viewport + zoom.
    const ctx = ctxRef.current;
    const goalPreset = ctx?.rig.goalPreset;
    const goal = goalPreset?.position;
    scene.sync(
      {
        state: p.state,
        me: p.seat,
        sortMode: sm,
        manualOrder: mo,
        drawnTileId: p.drawnTileId,
        latestDiscardId: p.latestDiscardId,
        hintTileId: p.hintTileId,
        needsDraw: p.needsDraw,
        canDiscard: p.myTurn && p.state.hasDrawn && p.state.phase === 'turn',
        shuffling: sh,
        deadText: deadTiles(p.state.deadWall.length),
        heldHand: heldRef.current,
        riverScale: heldRef.current ? PORTRAIT_RIVER_SCALE : 1,
        // Portrait river zoom: the plan view frames the four rivers between
        // the header and the held hand; every wall would land under HUD or
        // between the hand's rows, so none is laid out (the tray hosts the
        // draw control meanwhile — `trayDraw`).
        hideWalls: riverZoomRef.current && !ls,
        // Portrait river zoom: the user's melds move from the rack line
        // (under the held hand on screen) to the shelf past their river —
        // past the fitted block's near edge, inside its width.
        heldMeldsShelf: riverZoomRef.current && !ls,
        zoomBlock: riverZoomRef.current && !ls ? zoomBlockRef.current : undefined,
        // Landscape: the hand stands right in front of the near wall, so
        // the wall steps back a shade and the hand reads in front of it.
        nearWallDim: ls ? 0.85 : 1,
        // Landscape: side seats' racks + melds step out past the wall's
        // occlusion line (see `SIDE_SEAT_OUT_LOW`); the far seat's melds
        // stand on the far rail, clear of the far wall's silhouette.
        // Desktop: a smaller step so a side meld shows felt between
        // itself and the wall's top-face overhang (`SIDE_SEAT_OUT_DESKTOP`);
        // portrait: enough for the 1.15× melds to clear the yawed wall's
        // outermost stack (`SIDE_SEAT_OUT_PORTRAIT`).
        sideSeatOut: ls ? SIDE_SEAT_OUT_LOW : cp ? SIDE_SEAT_OUT_PORTRAIT : SIDE_SEAT_OUT_DESKTOP,
        // Every preset: the far row steps back from the far wall's
        // out-swinging (yawed) half (`FAR_SEAT_OUT`).
        farSeatOut: FAR_SEAT_OUT,
        farMeldsOnRail: ls,
        // River zoom (both phone classes): the side seats' rows would show
        // as slivers at the frame's edges — the rivers are what the zoom is for.
        hideSideSeats: riverZoomRef.current,
        // Every preset: both side seats' melds at the corners nearest the
        // camera (the largest projection on all three cameras), and 1.15×
        // on the width-bound portrait table.
        sideMeldsNear: true,
        // Rows keep camera-sized felt from the wall overhangs (the right
        // seat's near end under the near wall's tip; the 14-tile hand at
        // the left wall's tip on landscape).
        rows:
          goalPreset && ctx
            ? {
                ...rowTuningFor(
                  goalPreset.position,
                  rowOverhangFeltFor(goalPreset, ctx.size.width, ctx.size.height),
                  ls ? SIDE_WALL_IN_LOW : 0,
                ),
                ownOverhangGap: ownRowGap(ls ? 'phone-landscape' : 'desktop'),
              }
            : undefined,
        // Landscape: the side walls step toward the centre so their two-
        // high silhouettes end inside the side seats' flat melds' inner
        // edges from the low camera (`SIDE_WALL_IN_LOW`); the near and far
        // walls stay.
        sideWallIn: ls ? SIDE_WALL_IN_LOW : 0,
        // Landscape: the left seat's melds lie behind its rack from the
        // low camera; a wider gap keeps the rack's end tile off them
        // (`SIDE_MELD_GAP_BEHIND`).
        leftMeldGap: ls ? SIDE_MELD_GAP_BEHIND : undefined,
        // Portrait: a side seat's meld → rack seam is sized by projection
        // too (`sideMeldGapFor`) — the rack's standing tiles hid the
        // meld's end from the pitched cameras.
        sideSeamCamera: cp && !ls && goal ? goal : undefined,
        sideSeamFelt:
          cp && !ls && goalPreset && ctx
            ? sideSeamFeltFor(goalPreset, ctx.size.width, ctx.size.height)
            : undefined,
        sideMeldScale: heldRef.current ? SIDE_MELD_SCALE_PORTRAIT : 1,
        // Wide presets: the user's melds stand in the hand row, faces to
        // the camera (the held portrait hand keeps its flat felt melds).
        ownMeldsStanding: true,
      },
      performance.now(),
    );
  }, []);

  // Cache desktop badge dimensions asynchronously via ResizeObserver so
  // `reproject()` never forces synchronous layout reads after DOM writes.
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      let updated = false;
      for (const entry of entries) {
        const el = entry.target as HTMLElement;
        const box = entry.borderBoxSize?.[0];
        const w = box ? box.inlineSize : entry.contentRect.width;
        const h = box ? box.blockSize : entry.contentRect.height;
        if (w <= 0 && h <= 0) continue;
        const prev = badgeSizeCache.current.get(el);
        if (!prev || prev.w !== w || prev.h !== h) {
          badgeSizeCache.current.set(el, { w, h });
          updated = true;
        }
      }
      if (updated) {
        settleFrames.current = 0;
        ctxRef.current?.loop.requestRender();
      }
    });
    badgeRoRef.current = ro;
    for (const pos of POSITIONS) {
      const el = badgeEls.current[pos];
      if (el) ro.observe(el);
    }
    return () => {
      ro.disconnect();
      badgeRoRef.current = null;
    };
  }, []);

  // Project hit-targets / anchors. Runs from the loop; React state only
  // changes when the tutorial-anchor rects moved (throttled in `frame` mode).
  const reproject = useCallback(
    (mode: 'frame' | 'immediate', now: number, transformsDirty = mode === 'immediate') => {
      const scene = sceneRef.current;
      const ctx = ctxRef.current;
      if (!scene || !ctx) return;
      const cam = ctx.rig.camera;
      cam.updateMatrixWorld();
      const camMoved = !cam.matrixWorld.equals(lastCam.current);
      if (camMoved) lastCam.current.copy(cam.matrixWorld);
      const immediate = mode === 'immediate';
      if (!immediate && !transformsDirty && !camMoved && settleFrames.current > 2) return;

      // Batch-read desktop badge dimensions BEFORE any DOM style writes
      // (`setTileRect`, `setWallRect`, badge transforms) so nothing triggers
      // forced synchronous layout reflow. Prefer ResizeObserver-cached sizes.
      let badgeSizes: Partial<Record<Position, { w: number; h: number }>> | null = null;
      if (!compact) {
        badgeSizes = {};
        for (const pos of POSITIONS) {
          const el = badgeEls.current[pos];
          if (!el) continue;
          const cached = badgeSizeCache.current.get(el);
          badgeSizes[pos] = cached ?? { w: el.offsetWidth, h: el.offsetHeight };
        }
      }

      const { props: p } = inputRef.current;
      const handRects: ScreenRect[] = [];
      const hitSlots: ScreenRect[] = [];
      const goalCamera = ctx.rig.goalCamera();
      const handTargets: { id: number; rect: ScreenRect | null; settled: ScreenRect | null }[] = [];
      // Projected extents the HUD anchors to: every river, so toasts /
      // the landscape claim strip land on free felt instead of a fixed
      // offset that only held for one break position.
      // Where they come to rest, so that a discard on its way in doesn't
      // re-render the HUD, and kept while nothing changes: there are up to
      // 80 of them, and this runs on every frame of a move.
      const settled = settledDiscards.current;
      const keepDiscards = !camMoved && !immediate && settled.layout === scene.layout;
      if (!keepDiscards) {
        settled.layout = scene.layout;
        settled.rects = [];
        settled.ids = [];
      }
      const { rects: discardRects, ids: discardIds } = settled;
      if (scene.layout) {
        for (const s of scene.layout) {
          if (!s) continue;
          if (s.zone === 'hand') {
            const r = scene.tileRect(s.id);
            // The tutorial's `own-hand` rect unions the *settled* poses,
            // so it is stable from the first frame of the deal (the
            // tap targets still follow the visible tiles; the settled
            // rect is the slot drag-to-reorder resolves against).
            const slot = scene.handSlotRects(s.id, goalCamera);
            handTargets.push({ id: s.id, rect: r, settled: slot?.live ?? null });
            if (slot?.live) hitSlots.push(slot.live);
            const anchor = slot?.goal ?? r;
            if (anchor) handRects.push(anchor);
          } else if (s.zone === 'discard' && !keepDiscards) {
            const r = scene.settledRect(s.id);
            if (r) {
              discardRects.push(r);
              discardIds.push(s.id);
            }
          }
        }
      }
      discardFaces.current = null;
      placeBrowseFrame();
      // Each projected tile needs the adjacent slots to split shared edges.
      for (const target of handTargets) {
        hitRef.current?.setTileRect(target.id, target.rect, target.settled, hitSlots);
      }
      const nextId = scene.nextDrawTileId;
      const wallRect =
        (p.needsDraw || tutorialWallAnchorRef.current) && nextId !== null
          ? scene.tileRect(nextId)
          : null;
      // Keep a full touch target on the wall tile even on short phones. In the
      // resting portrait view it makes way for the discards next to the tile.
      let wallTarget = wallRect ? padRect(wallRect, 6, 44, 44) : null;
      if (wallRect && heldRef.current && !riverZoomRef.current && !inLessonRef.current) {
        const near = padRect(wallRect, 44);
        const faces: ScreenRect[] = [];
        discardRects.forEach((r, i) => {
          if (
            r.left < near.left + near.width &&
            r.left + r.width > near.left &&
            r.top < near.top + near.height &&
            r.top + r.height > near.top
          ) {
            const face = scene.tileFaceRect(discardIds[i]!);
            if (face) faces.push(face);
          }
        });
        if (faces.length > 0) {
          const corners = scene.tileCorners(nextId!);
          wallTarget = wallTargetRect(
            wallRect,
            faces,
            {
              left: 0,
              top: PORTRAIT_STRIP_TOP + topInsetRef.current,
              right: ctx.size.width,
              bottom: unionRects(handRects)?.top ?? ctx.size.height,
            },
            (corners && topFaceRect(corners)) ?? wallRect,
          );
        }
      }
      hitRef.current?.setWallRect(wallTarget);

      // The tile a claim window is open on, where it comes to rest: a claim
      // lesson keeps its card off it. In page px, like the other scene bounds.
      // Never outside such a step: reading the canvas position here, after the
      // style writes above, can force a layout.
      const offered =
        tutorialClaimTileRef.current && p.state.phase === 'awaitingClaims'
          ? p.state.lastDiscard
          : undefined;
      const offeredRect = offered
        ? (scene.handSlotRects(tileId(offered.tile), goalCamera)?.goal ?? null)
        : null;
      if (offeredRect) {
        const canvas = ctx.renderer.domElement.getBoundingClientRect();
        const left = canvas.left + offeredRect.left;
        const top = canvas.top + offeredRect.top;
        publishClaimTile({
          left,
          top,
          right: left + offeredRect.width,
          bottom: top + offeredRect.height,
        });
      } else publishClaimTile(null);

      // River region: the square inside the walls.
      const w = ctx.size.width;
      const h = ctx.size.height;
      const pts = [
        scene.projectPoint(-7.6, 0.3, -7.6),
        scene.projectPoint(7.6, 0.3, -7.6),
        scene.projectPoint(7.6, 0.3, 7.6),
        scene.projectPoint(-7.6, 0.3, 7.6),
      ];
      const river = unionRects(pts.map((q) => ({ left: q.x, top: q.y, width: 0, height: 0 })));
      const clampRect = (r: ScreenRect | null): ScreenRect | null => {
        if (!r) return null;
        const l = Math.max(0, r.left);
        const t = Math.max(0, r.top);
        const rgt = Math.min(w, r.left + r.width);
        const b = Math.min(h, r.top + r.height);
        return { left: l, top: t, width: Math.max(0, rgt - l), height: Math.max(0, b - t) };
      };
      // A long river runs on past that square. Upright, a press reads those
      // discards too: the area grows to where they come to rest, between the
      // header and the hand.
      const riverRect = clampRect(river);
      let riverTap: ScreenRect | null = null;
      if (heldRef.current && riverRect && scene.layout) {
        if (discardBox.current?.layout !== scene.layout)
          discardBox.current = { layout: scene.layout, corners: discardBoxCorners(scene.layout) };
        const box = unionRects(
          discardBox.current.corners.map((c) => {
            const q = scene.projectPoint(...c);
            return { left: q.x, top: q.y, width: 0, height: 0 };
          }),
        );
        if (box)
          riverTap = growRect(riverRect, box, {
            left: 0,
            top: PORTRAIT_STRIP_TOP + PORTRAIT_STRIP_H + topInsetRef.current,
            right: w,
            bottom: unionRects(handRects)?.top ?? h,
          });
      }
      const next: HudRects = {
        ownHand: clampRect(unionRects(handRects) ? padRect(unionRects(handRects)!, 6) : null),
        wallDraw: clampRect(wallRect ? padRect(wallRect, 8) : null),
        river: riverRect,
        riverTap,
        discards: unionRects(discardRects),
        plateBottom: scene.projectPoint(0, 0.3, CENTRE_PLATE_RADIUS + 0.4).y,
        farRailTop: scene.projectPoint(...PORTRAIT_FAR_RAIL_POINT).y,
        farRowTop: scene.projectPoint(0, TILE_H, -HAND_Z).y,
        nearRailBottom: scene.projectPoint(0, 0, FELT_HALF + RAIL_WIDTH).y,
        // Portrait river scale: the point the zoom keeps above the hand —
        // the meld shelf's near edge when the user has melds out.
        riverBlockBottom: scene.projectPoint(
          ...zoomNearPoint(shelfDepthRef.current, zoomBlockRef.current.near),
        ).y,
        feltNearRight: scene.projectPoint(FELT_HALF, 0, FELT_HALF).x,
        ownBadgeRight: null,
      };
      // Only the zoom sets this: at rest a short phone's far rail lies right at
      // the header's edge, where the least camera drift would make it blink.
      if (riverZoomRef.current) setTableUnderHud(true);
      else if (
        next.farRailTop !== null &&
        next.farRailTop >= PORTRAIT_STRIP_TOP + PORTRAIT_STRIP_H + topInsetRef.current
      )
        setTableUnderHud(false);

      // Desktop: seat badges follow their seat's hand row. Phones pin
      // them to the chrome instead (see `badgeFixedStyle`).
      if (!compact && badgeSizes) {
        for (const pos of POSITIONS) {
          const el = badgeEls.current[pos];
          const size = badgeSizes[pos];
          if (!el || !size) continue;
          const rel = REL_OF_POSITION[pos];
          const [ax, az] = toWorld(
            rel,
            pos === 'bottom' ? BOTTOM_BADGE_X : 0,
            pos === 'bottom' ? BOTTOM_BADGE_Z : HAND_Z + 1.1,
          );
          const q = scene.projectPoint(ax, pos === 'bottom' ? RAIL_TOP : 0.9, az);
          const bw = size.w;
          const bh = size.h;
          let left: number;
          let top: number;
          if (pos === 'top') {
            left = q.x - bw / 2;
            top = q.y - bh - 10;
          } else if (pos === 'left') {
            left = q.x - bw - 12;
            top = q.y - bh / 2;
          } else if (pos === 'right') {
            left = q.x + 12;
            top = q.y - bh / 2;
          } else {
            left = q.x - bw - 14;
            top = q.y - bh / 2;
          }
          left = Math.min(Math.max(pad, left), w - bw - pad);
          // An upright tablet has no room beside the hand: the badge goes under it.
          const hand = next.ownHand;
          if (pos === 'bottom' && hand && left + bw > hand.left) {
            top = Math.max(top, hand.top + hand.height);
          }
          top = Math.min(Math.max(pad + 52, top), h - bh - pad);
          if (pos === 'bottom') {
            const footerTop = h - DESKTOP_FOOTER_PAD - CLAIM_STRIP_LARGE_H;
            next.ownBadgeRight = top + bh > footerTop ? left + bw : 0;
          }
          const nextTransform = `translate(${left.toFixed(1)}px, ${top.toFixed(1)}px)`;
          if (badgeTransformCache.current.get(el) !== nextTransform) {
            badgeTransformCache.current.set(el, nextTransform);
            el.style.transform = nextTransform;
          }
        }
      }

      const changed =
        !rectsClose(next.ownHand, lastRects.current.ownHand) ||
        !rectsClose(next.wallDraw, lastRects.current.wallDraw) ||
        !rectsClose(next.river, lastRects.current.river) ||
        !rectsClose(next.riverTap ?? null, lastRects.current.riverTap ?? null) ||
        !rectsClose(next.discards, lastRects.current.discards) ||
        Math.abs((next.plateBottom ?? 0) - (lastRects.current.plateBottom ?? 0)) > 0.75 ||
        Math.abs((next.farRailTop ?? 0) - (lastRects.current.farRailTop ?? 0)) > 0.75 ||
        Math.abs((next.farRowTop ?? 0) - (lastRects.current.farRowTop ?? 0)) > 0.75 ||
        Math.abs((next.nearRailBottom ?? 0) - (lastRects.current.nearRailBottom ?? 0)) > 0.75 ||
        Math.abs((next.riverBlockBottom ?? 0) - (lastRects.current.riverBlockBottom ?? 0)) > 0.75 ||
        Math.abs((next.feltNearRight ?? 0) - (lastRects.current.feltNearRight ?? 0)) > 0.75 ||
        (next.ownBadgeRight === null) !== (lastRects.current.ownBadgeRight === null) ||
        Math.abs((next.ownBadgeRight ?? 0) - (lastRects.current.ownBadgeRight ?? 0)) > 0.75;
      if (changed) {
        settleFrames.current = 0;
        const moving = transformsDirty || camMoved;
        if (immediate || !moving || now - lastRectPush.current > 140) {
          lastRectPush.current = now;
          lastRects.current = next;
          setHudRects(next);
        }
      } else {
        settleFrames.current++;
      }
    },
    [compact, pad, placeBrowseFrame],
  );
  const reprojectRef = useRef(reproject);
  reprojectRef.current = reproject;
  // Clear imperative desktop badge transforms when transitioning into compact
  // (desktop -> phone-landscape reuses the same DOM nodes for top/left/right
  // without setting `transform` on left/right) and flush the transform cache
  // when switching back to desktop so reproject writes fresh transforms.
  useLayoutEffect(() => {
    for (const pos of POSITIONS) {
      const el = badgeEls.current[pos];
      if (!el) continue;
      badgeTransformCache.current.delete(el);
      if (compact && pos !== 'top') {
        el.style.transform = '';
      }
    }
    if (!compact) {
      settleFrames.current = 0;
      reprojectRef.current('immediate', performance.now());
    }
  }, [compact]);
  // The forced wall anchor and the claim step are not scene inputs: re-project
  // when either flips so the `wall-draw` rect and the tile on offer appear /
  // clear with the lesson step, also on a table that has come to rest.
  // biome-ignore lint/correctness/useExhaustiveDependencies: both flags are read via their refs
  useEffect(() => {
    settleFrames.current = 0;
    reprojectRef.current('immediate', performance.now());
  }, [tutorialWallAnchor, tutorialClaimTile]);

  const build = useCallback(
    (ctx: SceneContext): SceneHandle => {
      ctxRef.current = ctx;
      const scene = acquireTableScene(ctx, {
        felt: useGame.getState().settings.felt,
        tileBack: useGame.getState().settings.tileBack,
        tileAssist: useGame.getState().settings.tileAssist,
        reducedMotion: ctx.reducedMotion,
        tileSheet,
      });
      sceneRef.current = scene;
      const inset = topInsetRef.current;
      const bottomInset = bottomInsetRef.current;
      const zoom = riverZoomRef.current;
      const shelf = shelfDepthRef.current;
      const block = zoomBlockRef.current;
      ctx.rig.snap(
        tileSheet
          ? sheetCameraFor(ctx.size.width, ctx.size.height)
          : presetFor(
              ctx.size.width,
              ctx.size.height,
              inset,
              zoom,
              shelf,
              block,
              ownRowRef.current,
              bottomInset,
            ),
      );
      ctx.rig.halfLife = ctx.reducedMotion ? 0.04 : 0.24;
      ctx.rig.parallaxStrength = TABLE_PARALLAX.strength;
      ctx.rig.parallaxHalfLife = TABLE_PARALLAX.halfLife;
      heldRef.current = tileSheet
        ? null
        : heldFrameFor(
            ctx.size.width,
            ctx.size.height,
            inset,
            zoom,
            handParkedRef.current,
            shelf,
            block,
            bottomInset,
          );
      if (!tileSheet) syncScene();
      settleFrames.current = 0;
      return {
        update: (dt, now) => {
          const live = scene.update(dt, now);
          reprojectRef.current('frame', now, scene.transformsDirty);
          return live;
        },
        resize: (w, h) => {
          const ti = topInsetRef.current;
          const bi = bottomInsetRef.current;
          const zoom = riverZoomRef.current;
          const shelf = shelfDepthRef.current;
          const block = zoomBlockRef.current;
          ctx.rig.setPreset(
            tileSheet
              ? sheetCameraFor(w, h)
              : presetFor(w, h, ti, zoom, shelf, block, ownRowRef.current, bi),
          );
          if (!tileSheet) {
            // The held-hand frame is viewport-derived; re-lay the hand
            // out so it slides between the table edge and the held
            // position on rotation.
            heldRef.current = heldFrameFor(w, h, ti, zoom, handParkedRef.current, shelf, block, bi);
            syncScene();
          }
          settleFrames.current = 0;
          reprojectRef.current('immediate', performance.now());
        },
        covered: () => {
          // Coming back to a result must not show its reveal part-way.
          if (inputRef.current.props.state.phase !== 'resolved') return;
          const now = performance.now();
          scene.settle(now);
          settleFrames.current = 0;
          reprojectRef.current('immediate', now);
        },
        setQuality: (q) => scene.setQuality(q),
        dispose: () => {
          releaseTableScene(ctx, scene);
          publishClaimTile(null);
          sceneRef.current = null;
          ctxRef.current = null;
        },
      };
    },
    [tileSheet, syncScene],
  );

  // Project state changes into the scene. The deps are the inputs
  // `syncScene` reads through `inputRef` — listed explicitly so the
  // effect fires on exactly those changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: inputs are read via inputRef
  useEffect(() => {
    syncScene();
    settleFrames.current = 0;
    reprojectRef.current('immediate', performance.now());
  }, [
    syncScene,
    props.state,
    props.seat,
    props.drawnTileId,
    props.latestDiscardId,
    props.hintTileId,
    props.needsDraw,
    props.myTurn,
    drawnTileId,
    sortMode,
    manualOrder,
    shuffling,
    m.deadTiles,
  ]);

  // Live skin re-tint.
  useEffect(() => {
    sceneRef.current?.setSkins(felt, tileBack);
  }, [felt, tileBack]);

  // Live tile-assist atlas swap.
  useEffect(() => {
    sceneRef.current?.setFaceAssist(tileAssist);
  }, [tileAssist]);

  // River zoom: ease the camera and re-derive the held-hand frame from
  // the new preset (the scene holds the hand still before the moving
  // camera, `TableScene.followCamera`; the table eases in underneath it). The parked hand re-derives the same way
  // (camera unchanged, the hand springs between the two baselines), and
  // so does a meld landing on the zoom shelf mid-zoom (`zoomShelfDepth`
  // — the frame backs off to keep the shelf above the hand) and a river
  // growing a row or a column while zoomed (`zoomBlock` — the frame
  // grows, eased by the rig, and never shrinks until the zoom ends).
  // A meld widens the user's row (`ownRow`), and the camera makes room.
  useEffect(() => {
    const ctx = ctxRef.current;
    if (!ctx || tileSheet) return;
    const zoom = riverZoom && compact;
    const { width: w, height: h } = ctx.size;
    ctx.rig.setPreset(
      presetFor(w, h, insets.top, zoom, zoomShelfDepth, zoomBlock, ownRow, insets.bottom),
    );
    heldRef.current = heldFrameFor(
      w,
      h,
      insets.top,
      zoom,
      handParked,
      zoomShelfDepth,
      zoomBlock,
      insets.bottom,
    );
    syncScene();
    settleFrames.current = 0;
    ctx.loop.requestRender();
  }, [
    riverZoom,
    compact,
    tileSheet,
    syncScene,
    handParked,
    zoomShelfDepth,
    zoomBlock,
    ownRow,
    insets.top,
    insets.bottom,
  ]);
  const toggleRiverZoom = useCallback(() => setRiverZoom((v) => !v), []);
  const exitRiverZoom = useCallback(() => setRiverZoom(false), []);
  const ctaProps = {
    seat: props.seat,
    canTsumo: props.canTsumo,
    tsumoFaan: props.tsumoFaan,
    concealedGangTiles: props.concealedGangTiles,
    promotedGangTiles: props.promotedGangTiles,
    readyWaits: props.readyWaits,
    onAction: props.onAction,
    compact,
  };
  const showCtas = hasActionCtas(ctaProps);
  // A win or a kong to declare. A ready hand alone asks for nothing.
  const canDeclare = hasActionCtas({ ...ctaProps, readyWaits: [] });
  // Landscape zoom frames the river block and leaves the hand below the
  // footer; the footer's hand rail keeps it legible through the player's
  // own turn (that is when the rivers matter most — round-4 #1), so the
  // zoom ends by itself only when a decision wants the real hand and the
  // claim strip: a claim window or a declare CTA. Portrait keeps the
  // zoom throughout — the held hand is always in frame there. The user
  // can re-enter at any time.
  const landscapeDecides = landscape && (props.hasClaimOption || showCtas);
  useEffect(() => {
    if (landscapeDecides) setRiverZoom(false);
  }, [landscapeDecides]);

  // Pointer parallax.
  const onPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const ctx = ctxRef.current;
    if (!ctx || e.pointerType === 'touch') return;
    const nx = (e.clientX / Math.max(1, ctx.size.width)) * 2 - 1;
    const ny = (e.clientY / Math.max(1, ctx.size.height)) * 2 - 1;
    ctx.rig.setPointer(nx, -ny);
  }, []);
  const onPointerLeave = useCallback(() => ctxRef.current?.rig.setPointer(0, 0), []);

  // Derived HUD models.
  const { state, seat, lobby } = props;
  const placements = useMemo(() => layoutFor(seat, state.dealer), [seat, state.dealer]);
  const seatToPosition = useMemo(() => {
    if (props.seatToPosition) return props.seatToPosition;
    const m: Record<Seat, Position> = { 0: 'bottom', 1: 'bottom', 2: 'bottom', 3: 'bottom' };
    for (const p of placements) m[p.seat] = p.position;
    return m;
  }, [placements, props.seatToPosition]);
  const badges: SeatBadgeModel[] = placements.map((pl) => ({
    seat: pl.seat,
    position: pl.position,
    seatWind: seatWindFor(state.dealer, pl.seat),
    score: state.scoreboard[pl.seat],
    isDealer: state.dealer === pl.seat,
    isActive: state.phase === 'turn' && state.turn === pl.seat,
    aboutToDraw: props.aboutToDraw && props.nextDrawerSeat === pl.seat,
    drawCountdown: props.drawCountdown,
    turnCountdown: state.turn === pl.seat ? props.turnCountdown : null,
    isYou: pl.seat === seat,
  }));
  const badgeAt = (pos: Position) => badges.find((b) => b.position === pos);
  const activeSeat: Seat | null =
    state.phase === 'turn' && state.turn !== seat ? (state.turn as Seat) : null;
  // Display order of the user's hand — the same rule `computeLayout`
  // applies, evaluated at render time so the hit-target buttons' DOM
  // order (tab order, screen readers, the e2e order assertions) matches
  // the row in the same commit instead of trailing the scene's last sync.
  const ownHand = useMemo(
    () => orderOwnHand(state.hands[seat], { sortMode, manualOrder, drawnTileId }),
    [state, seat, sortMode, manualOrder, drawnTileId],
  );
  const drawTile = (event: React.MouseEvent<HTMLElement>) => {
    if (event.detail === 0) {
      if (landscape && riverZoom) exitRiverZoom();
      hitRef.current?.focusNextDraw();
    }
    props.onAction({ t: 'draw', seat });
  };
  const nextDrawTile = state.wall.length > 0 ? state.wall[state.wall.length - 1]! : null;
  // Newest discard of the hand (the engine's `lastDiscard` only lives
  // through the claim window; `discardOrder` is the hand's full log).
  const lastDiscard =
    state.discardOrder.length > 0 ? state.discardOrder[state.discardOrder.length - 1]! : null;
  const canDiscard = props.myTurn && state.hasDrawn;
  const resolved = state.lastResult !== null && state.lastResult !== undefined;

  // Landscape lifts the chrome row to an 8 px pad so its bottom edge
  // clears the far wall's projected top by ≥ 8 px.
  const chromeTop = (landscape ? 8 : portrait ? PORTRAIT_CHROME_TOP : pad) + insets.top;
  const stripTop = PORTRAIT_STRIP_TOP + insets.top;
  const zoomed = compact && riverZoom && !resolved;
  const hudGround = portrait && (zoomed || tableUnderHud);
  // Both phone classes offer the zoom whenever the hand is not resolved,
  // except a landscape claim window / declare moment (see
  // `landscapeDecides`).
  const zoomAvailable = compact && !resolved && !landscapeDecides;
  // Zoomed portrait: the felt under the river block (under the meld shelf
  // when the user has melds out), where the toast goes when it fits above
  // the held hand. With melds on the tall phone it does not: the shelf
  // lies `SHELF_GAP` under the block and takes ~66 px of the ~105 px of
  // felt there (39 px left, a 50 px toast needs 64 with its gaps), the
  // shelf row's free run left of two melds is ~120 px — narrower than a
  // toast — and buying the room would zoom every melds-out zoom ~7 % out
  // for a transient toast; so the header strip is the right slot there
  // (round-5 critic), as it is on every short phone.
  const zoomSlotTop = hudRects.riverBlockBottom !== null ? hudRects.riverBlockBottom + 8 : null;
  const zoomSlotFits =
    zoomSlotTop !== null &&
    zoomSlotTop + TOAST_H <= heldHandTopPx(width, height, insets.bottom) - 6;
  // Toasts. Portrait (full table): over the far rail (glass on wood —
  // the rail is the one table surface that never holds a tile), sitting
  // as low as the far rack's tops allow (6 px clear) and never closer
  // than 6 px to the seat strip, which lets the table sit close under
  // the strip.
  // Portrait (river zoom): the far wall hides behind the zoom header,
  // so the toast drops to the felt between the near wall and the held
  // hand. Landscape: the chrome row beside the far seat's
  // badge. Desktop: the chrome row between the status pill and the
  // menu cluster — off the felt entirely, so a toast never lands on
  // the own-river growth zone or stacks with the footer claim strip.
  // Portrait hosts claims + CTAs in the action tray under the hand;
  // landscape and desktop host them in the footer row (landscape
  // replaces the sort control for the claim window — see `ActionRow`
  // `sortAlign="replace"`).
  const trayActions = portrait && (props.hasClaimOption || canDeclare);
  const landscapeFooterClaim = landscape && (props.hasClaimOption || showCtas);
  // On a narrow phone the claim strip needs the badge's room too.
  const waits = props.readyWaits.length;
  const claimRowW = width - insets.left - insets.right - 2 * pad;
  const tightClaim =
    landscape &&
    props.hasClaimOption &&
    claimRowW < (waits > 0 ? CLAIM_READY_MIN_W : CLAIM_BADGE_MIN_W);
  const readyLeads = tightClaim && waits > 0;
  // Beside the claim strip and, unless it leads the row, the player's own badge.
  const readyCountOnly = !readyTilesFit(
    waits,
    claimRowW - 8 - CLAIM_STRIP_FULL_W - (readyLeads ? 0 : FOOTER_LEADING_MAX + 8),
    denseReady,
  );
  // Landscape zoom: the hand rail takes the footer's centre slot (the
  // sort control is moot while the hand is out of frame).
  const landscapeRail = landscape && zoomed && !landscapeFooterClaim;
  // Portrait zoom: no wall is laid out, so the tray's turn row carries
  // the draw pill under the `wall-draw-next` id.
  const trayDraw = portrait && zoomed && !thumbSide && props.needsDraw && nextDrawTile !== null;
  const desktopStrip = !compact && props.hasClaimOption;
  // Wide presets: the footer's centre slot — directly under the hand —
  // carries the turn chip while it is the user's move (draw → discard),
  // so the cue sits where the eye already is instead of only in the
  // chrome pill. The claim strip / hand rail take the slot when they
  // need it.
  // Not during the between-hand ceremony: the dispense + 洗牌 pill own
  // that beat, and the new hand's "your turn" would read as stale chrome
  // under the veil (round-FB1 critic #6).
  const footerTurnChip = !portrait && props.myTurn && !resolved && !shuffling;
  // Desktop: the void band between the hand row's projected bottom and
  // the footer's bottom edge. Everything the footer hosts must fit in
  // it — a control that grows past it lands on the tiles.
  const footerPad = landscapeFooterClaim
    ? claimFooterPad(height)
    : landscape
      ? LANDSCAPE_FOOTER_PAD
      : portrait
        ? pad
        : DESKTOP_FOOTER_PAD;
  const handBottom = hudRects.ownHand ? hudRects.ownHand.top + hudRects.ownHand.height : null;
  const desktopBand =
    !compact && handBottom !== null
      ? height - insets.bottom - footerPad - (handBottom + DESKTOP_HAND_CLEAR)
      : null;
  // Desktop: the sort control stops at the felt's near-right corner
  // (the rail's inner mitre) instead of running to the footer's edge,
  // where it sat over the rail's bottom-right mitre (round-5 critic).
  const desktopSortInset =
    !compact && hudRects.feltNearRight !== null
      ? Math.max(0, Math.round(width - pad - insets.right - hudRects.feltNearRight))
      : 0;
  // Px of the desktop footer that the user's own badge stands over.
  const ownBadgeRoom = compact
    ? 0
    : Math.max(0, Math.ceil((hudRects.ownBadgeRight ?? pad + OWN_BADGE_W) - pad - insets.left));
  // The coach stands where the turn chip stands, and the chip steps aside. The
  // gold "Declare win" is advice enough by itself, and the bar stays away when
  // the other controls leave it no room.
  const gangButtons = props.concealedGangTiles.length + props.promotedGangTiles.length;
  const besideCoach = landscapeFooterClaim
    ? 2 * (FOOTER_LEADING_MAX + 12) // the row is centred: a badge's width on either side
    : landscape
      ? COACH_BESIDE.landscape
      : COACH_BESIDE.desktop + desktopSortInset;
  const coachRoom =
    width -
    insets.left -
    insets.right -
    2 * pad -
    (portrait ? 0 : besideCoach + gangButtons * COACH_GANG_W);
  const coachSize =
    !props.dismissCoach ||
    shuffling ||
    landscapeRail ||
    props.canTsumo ||
    (portrait ? gangButtons > 2 : coachRoom < COACH_MIN_W)
      ? null
      : landscape ||
          showCtas ||
          (desktopBand !== null && (desktopBand < COACH_BRIEF_H || coachRoom < COACH_BRIEF_W))
        ? 'line'
        : 'brief';
  const coach =
    coachSize && props.dismissCoach ? (
      <CoachingHintBar
        state={state}
        seat={seat}
        size={coachSize}
        turnCountdown={portrait ? props.turnCountdown : null}
        maxWidth={Math.min(coachRoom, compact ? 480 : 600)}
        onDismiss={props.dismissCoach}
      />
    ) : null;
  // Landscape: a ready hand takes the sort control's place, but the turn stays beside it.
  const turnBesideReady =
    landscapeFooterClaim && footerTurnChip && !coach && !props.hasClaimOption && !canDeclare;
  const footerTurnChipRendered =
    turnBesideReady ||
    (footerTurnChip && !coach && !landscapeRail && !desktopStrip && !landscapeFooterClaim);
  const landscapeCountOnly = props.hasClaimOption
    ? readyCountOnly
    : turnBesideReady &&
      !readyTilesFit(
        waits,
        claimRowW - (FOOTER_LEADING_MAX + 8) - (LANDSCAPE_TURN_W + 8),
        denseReady,
      );
  // Desktop: the CTAs (declare win / gang, promote) ride in the centre
  // slot beside the turn chip, and the tenpai badge heads that same row
  // — under the hand, where the eye is — rather than the footer's far
  // left corner beside the seat badge (round-FB2 critic #9).
  const desktopCtas = !compact && showCtas && !resolved;
  const desktopReadyBadge = !compact && props.readyWaits.length > 0 && !resolved;
  const desktopFit =
    desktopReadyBadge || desktopStrip
      ? desktopFooterFit({
          room: claimRowW - ownBadgeRoom - FOOTER_GAP,
          sortInset: desktopSortInset,
          waits: desktopReadyBadge ? waits : 0,
          offer: desktopStrip ? claimOffer(state, seat) : null,
          tall: desktopBand === null || desktopBand >= CLAIM_STRIP_LARGE_H,
          turn: footerTurnChip ? (props.turnCountdown === null ? 'plain' : 'timed') : null,
        })
      : null;
  const desktopReady =
    desktopReadyBadge && desktopFit ? (
      <div className="mj-hud-fade" style={{ display: 'flex', flex: 'none', alignItems: 'center' }}>
        <ReadyBadgeCta
          waits={props.readyWaits}
          compact={false}
          dense={desktopFit.countOnly}
          countOnly={desktopFit.countOnly}
        />
      </div>
    ) : null;
  // Portrait: the compact tenpai badge stands in for the sort control in the
  // footer row, so the tray keeps the turn and its Draw button. One-thumb
  // controls have their own Draw there, just where a tap on the badge would
  // land, so it waits in the tray and only makes way for a claim.
  const portraitReady = portrait && waits > 0 && !resolved;
  const footerReadyBadge = portraitReady && (props.hasClaimOption || !thumbSide);
  const trayReadyBadge = portraitReady && !footerReadyBadge;
  // Landscape zoom header: a full-bleed glass band the far wall's row
  // (and the far seat's rack) park behind, so the chrome pills, the far
  // badge and the toast slot never sit on tile tops (round-4 #5).
  const landscapeHeaderH = chromeTop + chromeH + 6;
  // Portrait-only offset; landscape and desktop park toasts in the
  // chrome row (see `toastSlot`), the one void that never holds a tile
  // or a discard-to-be.
  const farRowTop = hudRects.farRowTop;
  // Zoomed: the toast drops to the felt between the river block and the
  // held hand (the tall phone leaves ~80 px there). A phone in a browser
  // has no such felt — the block is height-bound to the hand's band — so
  // the toast takes the zoom header's badge row instead.
  // Short phones (full table): the pitched camera parks the far rail
  // ~10 px under the strip, so the rail slot cannot hold a toast — it
  // would land on the far rack + wall (round-6). The toast takes the
  // seat strip's row instead and the three badges shrink to their wind
  // discs at the row's ends (the far seat's beside the left seat's, out
  // from under the centred toast) while it shows — they stay legible
  // through the hold instead of fading out (round-6): HUD replacing
  // HUD, never HUD over tiles.
  // The rail slot holds a toast when one parked at `stripBottom + 6`
  // still clears the far rack's tops by ≥ 4 px (`PORTRAIT_FAR_RAIL_GAP`
  // was derived for a 6 px clearance that rounds to a 2 px tie).
  const stripBottom = stripTop + PORTRAIT_STRIP_H;
  const railSlotFits = farRowTop !== null && stripBottom + 6 + TOAST_H <= farRowTop - 4;
  const toastInStrip = portrait && (zoomed ? !zoomSlotFits : !railSlotFits);
  // A toast is taller than the strip. In that slot it is the compact one and
  // rises a few px into the lower edge of the chrome row, under its buttons'
  // marks, rather than onto the far river (`ZOOM_FAR_RIVER_GAP` under the
  // band's top).
  const toastTop = portrait
    ? toastInStrip
      ? PORTRAIT_BAND_TOP + insets.top + 3 - STRIP_TOAST_H
      : zoomed && zoomSlotTop !== null
        ? zoomSlotTop
        : farRowTop !== null
          ? Math.max(stripBottom + 6, farRowTop - 6 - TOAST_H)
          : stripTop + 40
    : 0;
  const stripCleared = toastInStrip && (announceUp || missedUp);
  const stripToastLayout = computeStripToastLayout(width, toastInStrip);
  const tutorialBottomStrip = useTutorial((s) => s.bottomStripActive);
  // Portrait: where the table centre lands in the viewport (0–100 %),
  // for the void's lamp glow — from the projected river square once the
  // scene has one, else the band maths.
  const tableCentrePct = portrait
    ? (() => {
        if (hudRects.river && hudRects.river.height > 0)
          return ((hudRects.river.top + hudRects.river.height / 2) / height) * 100;
        const bandTop = PORTRAIT_BAND_TOP + insets.top;
        const bandBottom = heldHandTopPx(width, height, insets.bottom) - PORTRAIT_BAND_GAP;
        return ((bandTop + PORTRAIT_BAND_BIAS * Math.max(0, bandBottom - bandTop)) / height) * 100;
      })()
    : 50;
  const toastSlot = (
    <>
      <ClaimMissedToast top={0} />
      <ClaimAnnouncementToast top={0} />
    </>
  );
  // Portrait footer on a phone: the three-segment sort control leaves the
  // fluid badge ~130–180 px, where a two-word name ellipsised to a few
  // letters (round-6: "Sil…" at 360, "Sharp Pho…" at 412), so the badge
  // goes dense and shows the first name only.
  const narrowFooter = portrait && width < 430;

  const badgeFixedStyle = (pos: Position): React.CSSProperties => {
    if (!compact) return { position: 'absolute', left: 0, top: 0, willChange: 'transform' };
    // Landscape: the far row hugs the top edge, so its badge pins to
    // the top centre; the side hands sit off-screen and their badges
    // tuck into the top corners under the chrome (the right one clears
    // the root fullscreen prompt).
    if (pos === 'top') {
      return { position: 'absolute', left: '50%', top: chromeTop, transform: 'translateX(-50%)' };
    }
    if (pos === 'left')
      return { position: 'absolute', left: pad + insets.left, top: chromeTop + chromeH + 14 };
    return { position: 'absolute', right: pad + insets.right, top: chromeTop + 76 };
  };
  // The player's time is in one place. Where portrait's tray shows it, the badge
  // keeps the score. The coach has room for it only in its larger size.
  const trayTime =
    portrait &&
    props.myTurn &&
    !resolved &&
    !shuffling &&
    !handParked &&
    !tutorialBottomStrip &&
    (coach ? coachSize === 'brief' : !trayActions);
  const ownBadge = badgeAt('bottom');
  const youBadge = ownBadge && trayTime ? { ...ownBadge, turnCountdown: null } : ownBadge;

  const zoomExit = !zoomed ? null : portrait ? (
    <button
      type="button"
      aria-label={m.showFullTable}
      data-testid="river-zoom-exit"
      onClick={toggleRiverZoom}
      className="mj-quiet-btn"
      style={quietButtonStyle({
        width: chromeH,
        height: chromeH,
        padding: 0,
        fontSize: 18,
        cursor: 'pointer',
        pointerEvents: 'auto',
      })}
    >
      ✕
    </button>
  ) : (
    <GlassButton
      kind="secondary"
      ariaLabel={m.showFullTable}
      testID="river-zoom-exit"
      onClick={toggleRiverZoom}
      style={{
        width: chromeH,
        height: chromeH,
        borderRadius: 999,
        padding: 0,
        fontSize: 18,
      }}
      minHeight={chromeH}
    >
      ✕
    </GlassButton>
  );
  const menuButtons = thumbSide ? (
    // The menu is with the one-thumb controls. The badge they replace is here.
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, minHeight: chromeH }}>
      {zoomExit}
      {youBadge ? (
        <PortraitSeatBadge
          model={youBadge}
          lobby={lobby}
          shortName
          style={{ maxWidth: width < 360 ? 96 : 132 }}
        />
      ) : null}
    </div>
  ) : (
    <MenuButtons
      onOpenSettings={() => props.setSettingsOpen(true)}
      onOpenMenu={() => props.setMenuOpen(true)}
      menuOpen={props.menuOpen}
      matchCode={props.matchCode}
      viewers={lobby?.viewers ?? null}
      compact={compact}
      size={chromeH}
      quiet={portrait}
      leading={zoomExit}
    />
  );

  const walnutRack = (() => {
    if (!portrait || tileSheet) return null;
    const rows = heldRowSplit(ownHand.length, drawnTileId !== null);
    if (rows.length === 0) return null;
    const m = portraitMetrics(height, insets.bottom);
    const tilePx = heldHandTilePx(width, height);
    const unparkedBottom = height - m.heldBottom;
    const handBottom = handParked ? heldHandParkedBaseline(width, height) : unparkedBottom;
    const blockH =
      rows.length === 1
        ? TILE_H * tilePx
        : unparkedBottom - heldHandTopPx(width, height, insets.bottom);
    const handTop = handBottom - blockH;
    const top = Math.round(handTop - 7);
    // The tray starts `trayGap` (8 px) under the hand.
    const bottom = Math.round(handBottom + 6);
    return {
      top,
      height: bottom - top,
      twoRows: rows.length > 1,
      backRowShadowTop: Math.round(7 + TILE_H * tilePx - 2),
    };
  })();

  // Any other discard can be read there too, while the tray shows one at all:
  // not under a call, the coach, a lesson, a result or the deal.
  const browsable =
    zoomAvailable &&
    portrait &&
    !trayActions &&
    !coach &&
    !tutorialStep &&
    !tutorialBottomStrip &&
    !handParked &&
    !shuffling &&
    lastDiscard !== null;
  // By content: a bot's draw makes a new state, and a server a new array, with
  // the same discards.
  const discardsKey = useMemo(
    () => `${state.seed}:${state.discardOrder.map((d) => tileId(d.tile)).join()}`,
    [state.seed, state.discardOrder],
  );
  const browser = useDiscardBrowser({
    enabled: browsable,
    order: state.discardOrder,
    discardsKey,
    surface: rootRef,
    boxes: readDiscardFaces,
  });
  const browsed = browser.discard;
  const browsedTileId = browsed ? tileId(browsed.tile) : null;
  // The render loop sleeps when nothing moves, so the frame is placed here, and
  // by `reproject` while the camera moves.
  useLayoutEffect(() => {
    browsedId.current = browsedTileId;
    placeBrowseFrame();
  }, [browsedTileId, placeBrowseFrame]);

  // Portrait's quiet tray: the last discard and the turn on one line, with the
  // turn at the thumb's side. Whole cells, so a turn that changes moves nothing.
  // The tutorial's bottom strip lies over them, and their edges must not show.
  const underStrip = tutorialBottomStrip ? 0 : 1;
  const trayRow = (() => {
    if (!portrait) return null;
    const shown = browsed ?? lastDiscard;
    const discardCell = (
      <div
        key="discard"
        style={{ display: 'flex', alignItems: 'center', minWidth: 0, opacity: underStrip }}
      >
        <TableChip
          lastDiscard={shown}
          lastDiscardName={shown ? nameForSeat(lobby, shown.from, m.seat) : null}
          lastDiscardColour={shown ? SEAT_COLOR[seatToPosition[shown.from]] : null}
          lastDiscardIsYou={shown?.from === seat}
          browse={browsable && state.discardOrder.length > 1 ? browser.tray : undefined}
          dealerName={nameForSeat(lobby, state.dealer, m.seat)}
          dealerIsYou={state.dealer === seat}
          prevailingWind={state.prevailingWind}
        />
      </div>
    );
    const edge = thumbSide === 'left' ? 'flex-start' : 'flex-end';
    const turnCell = (
      <div
        key="turn"
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: edge,
          justifyContent: 'center',
          gap: 4,
          minWidth: 0,
        }}
      >
        {trayReadyBadge ? (
          <ReadyBadgeCta
            waits={props.readyWaits}
            compact
            dense
            quiet
            countOnly={
              !readyTilesFit(
                waits,
                (Math.min(claimRowW, TRAY_ROW_MAX_W) - TRAY_ROW_GAP) / 2,
                denseReady,
              )
            }
          />
        ) : null}
        <div style={{ display: 'flex', justifyContent: edge, width: '100%', opacity: underStrip }}>
          {/* While the zoom hides the wall, its draw control is here and
              is the turn's readout too. */}
          {trayDraw ? (
            <DrawPill tray onDraw={drawTile} turnCountdown={props.turnCountdown} />
          ) : (
            <TurnChip
              size="tray"
              low={trayReadyBadge}
              isMyTurn={props.myTurn && !shuffling}
              onDraw={!tutorialBottomStrip && !thumbSide && nextDrawTile ? drawTile : undefined}
              needsDraw={props.needsDraw}
              turnCountdown={props.turnCountdown}
              activeName={activeSeat !== null ? nameForSeat(lobby, activeSeat, m.seat) : null}
              activeColour={activeSeat !== null ? SEAT_COLOR[seatToPosition[activeSeat]] : null}
              claimsOpen={state.pendingClaims !== undefined && state.pendingClaims !== null}
            />
          )}
        </div>
      </div>
    );
    return (
      <div
        data-testid="tray-row"
        className="mj-hud-fade"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          alignItems: 'center',
          columnGap: TRAY_ROW_GAP,
          width: '100%',
          maxWidth: TRAY_ROW_MAX_W,
          height: trayH,
        }}
      >
        {thumbSide === 'left' ? [turnCell, discardCell] : [discardCell, turnCell]}
      </div>
    );
  })();

  return (
    <div
      ref={rootRef}
      data-testid="table-3d"
      data-viewport-class={vpClass}
      data-river-zoom={compact && riverZoom ? 'true' : 'false'}
      data-hand-parked={handParked ? 'true' : 'false'}
      data-toast-slot={portrait ? (toastInStrip ? 'strip' : zoomed ? 'felt' : 'rail') : 'chrome'}
      data-reduced-motion={reducedMotion ? 'true' : undefined}
      onPointerMove={onPointerMove}
      onPointerLeave={onPointerLeave}
      style={{
        position: 'absolute',
        inset: 0,
        overflow: 'hidden',
        background: portrait
          ? portraitVoidBg(
              tableCentrePct,
              zoomed ? null : hudRects.nearRailBottom,
              hudRects.nearRailBottom !== null
                ? heldHandTopPx(width, height, insets.bottom) - hudRects.nearRailBottom
                : null,
            )
          : VOID_BG,
        fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
      }}
    >
      {walnutRack ? (
        <div
          data-testid="mobile-walnut-rack"
          aria-hidden="true"
          style={{
            position: 'absolute',
            left: 9 + insets.left,
            right: 9 + insets.right,
            top: walnutRack.top,
            height: walnutRack.height,
            borderRadius: 10,
            background: 'linear-gradient(180deg, #302017 0%, #493023 48%, #231610 100%)',
            boxShadow: '0 6px 18px rgba(0,0,0,0.42), inset 0 1px 0 rgba(235,198,148,0.16)',
            overflow: 'hidden',
            pointerEvents: 'none',
          }}
        >
          <div
            style={{
              position: 'absolute',
              inset: '4px 4px 5px 4px',
              borderRadius: 7,
              background:
                'repeating-linear-gradient(180deg, rgba(255,220,180,0.028) 0px, rgba(255,220,180,0.028) 1px, transparent 1px, transparent 5px, rgba(16,8,4,0.07) 5px, rgba(16,8,4,0.07) 7px, transparent 7px, transparent 12px), ' +
                'linear-gradient(180deg, #1b100b 0%, #2a1a12 52%, #20140e 100%)',
              boxShadow: 'inset 0 2px 6px rgba(0,0,0,0.65), inset 0 -1px 0 rgba(216,168,90,0.08)',
            }}
          />
          {walnutRack.twoRows ? (
            <>
              <div
                style={{
                  position: 'absolute',
                  left: 10,
                  right: 10,
                  top: walnutRack.backRowShadowTop - 2,
                  height: 8,
                  background:
                    'linear-gradient(180deg, rgba(8,4,2,0) 0%, rgba(8,4,2,0.56) 45%, rgba(8,4,2,0) 100%)',
                }}
              />
              <div
                style={{
                  position: 'absolute',
                  left: 5,
                  right: 5,
                  top: walnutRack.backRowShadowTop + 3,
                  height: 2,
                  background:
                    'linear-gradient(180deg, rgba(235,198,148,0.22) 0%, rgba(73,48,35,0.45) 100%)',
                }}
              />
            </>
          ) : null}
          <div
            style={{
              position: 'absolute',
              left: 10,
              right: 10,
              bottom: 7,
              height: 6,
              background:
                'linear-gradient(180deg, rgba(8,4,2,0) 0%, rgba(8,4,2,0.58) 50%, rgba(8,4,2,0) 100%)',
            }}
          />
          <div
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              height: 5,
              background: 'linear-gradient(180deg, #493023 0%, #302017 55%, #231610 100%)',
              borderTop: '1px solid rgba(235,198,148,0.34)',
            }}
          />
        </div>
      ) : null}
      <SceneHost
        build={build}
        initialCamera={
          tileSheet
            ? sheetCameraFor(width, height)
            : cameraFor(width, height, insets.top, ownRow, insets.bottom)
        }
        transparent
        rebuildKey={tileSheet ? 'sheet' : 'table'}
        // Same pool as the pre-game lobby's waiting table: the match
        // re-attaches the lobby's renderer + parked scene, so the
        // opening rolls open over a table that is already compiled.
        {...(tileSheet ? {} : { poolKey: TABLE_POOL_KEY })}
        testID="table-3d-scene"
        onFatal={props.onFatal}
        {...(portrait && width <= PORTRAIT_SHARP_MAX_WIDTH ? { maxDpr: 2 } : {})}
      />
      {zoomed && landscape
        ? // The landscape zoom frames the river block; the side seats'
          // melds and rows would otherwise show as slivers at the viewport
          // edges (the portrait zoom lays none of them out).
          (['left', 'right'] as const).map((side) => (
            <div
              key={side}
              aria-hidden="true"
              style={{
                position: 'absolute',
                top: 0,
                bottom: 0,
                [side]: 0,
                width: ZOOM_EDGE_W,
                pointerEvents: 'none',
                zIndex: 1,
                background: `linear-gradient(${side === 'left' ? 90 : 270}deg, rgba(10,16,13,0.98) 0px, rgba(10,16,13,0.98) ${ZOOM_EDGE_SOLID}px, rgba(10,16,13,0) 100%)`,
              }}
            />
          ))
        : null}

      {/* The plan view pins the far river's last row just under the header
          (`ZOOM_FAR_RIVER_Y`), so the far seat's rack passes behind it. It
          runs from y = 0: the chrome row's plain marks need a ground too. */}
      {hudGround ? (
        <div
          data-testid="header-ground"
          aria-hidden="true"
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: 0,
            height: PORTRAIT_BAND_TOP + insets.top,
            background: MENU.void0,
            boxShadow: `inset 0 -1px 0 ${MENU.hairline}`,
            pointerEvents: 'none',
          }}
        />
      ) : null}
      {/* The same for the tray and the footer, from the gap under the held
          hand. It fades in, so a tile dragged that way sinks behind it. */}
      {hudGround && !handParked ? (
        <div
          data-testid="tray-ground"
          aria-hidden="true"
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            height: pad + insets.bottom + CHROME_H + footGap + trayH,
            background: `linear-gradient(180deg, transparent 0px, ${MENU.void0} 16px)`,
            pointerEvents: 'none',
          }}
        />
      ) : null}

      {landscape && zoomed ? (
        <div
          data-testid="zoom-header"
          aria-hidden="true"
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: 0,
            height: landscapeHeaderH,
            background: GLASS.bg,
            ...(isLowQualityTier()
              ? {}
              : { backdropFilter: GLASS.blur, WebkitBackdropFilter: GLASS.blur }),
            borderBottom: GLASS.border,
            pointerEvents: 'none',
            zIndex: 1,
          }}
        />
      ) : null}

      {tileSheet ? null : (
        <>
          {/* The result covers the table: everything behind it that takes
              keyboard focus is `inert` until the next hand. */}
          <HitTargets
            ref={hitRef}
            inert={resolved}
            hand={ownHand}
            handSeed={state.seed}
            hintTileId={props.hintTileId}
            drawnTileId={drawnTileId}
            selectedTileId={props.selectedTileId}
            canDiscard={canDiscard}
            onTileTap={props.onTileTap}
            onHover={onHoverTile}
            sortMode={sortMode}
            onSortModeChange={props.onSortModeChange ?? (() => {})}
            onReorder={(ids) => useGame.getState().setManualOrder([...ids])}
            onDrag={(id, x, y) => sceneRef.current?.setDraggedTile(id, x, y)}
            nextDrawTile={nextDrawTile}
            needsDraw={props.needsDraw}
            wallAnchor={tutorialWallAnchor}
            onDraw={drawTile}
            // Zoomed: the landscape rail's / the portrait tray's draw pill
            // is the draw control (the wall is off-frame or not laid out).
            wallHidden={landscapeRail || trayDraw || (thumbSide !== null && zoomed)}
            handHidden={landscapeRail}
            rects={hudRects}
            onRiverTap={zoomAvailable ? toggleRiverZoom : undefined}
            riverZoomed={compact && riverZoom}
            browser={portrait ? browser : undefined}
            browsable={browsable}
          />
          {/* Around the face, not on it: dark against the ivory, ivory against the felt. */}
          {browsed ? (
            <div
              ref={browseFrame}
              data-testid="browse-frame"
              data-tile-id={browsedTileId}
              aria-hidden="true"
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                display: 'none',
                outline: `2px solid ${MENU.void0}`,
                boxShadow: `0 0 0 3px ${MENU.ivory}`,
                borderRadius: 2,
                pointerEvents: 'none',
              }}
            />
          ) : null}
          {portrait ? (
            <div data-testid="browse-live" aria-live="polite" style={HIDDEN_TEXT}>
              {browsed && browser.spoken
                ? `${m.discarded(browsed.from === seat ? null : nameForSeat(lobby, browsed.from, m.seat))} ${tileName(browsed.tile, locale)}`
                : ''}
            </div>
          ) : null}

          {/* Non-blocking disconnect / reconnect banner for online & LAN matches. */}
          <ConnectionBanner
            status={props.connectionStatus ?? 'open'}
            isSolo={props.matchCode === 'SOLO'}
            reconnectAttempt={props.reconnectAttempt}
            reconnectExhausted={props.reconnectExhausted}
            onReconnect={props.onReconnect}
            onLeave={props.onLeave}
          />

          {/* Top chrome. Landscape keeps everything in the left cluster
              because the root FullscreenPrompt owns the top-right. */}
          <div
            inert={resolved}
            style={{
              position: 'absolute',
              left: pad + insets.left,
              right: pad + insets.right,
              top: chromeTop,
              display: 'flex',
              alignItems: 'flex-start',
              justifyContent: landscape ? 'flex-start' : 'space-between',
              gap: 8,
              pointerEvents: 'none',
              zIndex: 5,
            }}
          >
            <StatusPill
              windGlyph={props.userWindGlyph}
              name={props.userName}
              wallCount={state.wall.length}
              deadCount={state.deadWall.length}
              deadAlways={portrait}
              isMyTurn={props.myTurn && !shuffling}
              needsDraw={props.needsDraw}
              turnCountdown={props.turnCountdown}
              onPress={() => props.setPlayersOpen(true)}
              compact={compact}
              showTurn={!portrait && !footerTurnChipRendered}
              turnTarget={!footerTurnChipRendered}
              quiet={portrait}
              style={landscape ? { minHeight: chromeH, padding: '4px 10px 4px 4px' } : undefined}
            />
            {compact ? null : (
              // Desktop toast slot: the free run of chrome between the
              // status pill and the menu cluster (the far seat's badge
              // projects lower, beside its hand row).
              <div
                data-testid="toast-slot"
                style={{
                  position: 'relative',
                  flex: '1 1 auto',
                  minWidth: 0,
                  alignSelf: 'stretch',
                  marginTop: -4,
                  zIndex: 6,
                }}
              >
                {toastSlot}
              </div>
            )}
            {menuButtons}
          </div>

          {/* Seat badges. Portrait: a strip under the chrome (left seat,
              far seat, right seat); the user's badge rides in the action
              row. Landscape: pinned corners. Desktop: projected. */}
          {resolved ? null : portrait ? (
            <div
              data-testid="seat-strip"
              data-zoom-bar={zoomed ? 'true' : 'false'}
              data-cleared={stripCleared ? 'true' : 'false'}
              style={{
                position: 'absolute',
                alignItems: 'center',
                // Three equal cells, whatever the names are; the wind
                // markers alone draw together around the toast.
                ...(stripCleared
                  ? { display: 'flex', gap: 4 }
                  : {
                      display: 'grid',
                      gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                      gap: width < 360 ? 4 : 8,
                    }),
                boxSizing: 'border-box',
                pointerEvents: 'none',
                zIndex: 2,
                // River zoom: the strip fills the header, on `header-ground`.
                ...(zoomed
                  ? {
                      left: 0,
                      right: 0,
                      top: 0,
                      height: stripTop + PORTRAIT_STRIP_H + PORTRAIT_STRIP_PAD,
                      padding: `${stripTop}px ${pad + insets.right}px ${PORTRAIT_STRIP_PAD}px ${pad + insets.left}px`,
                    }
                  : {
                      left: pad + insets.left,
                      right: pad + insets.right,
                      top: stripTop,
                      height: PORTRAIT_STRIP_H,
                    }),
              }}
            >
              {(['left', 'top', 'right'] as Position[]).map((pos) => {
                const b = badgeAt(pos);
                return b ? (
                  <PortraitSeatBadge
                    key={b.seat}
                    model={b}
                    lobby={lobby}
                    shortName={width < 360}
                    glyphOnly={stripCleared}
                    style={
                      // Cleared: the far seat's marker steps beside the left
                      // seat's, and the auto margin keeps the right seat's at
                      // the trailing edge.
                      stripCleared
                        ? pos === 'top'
                          ? { marginRight: 'auto' }
                          : undefined
                        : { justifySelf: STRIP_CELL_ALIGN[pos] }
                    }
                  />
                ) : (
                  <span key={pos} />
                );
              })}
            </div>
          ) : (
            badges
              .filter((b) => !(compact && b.position === 'bottom'))
              .map((b) => (
                <div
                  key={b.seat}
                  ref={(el) => {
                    const prev = badgeEls.current[b.position];
                    if (prev && prev !== el) {
                      badgeRoRef.current?.unobserve?.(prev);
                      badgeTransformCache.current.delete(prev);
                    }
                    badgeEls.current[b.position] = el;
                    if (el && prev !== el) badgeRoRef.current?.observe?.(el);
                  }}
                  style={{ ...badgeFixedStyle(b.position), pointerEvents: 'none', zIndex: 2 }}
                >
                  <SeatBadge
                    model={b}
                    lobby={lobby}
                    compact={compact}
                    // Landscape: the far badge shares the 44 px chrome row
                    // with the far wall's top edge just below it.
                    dense={landscape && b.position === 'top'}
                  />
                </div>
              ))
          )}

          {/* Portrait action tray: the slot between the held hand and the
              footer row. Quiet table → the last discard and the turn, side
              by side; a call → the claim strip (+ declare CTAs) replaces it. Fixed height so the hand
              never jumps; the slot is HUD, never table, so the strip can
              never cover a discard. */}
          {portrait && !resolved && !handParked ? (
            <div
              data-testid={trayActions ? 'claim-float' : 'action-tray'}
              style={{
                position: 'absolute',
                left: pad + insets.left,
                right: pad + insets.right,
                bottom: pad + insets.bottom + 44 + footGap,
                height: trayH,
                display: 'flex',
                flexDirection: 'column',
                alignItems:
                  thumbSide === null ? 'center' : thumbSide === 'left' ? 'flex-start' : 'flex-end',
                justifyContent: 'center',
                // Kong buttons (44 px) and the coach's line (36) just fit a short phone's 84.
                gap: coach ? 4 : 8,
                pointerEvents: 'none',
                zIndex: 4,
              }}
            >
              {trayActions ? (
                <>
                  {/* The claim strip owns the slot during a call; the
                      declare CTAs return with the turn. */}
                  {canDeclare && !props.hasClaimOption ? (
                    <ActionCtas {...ctaProps} readyBadge={false} tray={thumbSide ?? 'center'} />
                  ) : null}
                  {coach}
                  {props.hasClaimOption ? (
                    <TutorialTarget
                      id="claim-bar"
                      style={thumbSide ? { width: '100%' } : { maxWidth: '100%' }}
                    >
                      <div
                        className="mj-hud-fade"
                        style={{
                          pointerEvents: 'auto',
                          maxWidth: '100%',
                          ...(thumbSide ? { display: 'flex', flexDirection: 'column' } : null),
                        }}
                      >
                        <ClaimBar
                          onAction={props.onAction}
                          seat={seat}
                          orientation="portrait"
                          size="tray"
                          thumbSide={thumbSide ?? 'off'}
                        />
                      </div>
                    </TutorialTarget>
                  ) : null}
                </>
              ) : (
                (coach ?? trayRow)
              )}
            </div>
          ) : null}

          {/* Bottom action row. Landscape runs a dense 40 px footer under
              a 5 px pad so the pills sit in the rail gap below the hand
              instead of over its end tiles; during a claim window the
              37 px claim strip (+ CTAs) replaces the sort control there,
              centred under the hand — the one landscape slot that holds
              no tile (the felt band above the hand is the near wall's).
              Desktop hosts the claim strip in the footer's centre slot —
              directly under the hand, in the void band below the rail,
              where it can never cover a discard or stack with a toast —
              with the sort control at the right. */}
          <div
            inert={resolved}
            style={{
              position: 'absolute',
              left: pad + insets.left,
              right: pad + insets.right,
              bottom: footerPad + insets.bottom,
              // The footer parks with the hand (see `handParked`).
              display: handParked ? 'none' : 'flex',
              flexDirection: 'column',
              alignItems: 'stretch',
              gap: 10,
              pointerEvents: 'none',
              zIndex: 4,
            }}
          >
            {thumbSide ? (
              <ThumbControls
                quiet
                side={thumbSide}
                tiles={ownHand}
                drawnTileId={drawnTileId}
                selectedTileId={props.selectedTileId ?? null}
                turnKey={state}
                canDraw={props.needsDraw && nextDrawTile !== null && !shuffling}
                canDiscard={canDiscard && !shuffling}
                onDraw={() => props.onAction({ t: 'draw', seat })}
                onSelect={(id) => props.onSelectTile?.(id)}
                onDiscard={props.onTileTap}
                sortMode={sortMode}
                onSortModeChange={props.onSortModeChange ?? (() => {})}
                menuOpen={props.menuOpen}
                onOpenMenu={() => props.setMenuOpen(true)}
                idle={
                  footerReadyBadge ? (
                    <ReadyBadgeCta
                      waits={props.readyWaits}
                      compact
                      dense
                      quiet
                      countOnly={waits > THUMB_READY_MOST[denseReady]}
                    />
                  ) : null
                }
              />
            ) : (
              <ActionRow
                {...ctaProps}
                sortMode={sortMode}
                onSortModeChange={props.onSortModeChange ?? (() => {})}
                ctasExternal
                dense={landscape}
                quiet={portrait}
                sortInset={desktopSortInset}
                leadingRoom={ownBadgeRoom}
                showSort={desktopFit?.sort ?? true}
                sortReplacement={
                  footerReadyBadge ? (
                    <ReadyBadgeCta
                      waits={props.readyWaits}
                      compact
                      dense
                      quiet
                      countOnly={
                        !readyTilesFit(
                          waits,
                          claimRowW - 8 - FOOTER_BADGE_MIN_W[narrowFooter ? 'narrow' : 'wide'],
                          denseReady,
                        )
                      }
                    />
                  ) : undefined
                }
                centreFills={landscapeFooterClaim}
                sortAlign={
                  landscapeFooterClaim || landscapeRail
                    ? 'replace'
                    : // Landscape turn chip: the three-column footer so the chip
                      // takes the centre slot between the badge and the sort control.
                      footerTurnChip && landscape
                      ? 'end'
                      : compact
                        ? 'auto'
                        : 'end'
                }
                leading={
                  readyLeads ? (
                    <ReadyBadgeCta
                      waits={props.readyWaits}
                      compact
                      dense
                      quiet={portrait}
                      countOnly={readyCountOnly}
                    />
                  ) : portrait && youBadge ? (
                    <PortraitSeatBadge
                      model={youBadge}
                      lobby={lobby}
                      shortName={narrowFooter}
                      glyphOnly={tightClaim}
                    />
                  ) : compact && youBadge ? (
                    <SeatBadge
                      model={youBadge}
                      lobby={lobby}
                      compact={compact}
                      dense
                      glyphOnly={tightClaim}
                      fluid
                      style={
                        landscape
                          ? {
                              maxWidth:
                                landscapeFooterClaim || landscapeRail ? FOOTER_LEADING_MAX : 240,
                            }
                          : undefined
                      }
                    />
                  ) : undefined
                }
                centre={
                  landscapeRail ? (
                    <HandRail
                      hand={ownHand}
                      drawnTileId={drawnTileId}
                      needsDraw={props.needsDraw && nextDrawTile !== null}
                      onShowHand={exitRiverZoom}
                      onDraw={drawTile}
                    />
                  ) : (footerTurnChip || desktopCtas || desktopReadyBadge) &&
                    !desktopStrip &&
                    !landscapeFooterClaim ? (
                    // One row: the turn chip and, on desktop, the tenpai badge
                    // and the declare / promote CTAs beside it — never stacked
                    // above it, so the row stays one control tall under the
                    // hand. The badge keeps the row alive through the bots'
                    // turns, when there is no chip to show.
                    <div
                      className="mj-hud-fade"
                      style={{
                        display: 'flex',
                        justifyContent: 'center',
                        alignItems: 'center',
                        gap: 12,
                        flexWrap: 'nowrap',
                      }}
                    >
                      {desktopReady}
                      {coach ? (
                        coach
                      ) : footerTurnChip ? (
                        <TurnChip
                          isMyTurn
                          onDraw={nextDrawTile ? drawTile : undefined}
                          needsDraw={props.needsDraw}
                          turnCountdown={props.turnCountdown}
                          activeName={null}
                          activeColour={null}
                          claimsOpen={false}
                          size={landscape ? 'dense' : 'large'}
                        />
                      ) : null}
                      {desktopCtas ? <ActionCtas {...ctaProps} readyBadge={false} /> : null}
                    </div>
                  ) : desktopStrip || landscapeFooterClaim ? (
                    <div
                      data-testid="claim-float"
                      style={{
                        display: 'flex',
                        alignItems: 'flex-end',
                        justifyContent: 'center',
                        gap: 8,
                        maxWidth: '100%',
                        minWidth: 0,
                      }}
                    >
                      {desktopReady}
                      {(landscapeFooterClaim || desktopCtas) && showCtas ? (
                        <ActionCtas
                          {...ctaProps}
                          readyBadge={!desktopCtas && !readyLeads}
                          countOnly={landscapeCountOnly}
                          dense={landscape}
                        />
                      ) : null}
                      {turnBesideReady ? (
                        <TurnChip
                          isMyTurn
                          onDraw={nextDrawTile ? drawTile : undefined}
                          needsDraw={props.needsDraw}
                          turnCountdown={props.turnCountdown}
                          activeName={null}
                          activeColour={null}
                          claimsOpen={false}
                          size="dense"
                        />
                      ) : null}
                      {coach}
                      {props.hasClaimOption ? (
                        <TutorialTarget
                          id="claim-bar"
                          style={{ maxWidth: '100%', minWidth: 0, flexShrink: 1 }}
                        >
                          <div
                            className="mj-hud-fade"
                            style={{ pointerEvents: 'auto', maxWidth: '100%' }}
                          >
                            <ClaimBar
                              onAction={props.onAction}
                              seat={seat}
                              orientation="portrait"
                              dense
                              size={desktopFit?.strip ?? 'footer'}
                            />
                          </div>
                        </TutorialTarget>
                      ) : null}
                    </div>
                  ) : undefined
                }
              />
            )}
          </div>

          <SeatPiles state={state} seat={seat} lobby={lobby} />

          <ChatBubbles seatToPosition={seatToPosition} />
          {landscape ? (
            // Chrome-row slot to the right of the far seat's badge and
            // left of the root FullscreenPrompt — the one void on the
            // landscape frame that never holds a tile.
            <div
              data-testid="toast-slot"
              style={{
                position: 'absolute',
                left: 'calc(50% + 60px)',
                right: pad + insets.right + FULLSCREEN_PROMPT_W,
                top: chromeTop - 4,
                height: TOAST_H,
                pointerEvents: 'none',
                zIndex: 6,
              }}
            >
              {toastSlot}
            </div>
          ) : portrait ? (
            <>
              <ClaimMissedToast top={toastTop} onVisibleChange={setMissedUp} />
              <ClaimAnnouncementToast
                top={toastTop}
                solid
                compact={stripToastLayout.compact}
                insetLeft={stripToastLayout.insetLeft}
                insetRight={stripToastLayout.insetRight}
                onVisibleChange={setAnnounceUp}
              />
            </>
          ) : null}

          {state.lastResult ? (
            <ResultVeil
              onAction={props.onAction}
              seat={seat}
              isHost={props.isHost}
              onLeave={props.onLeave}
              vpClass={vpClass}
            />
          ) : null}

          <MatchModals
            mySeat={seat}
            settingsOpen={props.settingsOpen}
            setSettingsOpen={props.setSettingsOpen}
            logOpen={props.logOpen}
            setLogOpen={props.setLogOpen}
            referenceOpen={props.referenceOpen}
            setReferenceOpen={props.setReferenceOpen}
            scoringOpen={props.scoringOpen}
            setScoringOpen={props.setScoringOpen}
            playersOpen={props.playersOpen}
            setPlayersOpen={props.setPlayersOpen}
            menuOpen={props.menuOpen}
            setMenuOpen={props.setMenuOpen}
            onLeave={props.onLeave}
            onSendChat={props.onSendChat}
            menuVariant={compact ? 'sheet' : 'sidePanel'}
          />
        </>
      )}
    </div>
  );
}

/**
 * The user's freshly drawn tile, gang replacements included. The store
 * tracks `drawnTileId` from `drew` / `discarded` events; a gang's
 * replacement draw (`gangReplacementCount` steps up, `hasDrawn` stays
 * true) emits neither, so across that step the tile now in the hand
 * that was not there before is the drawn one. A gang replacement wins
 * over a stale `storeDrawnTileId` (e.g. a concealed or promoted gang
 * declared with non-drawn tiles while the previously drawn tile stays in
 * hand) and is cleared once discarded, on turn end, or on a new hand.
 */
function useEffectiveDrawnTile(
  state: GameState,
  seat: Seat,
  storeDrawnTileId: number | null,
): number | null {
  const handIds = useMemo(() => new Set(state.hands[seat].map(tileId)), [state, seat]);
  const track = useRef<{
    seed: number;
    gangs: number;
    hand: Set<number>;
    replacement: number | null;
  } | null>(null);
  const prev = track.current;
  let replacement = prev && prev.seed === state.seed ? prev.replacement : null;
  if (prev && prev.seed === state.seed && state.gangReplacementCount > prev.gangs) {
    if (state.turn === seat && state.hasDrawn) {
      for (const id of handIds) if (!prev.hand.has(id)) replacement = id;
    }
  }
  if (
    replacement !== null &&
    (!handIds.has(replacement) ||
      state.turn !== seat ||
      !state.hasDrawn ||
      state.gangReplacementCount === 0)
  ) {
    replacement = null;
  }
  if (
    !prev ||
    prev.seed !== state.seed ||
    prev.gangs !== state.gangReplacementCount ||
    prev.hand !== handIds ||
    prev.replacement !== replacement
  ) {
    track.current = {
      seed: state.seed,
      gangs: state.gangReplacementCount,
      hand: handIds,
      replacement,
    };
  }
  if (replacement !== null) return replacement;
  if (storeDrawnTileId !== null && handIds.has(storeDrawnTileId)) return storeDrawnTileId;
  return null;
}
