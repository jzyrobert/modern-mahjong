import type { CameraPreset } from '../core/camera';
import {
  cameraFor,
  classifyViewport,
  heldHandFrameFor,
  heldHandTopPx,
  ownRowGap,
  PORTRAIT_CHROME_TOP,
  PORTRAIT_NEAR_RAIL_POINT,
  PORTRAIT_RIVER_SCALE,
  PORTRAIT_STRIP_H,
  PORTRAIT_STRIP_TOP,
  portraitMetrics,
  projectPreset,
  rowOverhangFeltFor,
  sideSeamFeltFor,
  type ViewportClass,
  type WideRow,
} from '../table/cameraPresets';
import {
  FAR_SEAT_OUT,
  FELT_HALF,
  HAND_Z,
  type HeldHandFrame,
  MELD_Z,
  RAIL_H,
  RAIL_WIDTH,
  rowTuningFor,
  SIDE_MELD_GAP_BEHIND,
  SIDE_MELD_SCALE_PORTRAIT,
  SIDE_SEAT_OUT_DESKTOP,
  SIDE_SEAT_OUT_LOW,
  SIDE_SEAT_OUT_PORTRAIT,
  SIDE_WALL_IN_LOW,
  seatAnchor,
} from '../table/layout';
import type { SyncInput } from '../table/TableScene';
import { TILE_D, TILE_H } from '../tiles/dimensions';

/**
 * Pure HUD maths for the 3D replay player (`ReplayTable3D` + the glass
 * chrome in `src/ui/replay/GlassReplayPlayer`). The replay shows the
 * *same table* the match shows — the match's camera preset per viewport
 * class, its held portrait hand, its side-seat tuning — so the chrome
 * bands here mirror `Table3DShell`'s: a chrome row, a portrait seat
 * strip, and the block under the hand the match gives to its action
 * tray + footer, which the replay gives to the scrubber.
 */
export interface Insets {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface ReplayChrome {
  cls: ViewportClass;
  /** Phones, tablets and small windows: no width for full-size controls and badges. */
  dense: boolean;
  /** Side / top padding, CSS px (12 on phones, 24 on desktop). */
  pad: number;
  /** Top edge of the chrome row (device inset included). */
  chromeTop: number;
  chromeH: number;
  /** Under the chrome row: portrait's seat strip (three badges), a tablet's side badges. */
  stripTop: number;
  stripH: number;
  /**
   * Portrait: height of the dock under the held hand — the match's
   * footer row + action tray + one gap — measured up from `dockBottom`.
   * The hand's baseline sits one `trayGap` above the dock's top.
   */
  dockH: number;
  /** Portrait dock's offset from the viewport bottom (safe inset included). */
  dockBottom: number;
  /** Landscape / desktop footer row height and bottom offset. */
  footerH: number;
  footerBottom: number;
  /** Desktop: the timeline has a row of its own above the controls (a tablet held upright). */
  footerTwoRows: boolean;
  /**
   * Width the root fullscreen prompt reserves at the top-right on
   * landscape phones (web): the chrome row stops short of it.
   */
  fullscreenReserve: number;
  /** Leave space for the opposite seat on narrow landscape phones. */
  showCounter: boolean;
}

/** Height of the top chrome row, CSS px (the match's `CHROME_H`). */
export const REPLAY_CHROME_H = 44;
export const REPLAY_CHROME_H_LANDSCAPE = 38;
/** Landscape footer: dense 40 px row under a 5 px pad (the match's). */
export const REPLAY_FOOTER_H_LANDSCAPE = 40;
export const REPLAY_FOOTER_PAD_LANDSCAPE = 5;
/** Desktop footer: the scrubber panel over the near rail's void band. */
export const REPLAY_FOOTER_H_DESKTOP = 64;
export const REPLAY_FOOTER_PAD_DESKTOP = 12;
/** The same in a window too low for that panel: the hand's tiles end 69 px above the bottom at 600. */
export const REPLAY_FOOTER_H_LOW = 48;
export const REPLAY_FOOTER_PAD_LOW = 8;
const LOW_WINDOW = 740;
/** Two rows of controls, where the window is narrow and leaves 100 px and more under the hand. */
export const REPLAY_FOOTER_H_TWO_ROWS = 86;
/** Root `FullscreenPrompt` pill + margin on landscape phones. */
export const FULLSCREEN_RESERVE = 124 + 8 + 12;

export function replayChromeFor(width: number, height: number, insets: Insets): ReplayChrome {
  const cls = classifyViewport(width, height);
  const compact = cls !== 'desktop';
  const landscape = cls === 'phone-landscape';
  const portrait = cls === 'phone-portrait';
  const pad = compact ? 12 : 24;
  const chromeH = landscape ? REPLAY_CHROME_H_LANDSCAPE : REPLAY_CHROME_H;
  const chromeTop = (landscape ? 8 : portrait ? PORTRAIT_CHROME_TOP : pad) + insets.top;
  const m = portraitMetrics(height);
  const dense = compact || width < 1180;
  const footerTwoRows = !compact && width < 1000 && height >= 900;
  const low = height < LOW_WINDOW;
  const [footerH, footerPad] = landscape
    ? [REPLAY_FOOTER_H_LANDSCAPE, REPLAY_FOOTER_PAD_LANDSCAPE]
    : footerTwoRows
      ? [REPLAY_FOOTER_H_TWO_ROWS, REPLAY_FOOTER_PAD_DESKTOP]
      : low
        ? [REPLAY_FOOTER_H_LOW, REPLAY_FOOTER_PAD_LOW]
        : [REPLAY_FOOTER_H_DESKTOP, REPLAY_FOOTER_PAD_DESKTOP];
  return {
    cls,
    dense,
    pad,
    chromeTop,
    chromeH,
    stripTop: portrait ? PORTRAIT_STRIP_TOP + insets.top : chromeTop + chromeH + 8,
    stripH: PORTRAIT_STRIP_H,
    dockH: REPLAY_CHROME_H + m.footGap + m.trayH,
    dockBottom: pad + insets.bottom,
    footerH,
    footerBottom: footerPad + insets.bottom,
    footerTwoRows,
    fullscreenReserve: landscape ? FULLSCREEN_RESERVE : 0,
    showCounter:
      cls !== 'phone-portrait' && (!landscape || width - insets.left - insets.right >= 640),
  };
}

/**
 * The match's camera for the viewport (portrait fits the HUD band; the wide
 * ones keep `row`, the point-of-view seat's tiles, on screen).
 */
export function replayCameraFor(
  width: number,
  height: number,
  topInset: number,
  row?: WideRow,
): CameraPreset {
  return cameraFor(width, height, topInset, row);
}

/** Portrait: the near-camera frame the POV seat's hand is held in; null elsewhere. */
export function replayHeldFrameFor(
  width: number,
  height: number,
  topInset: number,
): HeldHandFrame | null {
  if (classifyViewport(width, height) !== 'phone-portrait') return null;
  return heldHandFrameFor(replayCameraFor(width, height, topInset), width, height);
}

export interface ReplaySyncView {
  preset: CameraPreset;
  width: number;
  height: number;
}

/**
 * Per-viewport `TableScene.sync` tuning, identical to the match shell's
 * so a replayed table composes exactly like the live one.
 */
export function replaySyncTuning(
  cls: ViewportClass,
  held: boolean,
  view?: ReplaySyncView,
): Pick<
  SyncInput,
  | 'riverScale'
  | 'nearWallDim'
  | 'sideSeatOut'
  | 'farSeatOut'
  | 'farMeldsOnRail'
  | 'sideMeldsNear'
  | 'rows'
  | 'sideWallIn'
  | 'leftMeldGap'
  | 'sideSeamCamera'
  | 'sideSeamFelt'
  | 'sideMeldScale'
  | 'ownMeldsStanding'
> {
  const landscape = cls === 'phone-landscape';
  const compact = cls !== 'desktop';
  // `sideWallIn` pulls the left wall's tip inward and shifts `rowLeftLimit`,
  // which pairs with a camera fitted to `matchRowFor` (`view` provided).
  const sideWallIn = landscape && view ? SIDE_WALL_IN_LOW : 0;
  return {
    riverScale: held ? PORTRAIT_RIVER_SCALE : 1,
    nearWallDim: landscape ? 0.85 : 1,
    sideSeatOut: landscape
      ? SIDE_SEAT_OUT_LOW
      : compact
        ? SIDE_SEAT_OUT_PORTRAIT
        : SIDE_SEAT_OUT_DESKTOP,
    farSeatOut: FAR_SEAT_OUT,
    farMeldsOnRail: landscape,
    sideMeldsNear: true,
    rows: view
      ? {
          ...rowTuningFor(
            view.preset.position,
            rowOverhangFeltFor(view.preset, view.width, view.height),
            sideWallIn,
          ),
          ownOverhangGap: ownRowGap(cls),
        }
      : undefined,
    sideWallIn,
    leftMeldGap: landscape ? SIDE_MELD_GAP_BEHIND : undefined,
    sideSeamCamera: compact && !landscape && view ? view.preset.position : undefined,
    sideSeamFelt:
      compact && !landscape && view
        ? sideSeamFeltFor(view.preset, view.width, view.height)
        : undefined,
    sideMeldScale: held ? SIDE_MELD_SCALE_PORTRAIT : 1,
    ownMeldsStanding: true,
  };
}

/** Where a seat badge docks, CSS px from the viewport edges. */
export interface BadgeSlot {
  left?: number;
  right?: number;
  top?: number;
  bottom?: number;
  /** Centre the badge horizontally on this x (overrides left / right). */
  centerX?: number;
  maxWidth?: number;
}

/** Glass seat badge height, CSS px (single-line dense badge). */
export const REPLAY_BADGE_H = 34;
/** Air between a desktop badge and the table edge it keys off (the match keeps ≥ 12). */
export const DESKTOP_BADGE_GAP = 14;
/** World z the side docks key off: the rack slice level with the badge's height band on the pitched view. */
export const SIDE_KEY_Z = 3;
/** A side badge at its usual widest (short name, dealer chip, two-digit score), CSS px. */
const SIDE_BADGE_W = 200;
const SIDE_BADGE_W_DENSE = 160;

/** Outermost |x| a side seat's tiles reach on the desktop preset (flat meld / revealed tile edge). */
export function sideOuterExtent(): number {
  return MELD_Z + SIDE_SEAT_OUT_DESKTOP + TILE_H / 2;
}

/**
 * Desktop seat badges are placed off the table's projected landmarks
 * (the match projects the seats' world anchors): the far seat's badge
 * centred above the far rail, the side seats' badges outboard of their
 * racks at the racks' mid-height, the near seat's in the footer. Where the
 * table leaves no room beside it (tablets), the side badges go to the
 * corners under the chrome row. Pure —
 * a function of the preset + viewport, exact once the rig has settled
 * (the replay snaps its camera, so immediately).
 */
export function desktopBadgeSlots(
  preset: CameraPreset,
  width: number,
  height: number,
  chrome: ReplayChrome,
  opts: { sideRevealed?: boolean } = {},
): { top: BadgeSlot; left: BadgeSlot; right: BadgeSlot } {
  const farRailTop = projectPreset(preset, width, height, [0, RAIL_H, -(FELT_HALF + RAIL_WIDTH)]);
  const far = projectPreset(preset, width, height, [seatAnchor(2).x, TILE_H, seatAnchor(2).z]);
  // Side seats: the widest thing a side seat shows is a flat tile on the
  // rack line — a revealed hand (POV "all" / the result frame) or its
  // melds, which the desktop preset shifts outward by
  // `SIDE_SEAT_OUT_DESKTOP` — reaching |x| = MELD_Z + out + TILE_H/2.
  // Badge edges key off that edge at a slightly near z (the rack's
  // tiles level with the badge's own height project a little further
  // out than the z = 0 slice), so a badge never touches a tile whether
  // the rack stands or lies revealed.
  const outer = sideOuterExtent();
  const top = opts.sideRevealed ? TILE_D : TILE_H;
  const leftFace = projectPreset(preset, width, height, [-outer, top, SIDE_KEY_Z]);
  const rightFace = projectPreset(preset, width, height, [outer, top, SIDE_KEY_Z]);
  const sideMid = projectPreset(preset, width, height, [HAND_Z, TILE_H / 2, 0]).y;
  const farTop = Math.max(
    chrome.chromeTop + chrome.chromeH + 8,
    Math.round(farRailTop.y - DESKTOP_BADGE_GAP - REPLAY_BADGE_H),
  );
  // Standing tiles reach the furthest out: measured on them, a badge keeps its place all replay long.
  const room = projectPreset(preset, width, height, [-outer, TILE_H, SIDE_KEY_Z]).x;
  if (room - DESKTOP_BADGE_GAP < (chrome.dense ? SIDE_BADGE_W_DENSE : SIDE_BADGE_W))
    return {
      top: { centerX: Math.round(far.x), top: farTop },
      left: { left: chrome.pad, top: chrome.stripTop },
      right: { right: chrome.pad, top: chrome.stripTop },
    };
  return {
    top: { centerX: Math.round(far.x), top: farTop },
    left: {
      right: Math.round(width - leftFace.x + DESKTOP_BADGE_GAP),
      top: Math.round(sideMid - REPLAY_BADGE_H / 2),
    },
    right: {
      left: Math.round(rightFace.x + DESKTOP_BADGE_GAP),
      top: Math.round(sideMid - REPLAY_BADGE_H / 2),
    },
  };
}

/** The status pill at its widest ("HAND 12 | 100 / 173"), CSS px. */
const LANDSCAPE_STATUS_W = 178;
const LANDSCAPE_HAND_W = 102;
/** `ReplaySeatBadge`'s own limit when dense. */
const LANDSCAPE_BADGE_MAX_W = 150;

/**
 * Landscape seat badges pin like the match's: the far badge shares the
 * chrome row at the top centre (the far wall's top edge sits just under
 * the row), the side badges tuck into the top corners under the chrome
 * — the right one below the root fullscreen prompt. Below ≈ 800 px of
 * width the controls reach past the centre. Back sits before the status
 * pill. Danger, Review and More share the right edge.
 */
export function landscapeBadgeSlots(
  width: number,
  chrome: ReplayChrome,
  insets: Insets,
): { top: BadgeSlot; left: BadgeSlot; right: BadgeSlot } {
  const statusWidth = chrome.showCounter ? LANDSCAPE_STATUS_W : LANDSCAPE_HAND_W;
  const from = chrome.pad + insets.left + chrome.chromeH + 8 + statusWidth + 8;
  const to =
    width -
    (chrome.pad + insets.right + chrome.fullscreenReserve) -
    (3 * chrome.chromeH + 2 * 8) -
    8;
  const centerX = Math.round(
    Math.min(width / 2, Math.max((from + to) / 2, to - LANDSCAPE_BADGE_MAX_W / 2)),
  );
  return {
    top: {
      centerX,
      top: chrome.chromeTop + 2,
      maxWidth: Math.max(0, 2 * Math.min(centerX - from, to - centerX)),
    },
    left: { left: chrome.pad + insets.left, top: chrome.chromeTop + chrome.chromeH + 14 },
    right: { right: chrome.pad + insets.right, top: chrome.chromeTop + 76 },
  };
}

/**
 * Portrait floor apron: the band between the near rail's outer bottom
 * edge and the held hand's top, CSS px from the viewport top. The match
 * paints it as the lit edge of the parlour floor (a contact shadow under
 * the rail, then warm lacquer fading into the void by the hand) so the
 * table stands on something; the replay paints the same band. Null off
 * portrait.
 */
export function portraitApronFor(
  width: number,
  height: number,
  topInset: number,
): { top: number; height: number } | null {
  if (classifyViewport(width, height) !== 'phone-portrait') return null;
  const preset = replayCameraFor(width, height, topInset);
  const railBottom = projectPreset(preset, width, height, PORTRAIT_NEAR_RAIL_POINT).y;
  const handTop = heldHandTopPx(width, height);
  return { top: Math.round(railBottom), height: Math.max(24, Math.round(handTop - railBottom)) };
}
