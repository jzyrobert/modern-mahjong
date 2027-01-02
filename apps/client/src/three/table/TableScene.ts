import { type GameState, SEATS, type Seat, type Wind } from '@mahjong/game-logic';
import {
  BufferGeometry,
  type Camera,
  CanvasTexture,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DynamicDrawUsage,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedMesh,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  Object3D,
  PlaneGeometry,
  Quaternion,
  type Scene,
  SRGBColorSpace,
  type Texture,
  Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { FeltSkin, TileBackSkin } from '../../state/game';
import type { SortMode } from '../../ui/match/SortPicker';
import { buildLights, type LightRig } from '../core/lights';
import type { QualityProfile } from '../core/quality';
import type { SceneContext } from '../core/SceneHost';
import { publishRiverInterior, publishSoftKeepOuts, type ScreenBounds } from '../core/sceneRects';
import {
  getSpotlightTiles,
  spotlightPulse,
  spotlightVersion,
  subscribeSpotlightTiles,
} from '../core/spotlight';
import { TILE_D, TILE_H, TILE_RADIUS, TILE_W } from '../tiles/geometry';
import {
  createCasterDepthMaterial,
  createTileDepthMaterial,
  feltColors,
  setTileBackFinish,
  setTileBackGradient,
  setTileFeltBounce,
} from '../tiles/materials';
import { TilePool, type TilePose } from '../tiles/TilePool';
import {
  Choreographer,
  isHeldSlot,
  orientedBoxTop,
  SHADOW_CAST_FLOOR,
  sinkCastsShadow,
  slotPose,
  type TileMotionState,
} from './choreography';
import { ContactShadows } from './contactShadows';
import { DRAG_LIFT, DRAG_TILT } from './dragReorder';
import {
  aimFeltShadow,
  createFeltMaterial,
  type FeltMaterial,
  setFeltShadow,
  setFeltSheen,
} from './feltMaterial';
import { settleHiddenTiles, type TableView } from './hiddenTiles';
import {
  CENTRE_PLATE_RADIUS,
  CHIP_RAIL_SPOT,
  computeLayout,
  dealerChipLocal,
  FELT_HALF,
  type HeldHandFrame,
  type Layout,
  ownChipOnRail,
  RAIL_H,
  RAIL_TOP,
  RAIL_WIDTH,
  type Rel,
  type RowTuning,
  relOf,
  tileSheetLayout,
  toWorld,
  wallInnerFaceAt,
  type ZoomShelfBlock,
} from './layout';
import {
  projectPlaneRect,
  projectTileCorners,
  projectTileFaceRect,
  projectTileRect,
  type ScreenRect,
  type TileCornerPoint,
} from './picking';
import { buildRailGeometry } from './rail';
import { createRailMaterial } from './railMaterial';
import {
  buildCueBandTexture,
  buildCueHaloTexture,
  buildDealerMarkerTexture,
  buildDiceTexture,
  buildFeltNormalMap,
  buildFeltShadeMap,
  buildHintFrameTexture,
  buildPlateTexture,
  buildWoodMap,
  drawPlate,
  type PlateInfo,
} from './textures';

/**
 * The in-game scene graph: felt, wood rail, centre plate (+ dealer
 * marker, dice), the `TilePool`, lights. `sync()` projects a
 * `GameState` into a `Layout` and hands it to the `Choreographer`;
 * `update()` runs every frame from the loop and writes poses into the
 * pool. Nothing here touches React.
 *
 * Draw calls: felt 1, rail 1, plate 2 (side + top), marker 1, dice 1,
 * glow quads 1 (the cue halo and the discard-hint frame share one mesh,
 * one material and one texture atlas — see `glow`), tiles 1 (+ shadow
 * pass casters). ≤ 12 per frame in every state, hint states included
 * (round-5 critic: the separate hint quad made 13).
 */
export interface SyncInput {
  state: GameState;
  me: Seat;
  sortMode: SortMode;
  manualOrder: readonly number[];
  drawnTileId: number | null;
  latestDiscardId: number | null;
  hintTileId: number | null;
  needsDraw: boolean;
  /** The user has drawn and must discard (lights the hand row). */
  canDiscard?: boolean | undefined;
  shuffling: boolean;
  /** The dead wall's count as the centre plate shows it. */
  deadText?: string | undefined;
  /**
   * Phone portrait: the near-camera frame the user's hand is held in, built
   * for the rig's goal preset. The scene keeps it before the live camera.
   */
  heldHand?: HeldHandFrame | null | undefined;
  /** River tile scale (portrait draws discards 1.36×). */
  riverScale?: number | undefined;
  /**
   * The table between hands (pre-game lobby): walls built, no dealer
   * yet — the plate shows the wind only, the dealer chip and dice stay
   * hidden, and the layout is applied without a dispense.
   */
  waiting?: boolean | undefined;
  /**
   * Apply the layout without motion (default: `waiting`). The lobby
   * snaps its first layout and lets later seat changes animate.
   */
  snap?: boolean | undefined;
  /** Show the user's own hand backs-out (the waiting table's racks). */
  concealOwn?: boolean | undefined;
  /** Portrait river zoom: no walls — see `LayoutOptions.hideWalls`. */
  hideWalls?: boolean | undefined;
  /** Portrait river zoom: own melds on the shelf past the river — see `LayoutOptions.heldMeldsShelf`. */
  heldMeldsShelf?: boolean | undefined;
  /** Portrait river zoom: the fitted river block the shelf lies past — see `LayoutOptions.zoomBlock`. */
  zoomBlock?: ZoomShelfBlock | undefined;
  /**
   * Albedo multiplier for the near wall's stacks (rel 0). Phone
   * landscape sets 0.85: the hand stands directly in front of the wall
   * there, so the wall steps back a shade and the hand reads in front.
   */
  nearWallDim?: number | undefined;
  /** Side seats' outward shift — see `LayoutOptions.sideSeatOut`. */
  sideSeatOut?: number | undefined;
  /** Far seat's outward shift — see `LayoutOptions.farSeatOut`. */
  farSeatOut?: number | undefined;
  /** Side seats' melds at their left (heel) end — see `LayoutOptions.sideMeldsNear`. */
  sideMeldsNear?: boolean | undefined;
  /** Camera-sized row gaps — see `LayoutOptions.rows`. */
  rows?: RowTuning | undefined;
  /** Side walls' inward step — see `LayoutOptions.sideWallIn`. */
  sideWallIn?: number | undefined;
  /** Felt between the left seat's far-end melds and its rack — see `LayoutOptions.leftMeldGap`. */
  leftMeldGap?: number | undefined;
  /** Camera the side seats' meld → rack seam is sized from (portrait) — see `LayoutOptions.sideSeamCamera`. */
  sideSeamCamera?: readonly [number, number, number] | undefined;
  /** Cloth to show at that seam (world units) — see `LayoutOptions.sideSeamFelt`. */
  sideSeamFelt?: number | undefined;
  /** Side seats' meld scale — see `LayoutOptions.sideMeldScale`. */
  sideMeldScale?: number | undefined;
  /** Far seat's melds stood on the rail — see `LayoutOptions.farMeldsOnRail`. */
  farMeldsOnRail?: boolean | undefined;
  /** Landscape river zoom: drop the side seats' rows — see `LayoutOptions.hideSideSeats`. */
  hideSideSeats?: boolean | undefined;
  /** The user's melds stand in the hand row — see `LayoutOptions.ownMeldsStanding`. */
  ownMeldsStanding?: boolean | undefined;
  /**
   * Lay every seat's concealed hand face-up, as the resolved hand does
   * — the replay's "all seats" point of view (`src/three/replay`).
   */
  revealAll?: boolean | undefined;
}

export interface TableDebugTile {
  id: number;
  zone: string | null;
  /** Shows a tile-back where its face would be. */
  back: boolean;
  x: number;
  y: number;
  z: number;
  scale: number;
  flight: { kind: string; startsIn: number; ms: number } | null;
  /** World y of the tile box's highest point (`orientedBoxTop`). */
  top: number;
  /** Whether the tile is in the shadow pass this frame (`sinkCastsShadow`). */
  castsShadow: boolean;
}

/** The discard hint as rendered: the hinted tile's projected face and
 *  the frame's projected stroke (null while the frame is faded out). */
export interface TableDebugHint {
  tileId: number;
  faceRect: ScreenRect | null;
  markerRect: ScreenRect | null;
}

/** The dealer chip's pose: shown, its top's height over the felt, and its projected rect (`tileRect`-style, CSS px). */
export interface TableDebugChip {
  visible: boolean;
  top: number;
  castsShadow: boolean;
  rect: ScreenRect | null;
}

export interface TableDebugSnapshot {
  now: number;
  tiles: TableDebugTile[];
  flights: number;
  hint: TableDebugHint | null;
  /** Dealer chip; null while no dealer is marked (the waiting table). */
  chip: TableDebugChip | null;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export interface TableSceneOptions {
  felt: FeltSkin;
  tileBack: TileBackSkin;
  reducedMotion: boolean;
  /** High-contrast corner indices on tile faces. */
  tileAssist?: boolean | undefined;
  /** Debug: show every face standing in rows instead of the table. */
  tileSheet?: boolean | undefined;
}

/** `SceneHost` pool shared by the waiting table and the match table. */
export const TABLE_POOL_KEY = 'table';
/**
 * Tile-back finish: rougher than the ivory body so the
 * blue / plum skin reads as its swatch colour under the bright key and
 * env instead of washing to near-white at the gradient's light end
 * (round-2: opponents' racks looked like white sticks).
 */
export const TABLE_BACK_FINISH = { roughness: 0.72 } as const;
/**
 * Back gradient range on the table (`materials.setTileBackGradient`):
 * 0.55 keeps a wall stack's light end a readable blue instead of washing
 * to near-white against the ivory bevel under the key + env, so the live
 * and dead-wall segments read as one set at two shades (round-4 #5).
 * Note the "step" the critic saw at the desktop near wall's right end is
 * the pinwheel corner, not a jog: the near wall's overhanging end runs
 * `WALL_STAGGER` past the right wall's inner face (`layout.WALL_END`)
 * and, yawed `WALL_YAW`, swings 0.36 toward the near rail, so the right
 * wall's near-end stack stands behind and inboard of it (every stack at
 * y 0.31 / 0.93) and its ivory side shows above the near wall's top face.
 */
export const TABLE_BACK_GRADIENT = 0.55;
/**
 * Dealer chip: a red lacquer disc parked in the dealer's near-left
 * corner pocket — the patch the pinwheel rivers never reach (see
 * `layout.dealerChipLocal`). At the wide presets' river scale it sits at
 * z ≈ 5.1, which keeps its near edge above the near wall's inner top
 * edge from the low phone-landscape camera, so the glyph is never
 * half-occluded; on portrait it sits in front of the near wall's heel, or
 * on the near rail beside the user's fourth meld (`layout.ownChipOnRail`).
 */
export const CHIP_RADIUS = 0.56;
export const CHIP_H = 0.22;
/**
 * Dice offsets in *world* space on the plate's far rim (the camera
 * always looks from +z, so the far rim is behind the wind glyph from
 * every preset) — clear of the glyph and the wall count.
 */
const DICE_WORLD: [number, number][] = [
  [-0.55, -1.3],
  [0.32, -1.36],
];
const DICE_SCALE = 0.8;
/** How long the gold cue pulses before settling to a steady glow. */
const PULSE_MS = 3200;
/** The longest a flight waits for the page to render the move that caused it. */
const MAX_START_WAIT_MS = 100;
/** Cue halo: draw-disc diameter (world units). */
const CUE_HALO_DRAW = 3.2;
/**
 * Cue halo, hand-row band: depth, extra width and forward shift (world
 * units). A contact glow under the standing row rather than a bar on the
 * felt behind it (round-FB4: "the golden glow behind your hand does not
 * fit in — change the effect or move it below the tiles"). The row's
 * tiles pivot about their centre by `HAND_TILT`, so their feet run from
 * z + 0.05 (back edge, on the felt) to z + 0.6 (front lip, floating
 * 0.23 above it); the band is centred 0.45 toward the camera from the
 * slot line and 0.9 deep, so it reaches from under the tiles' back edge
 * to the rail's foot (`FELT_HALF`, whose geometry hides it beyond) and
 * never onto the felt the wide cameras see *behind* the row (the
 * 0.2-unit strip past the tiles' tops). What shows is the light under
 * the feet: the sliver between the lip and the rail, the gaps between
 * tiles, and a pool at each end of the row (`CUE_HALO_HAND_PAD` past
 * the end tiles, feathered — `buildCueBandTexture`).
 */
const CUE_HALO_HAND_DEPTH = 0.9;
const CUE_HALO_HAND_PAD = 2.0;
const CUE_HALO_HAND_FRONT = 0.45;
/** Cue halo opacity at rest (pulses a little above and below it): the draw disc … */
const CUE_HALO_OPACITY = 0.78;
/** Gold of the cue glow (halo + band) and of the discard-hint frame. */
const CUE_HALO_COLOR = new Color(0xf3b74a);
const HINT_COLOR = new Color(0xe9ac3c);
/**
 * Felt scale while the portrait zoom hides the walls and rail. The
 * held hand's front row stands ~19 world units out from the plan
 * camera's centre on the tall phone (its bottom at CSS y 743 of 915),
 * so the felt's near edge — 12.2 at rest — must reach past 20 for both
 * rows to sit on cloth on every phone; 1.3× (15.9) still cut the front
 * row on the 412×915 / 360×640 phones (round-4 final critic).
 */
const ZOOM_FELT_SCALE = 2.0;
/** How far the rail sinks for the zoom: its whole height plus a margin under the felt plane. */
const RAIL_SINK = RAIL_H + 0.1;
/**
 * How far the dealer chip sinks for the zoom (`applyZoomBlend`): its
 * portrait spot is in front of the near wall's heel (`dealerChipLocal`),
 * which the plan view puts in the held hand's band — the round-6 critic
 * found it on the hand's first tile (a full 7-tile row overlapped it by
 * ~30 px). It goes down through the felt with the walls and rail on the
 * same beat and comes back with them; nothing marks the dealer while
 * the zoom lasts (the seat strip's badges carry the wind). From the rail it
 * sinks the rail's height more.
 */
const CHIP_SINK = CHIP_H + 0.1;
/**
 * Discard-hint frame (the `glow` mesh's second quad), world units: glow margin past
 * the face on each side, stroke bleed past the face edge as a fraction
 * of the face size, the hinted tile's steady lift along its up axis,
 * the frame's gap in front of the printed face, and how long the frame
 * breathes after the hint lands before holding steady (so a still
 * table idles, as the cue halo does).
 */
const HINT_PAD = 0.18;
const HINT_BLEED = 0.025;
const HINT_LIFT = 0.08;
const HINT_GAP = 0.012;
const HINT_OPACITY = 0.95;
const HINT_BREATHE_MS = 6000;
/** Outer size of the frame's stroke — what `TableDebugHint.markerRect` projects. */
const HINT_FRAME_W = TILE_W * (1 + 2 * HINT_BLEED);
const HINT_FRAME_H = TILE_H * (1 + 2 * HINT_BLEED);
const HINT_QUAD_W = TILE_W + 2 * HINT_PAD;
const HINT_QUAD_H = TILE_H + 2 * HINT_PAD;
/**
 * … and the hand band, dimmer — an underlight, not a highlight. The
 * band only ever shows under a felt-standing hand row (the wide
 * presets; the portrait hand is held, and the tray's turn chip carries
 * its state), so this is the wide presets' value: 0.55 read as two
 * faint end pools and a sliver from the 44° desktop camera (round-5
 * critic), and 0.65 with the narrow band texture gained only 8 % of
 * luminance in the feet band (round-6). 0.75 with the wider across-
 * falloff (`textures.buildCueBandTexture`) keeps the light under the
 * feet legible along the whole row without turning back into the bar
 * on the felt round-FB4 rejected: the quad still ends at the rail's foot.
 */
const CUE_HALO_BAND_OPACITY = 0.22;
/**
 * The glow atlas: the cue halo's disc, its hand-row band and the
 * discard-hint frame drawn into one canvas (`buildGlowAtlas`), so the
 * two quads render as one mesh with one material — `GLOW_GUTTER` px of
 * transparent canvas between regions keeps the mipmaps from bleeding
 * one glow into the next.
 */
const GLOW_GUTTER = 32;
/** Quad slots in the glow mesh's geometry. */
const GLOW_HALO = 0;
const GLOW_HINT = 1;
/** Canvas rect of one glow region and its UV rect (v up, canvas y down). */
interface GlowRegion {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}
/** Unit-quad corners in `PlaneGeometry` order: top-left, top-right, bottom-left, bottom-right. */
const GLOW_CORNERS: readonly [number, number][] = [
  [-0.5, 0.5],
  [0.5, 0.5],
  [-0.5, -0.5],
  [0.5, -0.5],
];
const _m = new Matrix4();
const _obj = new Object3D();
const _q = new Quaternion();
const _lift = new Vector3();
const _dragDir = new Vector3();
const _dragNormal = new Vector3();
const _dragV = new Vector3();
const _dragQ = new Quaternion();
const _settleScale = new Vector3(1, 1, 1);
const _camMove = new Matrix4();
const _camTurn = new Quaternion();
const Y_AXIS = new Vector3(0, 1, 0);
const X_AXIS = new Vector3(1, 0, 0);
const Z_AXIS = new Vector3(0, 0, 1);

/** Quaternions that bring die face `value` to +Y (opposite faces sum to 7). */
const DIE_UP: Record<number, Quaternion> = {
  2: new Quaternion(),
  5: new Quaternion().setFromAxisAngle(X_AXIS, Math.PI),
  1: new Quaternion().setFromAxisAngle(Z_AXIS, Math.PI / 2),
  6: new Quaternion().setFromAxisAngle(Z_AXIS, -Math.PI / 2),
  3: new Quaternion().setFromAxisAngle(X_AXIS, -Math.PI / 2),
  4: new Quaternion().setFromAxisAngle(X_AXIS, Math.PI / 2),
};

/** Softness of the shadow's edge, in texels. */
function shadowRadius(q: QualityProfile): number {
  return q.tier === 'low' ? 3.5 : 5.5;
}

export class TableScene {
  readonly pool: TilePool;
  readonly choreo: Choreographer;
  private readonly ctx: SceneContext;
  private lights: LightRig;
  private feltMesh: Mesh;
  private feltMat: FeltMaterial;
  /** Shadow pass of the casters that aren't tiles. */
  private readonly casterDepth = createCasterDepthMaterial();
  private railMesh: Mesh;
  private plate: Mesh;
  private plateTopMesh: Mesh;
  private plateTex: { texture: Texture; ctx: CanvasRenderingContext2D; size: number };
  private plateInfo: PlateInfo | null = null;
  private marker: Mesh;
  private markerRel: Rel | null = null;
  private markerScale = 1;
  /** Height of the surface the chip rests on: the felt, or the near rail. */
  private markerBase = 0;
  private dice: InstancedMesh;
  private diceValues: [number, number] | null = null;
  /**
   * Gold cue glow on the felt (one quad, radial canvas gradient): under
   * the drawable stack while the user has to draw, and stretched along
   * the user's hand row while a discard is due — the two "your move"
   * states, readable at a glance from every preset (the tinted next
   * tile alone was easy to miss at desktop).
   */
  private cueHaloTarget = { x: 0, z: 0, sx: 0, sz: 0, on: false, band: false };
  private cueHaloOpacity = 0;
  /**
   * One mesh for both glows (`glow`): two unit quads whose corners,
   * atlas UVs and RGBA vertex colours are rewritten in place — the cue
   * halo (disc or band region of the atlas, flat on the felt) and the
   * discard-hint frame (frame region, on the hinted tile's face). One
   * draw call, one material, one texture for what used to be two of
   * each; a faded quad collapses to a point so it costs no fill.
   */
  private glow: Mesh;
  private glowMat: MeshBasicMaterial;
  private glowPos: Float32BufferAttribute;
  private glowUv: Float32BufferAttribute;
  private glowCol: Float32BufferAttribute;
  private glowRegions: { disc: GlowRegion; band: GlowRegion; frame: GlowRegion };
  private glowBandOn = false;
  /**
   * Shadow-pass switch per tile (`materials.createTileDepthMaterial`):
   * a tile sinking through the felt leaves the casters once its top is
   * within `SHADOW_CAST_FLOOR` of the plane, before its top face ties
   * with the felt's depth and speckles it (`sinkCastsShadow`).
   */
  private shadowCastAttr: InstancedBufferAttribute;
  private readonly castsShadow = new Uint8Array(136);
  /**
   * Discard hint: a gold rounded-rect frame quad a hair in front of the
   * hinted tile's printed face, placed from the tile's pool pose every
   * `writePoses` (same quaternion, +Z offset, scaled with the tile) so
   * it is aligned by construction from every camera and rides the tile
   * through drags, re-sorts and the draw / discard springs. Replaces
   * the DOM ring the HUD used to re-project a frame late.
   */
  private hintPoseM = new Matrix4();
  private hintOpacity = 0;
  private hintPhase = 0;
  /** Breathe until this timestamp, then hold steady (see `HINT_BREATHE_MS`). */
  private hintUntil = 0;
  /** Soft shading where tiles meet the felt. */
  private contacts: ContactShadows;
  private textures: Texture[] = [];
  private geometries: BufferGeometry[] = [];
  private disposed = false;

  private tileSheet: boolean;
  private latestDiscardId: number | null = null;
  /**
   * The tile that most recently landed in a river, derived from the
   * layout diff. The engine-side `latestDiscardId` only lives for the
   * claim window (gone the instant the next seat draws), so this keeps
   * the gold cue on the newest discard through its flight and for
   * `PULSE_MS` after it lands — the still a player reads the table by.
   */
  private cueDiscardId: number | null = null;
  private drawnTileId: number | null = null;
  private hintTileId: number | null = null;
  private nextDrawId: number | null = null;
  private needsDraw = false;
  private hoverId: number | null = null;
  /** Tutorial spotlight (additive poll of `core/spotlight`): per-tile
   *  mask rebuilt when the published set's version changes. */
  private readonly spotMask = new Uint8Array(136);
  private spotSeq = -1;
  private unsubSpotlight: (() => void) | null = null;
  /** Tutorial river clip (additive publish to `core/sceneRects`): the
   *  camera matrix at the last publish, so the eight projections run
   *  only while the camera moves. */
  private readonly interiorCam = new Matrix4();
  private interiorPublished = false;
  private softKeepOutsDirty = true;
  private lift = new Float64Array(136);
  /**
   * Drag-to-reorder (`hud/HitTargets`): the tile the pointer is carrying,
   * the world point under the pointer on a view-parallel plane through
   * the tile's settled slot, and the eased lift (0 → `DRAG_LIFT`).
   */
  private dragId: number | null = null;
  private readonly dragPos = new Vector3();
  private dragLift = 0;
  /**
   * The camera pose the held hand was last placed for, and its inverse
   * (`followCamera`). Off while the hand stands on the table.
   */
  private heldOn = false;
  private readonly heldCam = new Matrix4();
  private readonly heldCamInv = new Matrix4();
  private pulseT = 0;
  /** Pulses run for a few seconds after each cue, then hold steady so a still table idles. */
  private pulseUntil = 0;
  /** Last `update()` timestamp — springs use wall-clock time, not the loop's clamped dt. */
  private lastNow = 0;
  /** The last `update` left nothing in motion, so the loop may have slept since. */
  private rested = true;
  /** When the layout last changed, until the first frame after it. */
  private syncedAt: number | null = null;
  /** River-zoom blend (0 table, 1 zoom) the felt scale and rail sink follow — see `applyZoomBlend`. */
  private zoomBlend = 0;
  private zoomTarget = 0;
  private nearWallDim = 1;
  /** Side walls' inward step the layout was built with (`SyncInput.sideWallIn`). */
  private sideWallIn = 0;
  private lastLayout: Layout | null = null;
  /** The last state laid out, its hidden tiles as `settleHiddenTiles` numbered them. */
  private lastView: TableView | null = null;
  private lastWaiting = false;
  private posesDirty = true;
  private pendingTransformsDirty = true;
  private lastTransformsDirty = true;
  private wasLive = false;
  private cueHaloDirty = true;
  private readonly glowCollapsed = [false, false];
  /** Stable disposer for `SceneContext.onDestroy` while parked. */
  readonly destroyHook = (): void => this.dispose();

  constructor(ctx: SceneContext, opts: TableSceneOptions) {
    this.ctx = ctx;
    this.tileSheet = opts.tileSheet ?? false;
    const { scene, renderer, quality } = ctx;
    this.choreo = new Choreographer({ reducedMotion: opts.reducedMotion });

    // Lights — one shadow-casting key, refreshed only when tiles move.
    this.lights = this.setupLights(quality);

    // Felt.
    const fc = feltColors(opts.felt);
    const feltNormal = buildFeltNormalMap(256, quality.tier === 'low' ? 0.75 : 1);
    const feltShade = buildFeltShadeMap();
    this.textures.push(feltNormal, feltShade);
    this.feltMat = createFeltMaterial({ shade: feltShade, weave: feltNormal });
    this.feltMat.color.copy(fc.top);
    setFeltSheen(this.feltMat, fc.top);
    setFeltShadow(this.feltMat, quality.tier);
    const feltGeo = new PlaneGeometry((FELT_HALF + 0.3) * 2, (FELT_HALF + 0.3) * 2);
    this.geometries.push(feltGeo);
    this.feltMesh = new Mesh(feltGeo, this.feltMat);
    this.feltMesh.rotation.x = -Math.PI / 2;
    this.feltMesh.receiveShadow = true;
    // Last of the solid things: the tiles hide much of it, and what they hide
    // is then never shaded.
    this.feltMesh.renderOrder = 1;
    this.feltMesh.name = 'felt';
    // The shadow pass has made or replaced its map by now.
    this.feltMesh.onBeforeRender = () => aimFeltShadow(this.feltMat, this.lights.key);
    scene.add(this.feltMesh);

    // Rail — one mitred ring (`rail.ts`): four swept profiles whose ends
    // meet on the 45° diagonals, so the corners have no overlapping
    // slabs to z-fight or rounded ends showing through the neighbour.
    const wood = buildWoodMap();
    wood.repeat.set(4, 1);
    wood.anisotropy = Math.max(
      1,
      Math.min(renderer.capabilities.getMaxAnisotropy(), quality.tier === 'low' ? 2 : 8),
    );
    this.textures.push(wood);
    const railMat = createRailMaterial(wood);
    const railGeo = buildRailGeometry();
    this.geometries.push(railGeo);
    this.railMesh = new Mesh(railGeo, railMat);
    this.railMesh.castShadow = false;
    this.railMesh.receiveShadow = true;
    this.railMesh.name = 'rail';
    scene.add(this.railMesh);

    // Centre plate — dark jade lacquer disc + a flat canvas-textured top.
    // The top is a CircleGeometry lying in the XZ plane (not the cylinder's
    // cap, whose UVs run u↔z / v↔x and rotate the glyph) so the canvas
    // reads upright from the user's seat.
    this.plateTex = buildPlateTexture(512);
    this.textures.push(this.plateTex.texture);
    const plateGeo = new CylinderGeometry(
      CENTRE_PLATE_RADIUS,
      CENTRE_PLATE_RADIUS * 0.97,
      0.14,
      48,
    );
    this.geometries.push(plateGeo);
    const lacquer = new MeshPhysicalMaterial({
      color: 0x0f221b,
      roughness: 0.32,
      clearcoat: 0.65,
      clearcoatRoughness: 0.18,
    });
    this.plate = new Mesh(plateGeo, lacquer);
    this.plate.position.y = 0.07;
    this.plate.castShadow = true;
    this.plate.customDepthMaterial = this.casterDepth;
    this.plate.receiveShadow = true;
    this.plate.name = 'plate';
    scene.add(this.plate);
    const topGeo = new CircleGeometry(CENTRE_PLATE_RADIUS * 0.985, 48);
    this.geometries.push(topGeo);
    const plateTop = new MeshPhysicalMaterial({
      map: this.plateTex.texture,
      roughness: 0.26,
      clearcoat: 0.75,
      clearcoatRoughness: 0.16,
    });
    this.plateTopMesh = new Mesh(topGeo, plateTop);
    this.plateTopMesh.rotation.x = -Math.PI / 2;
    this.plateTopMesh.position.y = 0.14 + 0.002;
    this.plateTopMesh.receiveShadow = true;
    this.plateTopMesh.name = 'plate-top';
    scene.add(this.plateTopMesh);

    // Dealer chip — a vermilion lacquer seal with a porcelain 莊 on top.
    // One merged geometry (open cylinder side + flat top disc) under a
    // single textured material, so it stays one draw call; the side's
    // UVs collapse onto the texture's plain lacquer corner.
    const markerTex = buildDealerMarkerTexture();
    this.textures.push(markerTex);
    const markerGeo = buildChipGeometry(CHIP_RADIUS, CHIP_H);
    this.geometries.push(markerGeo);
    const markerMat = new MeshPhysicalMaterial({
      map: markerTex,
      roughness: 0.28,
      clearcoat: 0.78,
      clearcoatRoughness: 0.16,
    });
    this.marker = new Mesh(markerGeo, markerMat);
    this.marker.castShadow = true;
    this.marker.customDepthMaterial = this.casterDepth;
    this.marker.receiveShadow = true;
    this.marker.name = 'dealer-marker';
    this.marker.visible = false;
    scene.add(this.marker);

    // Dice — one InstancedMesh with two instances.
    const diceTex = buildDiceTexture();
    this.textures.push(diceTex);
    const dieGeo = new RoundedBoxGeometry(0.52, 0.52, 0.52, 3, 0.075);
    remapDieUv(dieGeo);
    this.geometries.push(dieGeo);
    const dieMat = new MeshPhysicalMaterial({
      map: diceTex,
      roughness: 0.25,
      clearcoat: 0.8,
      clearcoatRoughness: 0.1,
    });
    this.dice = new InstancedMesh(dieGeo, dieMat, 2);
    this.dice.castShadow = true;
    this.dice.customDepthMaterial = this.casterDepth;
    this.dice.receiveShadow = true;
    this.dice.visible = false;
    this.dice.name = 'dice';
    scene.add(this.dice);

    // Cue glow + discard-hint frame: one mesh (see `glow`). The polygon
    // offset plus the +Z gap keep the frame clear of the face's depth;
    // the halo lies 0.015 above the felt and is unaffected by it.
    const atlas = buildGlowAtlas();
    atlas.texture.anisotropy = Math.max(1, Math.min(renderer.capabilities.getMaxAnisotropy(), 8));
    this.textures.push(atlas.texture);
    this.glowRegions = atlas.regions;
    this.glowMat = new MeshBasicMaterial({
      map: atlas.texture,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const glowGeo = new BufferGeometry();
    this.glowPos = new Float32BufferAttribute(new Float32Array(8 * 3), 3);
    this.glowUv = new Float32BufferAttribute(new Float32Array(8 * 2), 2);
    this.glowCol = new Float32BufferAttribute(new Float32Array(8 * 4), 4);
    this.glowPos.setUsage(DynamicDrawUsage);
    this.glowUv.setUsage(DynamicDrawUsage);
    this.glowCol.setUsage(DynamicDrawUsage);
    glowGeo.setAttribute('position', this.glowPos);
    glowGeo.setAttribute('uv', this.glowUv);
    glowGeo.setAttribute('color', this.glowCol);
    // Two quads, `PlaneGeometry`'s winding (corners: top-left, top-right,
    // bottom-left, bottom-right).
    glowGeo.setIndex([0, 2, 1, 2, 3, 1, 4, 6, 5, 6, 7, 5]);
    this.geometries.push(glowGeo);
    this.glow = new Mesh(glowGeo, this.glowMat);
    // The corners move every frame; no bounding volume to keep current.
    this.glow.frustumCulled = false;
    this.glow.visible = false;
    this.glow.renderOrder = 2;
    this.glow.name = 'glow';
    this.writeGlowUv(GLOW_HALO, this.glowRegions.disc);
    this.writeGlowUv(GLOW_HINT, this.glowRegions.frame);
    this.writeGlowColor(GLOW_HALO, CUE_HALO_COLOR, 0);
    this.writeGlowColor(GLOW_HINT, HINT_COLOR, 0);
    this.collapseGlow(GLOW_HALO);
    this.collapseGlow(GLOW_HINT);
    scene.add(this.glow);
    this.unsubSpotlight = subscribeSpotlightTiles(() => this.ctx.loop.requestRender());

    // Tiles. River glyphs are minified 3–4× and seen at 30–45° on the
    // wide presets, so the atlas takes the strongest anisotropy the GPU
    // offers (mid / high tiers; low keeps the profile's value) — the
    // shader also biases the mip pick a little sharper.
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    this.pool = new TilePool(opts.tileBack, {
      anisotropy: Math.max(1, Math.min(maxAniso, quality.tier === 'low' ? quality.anisotropy : 16)),
      atlasScale: quality.tier === 'high' ? 1.25 : 1,
      tileAssist: opts.tileAssist,
    });
    setTileBackFinish(this.pool.material, TABLE_BACK_FINISH);
    setTileBackGradient(this.pool.material, TABLE_BACK_GRADIENT);
    // Shadow pass with the per-tile cast switch (see `shadowCastAttr`).
    this.shadowCastAttr = new InstancedBufferAttribute(new Float32Array(136).fill(1), 1);
    this.shadowCastAttr.setUsage(DynamicDrawUsage);
    this.pool.mesh.geometry.setAttribute('aShadowCast', this.shadowCastAttr);
    this.pool.mesh.customDepthMaterial = createTileDepthMaterial();
    this.castsShadow.fill(1);
    setTileFeltBounce(this.pool.material, opts.felt);
    // First, for the same reason.
    this.pool.mesh.renderOrder = -1;
    scene.add(this.pool.mesh);
    this.contacts = new ContactShadows(136);
    scene.add(this.contacts.mesh);

    if (this.tileSheet) {
      // Debug sheet: bare felt, no plate under the rows.
      this.plate.visible = false;
      this.plateTopMesh.visible = false;
      const layout = tileSheetLayout();
      this.lastLayout = layout;
      this.choreo.setLayout(layout, null, 0, 0, { snap: true });
      this.writePoses(performance.now());
    }
  }

  /**
   * Return a parked scene to its just-built state for a new host: no
   * layout, no cues, chip / dice hidden, plate blank, skins current.
   * Meshes, materials (compiled programs) and textures are untouched —
   * that is the point of parking (see `acquireTableScene`).
   */
  reset(opts: TableSceneOptions): void {
    this.choreo.reset();
    this.choreo.reducedMotion = opts.reducedMotion;
    this.lastLayout = null;
    this.lastView = null;
    this.latestDiscardId = null;
    this.cueDiscardId = null;
    this.drawnTileId = null;
    this.hintTileId = null;
    this.nextDrawId = null;
    this.needsDraw = false;
    this.hoverId = null;
    this.lift.fill(0);
    this.dragId = null;
    this.dragLift = 0;
    this.heldOn = false;
    this.pulseT = 0;
    this.pulseUntil = 0;
    this.lastNow = 0;
    this.rested = true;
    this.syncedAt = null;
    this.nearWallDim = 1;
    this.sideWallIn = 0;
    this.plateInfo = null;
    this.marker.visible = false;
    this.markerRel = null;
    this.markerScale = 1;
    this.markerBase = 0;
    this.zoomTarget = 0;
    this.applyZoomBlend(0);
    this.interiorPublished = false;
    this.interiorCam.identity();
    this.softKeepOutsDirty = true;
    this.cueHaloOpacity = 0;
    this.cueHaloTarget = { x: 0, z: 0, sx: 0, sz: 0, on: false, band: false };
    this.cueHaloDirty = true;
    this.hintOpacity = 0;
    this.posesDirty = true;
    this.pendingTransformsDirty = true;
    this.lastTransformsDirty = true;
    this.wasLive = false;
    this.glowCollapsed.fill(false);
    this.writeGlowColor(GLOW_HALO, CUE_HALO_COLOR, 0);
    this.writeGlowColor(GLOW_HINT, HINT_COLOR, 0);
    this.collapseGlow(GLOW_HALO);
    this.collapseGlow(GLOW_HINT);
    this.glow.visible = false;
    this.hintPhase = 0;
    this.hintUntil = 0;
    this.lastWaiting = false;
    this.dice.visible = false;
    this.diceValues = null;
    this.pool.hideAll();
    this.pool.commit();
    for (let id = 0; id < 136; id++) this.contacts.hide(id);
    this.contacts.commit();
    this.setSkins(opts.felt, opts.tileBack);
    this.setFaceAssist(opts.tileAssist ?? false);
    this.ctx.renderer.shadowMap.autoUpdate = false;
    this.ctx.renderer.shadowMap.needsUpdate = true;
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  get isTileSheet(): boolean {
    return this.tileSheet;
  }

  /** Whether the most recent `update()` changed any tile or table geometry (excluding glow/highlight breaths). */
  get transformsDirty(): boolean {
    return this.lastTransformsDirty;
  }

  private setupLights(q: QualityProfile): LightRig {
    const lights = buildLights(this.ctx.scene, this.ctx.renderer, q, {
      shadowExtent: 14.5,
      keyColor: 0xfff0d6,
      skyColor: 0xd6e4f7,
      groundColor: 0x455c50,
    });
    const hasEnv = q.envReflections;
    lights.key.position.set(6, 21, 8);
    lights.key.intensity = hasEnv ? 2.05 : 2.1;
    lights.hemi.intensity = hasEnv ? 1.0 : 1.05;
    lights.ambient.intensity = hasEnv ? 0.34 : 0.42;
    if (lights.key.castShadow) {
      lights.key.shadow.camera.near = 4;
      lights.key.shadow.camera.far = 50;
      lights.key.shadow.bias = -0.0005;
      lights.key.shadow.normalBias = 0.025;
      lights.key.shadow.radius = shadowRadius(q);
      lights.key.shadow.camera.updateProjectionMatrix();
    }
    this.ctx.renderer.shadowMap.autoUpdate = false;
    this.ctx.renderer.shadowMap.needsUpdate = true;
    return lights;
  }

  setQuality(q: QualityProfile): void {
    setFeltShadow(this.feltMat, q.tier);
    const { shadow } = this.lights.key;
    if (q.shadowMapSize > 0 && q.envReflections === (this.lights.env !== null)) {
      // Only the shadow map changes size. New lights would compile every
      // material again.
      shadow.mapSize.set(q.shadowMapSize, q.shadowMapSize);
      shadow.radius = shadowRadius(q);
      shadow.map?.dispose();
      shadow.map = null;
      this.ctx.renderer.shadowMap.needsUpdate = true;
      return;
    }
    this.lights.dispose();
    this.lights = this.setupLights(q);
  }

  /** Live skin change — re-tint, no rebuild. */
  setSkins(felt: FeltSkin, tileBack: TileBackSkin): void {
    const { top } = feltColors(felt);
    this.feltMat.color.copy(top);
    setFeltSheen(this.feltMat, top);
    this.pool.setBackSkin(tileBack);
    setTileFeltBounce(this.pool.material, felt);
    this.ctx.loop.requestRender();
  }

  /** Live tile-assist atlas swap — uniform update, no rebuild. */
  setFaceAssist(tileAssist: boolean): void {
    this.pool.setFaceAssist(tileAssist);
    this.ctx.loop.requestRender();
  }

  setHover(id: number | null): void {
    if (this.hoverId === id) return;
    this.hoverId = id;
    this.posesDirty = true;
    this.pendingTransformsDirty = true;
    this.ctx.loop.requestRender();
  }

  /**
   * Drag-to-reorder feedback (additive). While `id` is set the instance
   * follows the pointer instead of its slot: `screenX` / `screenY` are
   * canvas CSS px, unprojected onto the view-parallel plane through the
   * tile's settled slot so the tile stays at hand depth on every preset
   * (table-standing rows and the camera-facing held hand alike), then
   * raised by `DRAG_LIFT` along its own up axis with a slight extra lean.
   * The other tiles keep re-flowing through the choreographer's springs
   * as the store order changes. `null` ends the drag: the carried tile's
   * motion state is seeded from where it was let go so it springs into
   * its slot (snaps under reduced motion).
   */
  setDraggedTile(id: number | null, screenX = 0, screenY = 0): void {
    const prev = this.dragId;
    if (id === null) {
      if (prev === null) return;
      const t = this.choreo.tiles[prev];
      // Only a tile with a spring target can carry on from the drop pose;
      // anything else (mid-flight, reduced motion) snaps to its own motion.
      if (t?.target && !this.choreo.reducedMotion && t.slot?.zone === 'hand' && !t.flight) {
        this.dragPose(t, this.dragPos, _m);
        _m.decompose(t.pos, t.quat, _lift);
      }
      this.dragId = null;
      this.dragLift = 0;
      this.posesDirty = true;
      this.pendingTransformsDirty = true;
      this.requestFullFrame();
      return;
    }
    const t = this.choreo.tiles[id];
    if (!t?.visible) return;
    if (prev !== id) {
      this.dragId = id;
      this.dragLift = this.choreo.reducedMotion ? DRAG_LIFT : 0;
    }
    const cam = this.ctx.rig.camera;
    cam.updateMatrixWorld();
    const anchor = t.target?.pos ?? t.pos;
    _dragDir.set(
      (screenX / Math.max(1, this.ctx.size.width)) * 2 - 1,
      -(screenY / Math.max(1, this.ctx.size.height)) * 2 + 1,
      0.5,
    );
    _dragDir.unproject(cam).sub(cam.position).normalize();
    cam.getWorldDirection(_dragNormal);
    const denom = _dragDir.dot(_dragNormal);
    if (Math.abs(denom) < 1e-6) return;
    const dist = _lift.copy(anchor).sub(cam.position).dot(_dragNormal) / denom;
    this.dragPos.copy(cam.position).addScaledVector(_dragDir, Math.max(0, dist));
    this.posesDirty = true;
    this.pendingTransformsDirty = true;
    this.requestFullFrame();
  }

  /** Whether `id` is the tile a drag is carrying. */
  get draggedTileId(): number | null {
    return this.dragId;
  }

  /** Pose of the carried tile: `at` lifted along its up axis, leaning back a shade. */
  private dragPose(t: TileMotionState, at: Vector3, out: Matrix4): Matrix4 {
    const quat = t.target?.quat ?? t.quat;
    _dragQ.setFromAxisAngle(X_AXIS, -DRAG_TILT).premultiply(quat);
    _lift.set(0, 1, 0).applyQuaternion(quat).multiplyScalar(this.dragLift);
    _dragV.copy(at).add(_lift);
    _settleScale.setScalar(t.slot?.scale ?? 1);
    return out.compose(_dragV, _dragQ, _settleScale);
  }

  /**
   * Request a render with a shadow-map refresh for moving casters or
   * lights. Camera-only or non-moving highlight changes skip the shadow
   * pass; `PerfMonitor.peakDrawCalls` / `peakTriangles` record the
   * full-frame high-water mark for budget checks.
   */
  private requestFullFrame(): void {
    this.ctx.renderer.shadowMap.needsUpdate = true;
    this.ctx.loop.requestRender();
  }

  /**
   * Keep the held hand still on screen while the camera moves: whatever
   * the camera did since the last call, the hand, its springs and a tile
   * being dragged do too. Returns true when it moved something; a camera
   * at rest costs one matrix comparison.
   */
  private followCamera(): boolean {
    if (!this.heldOn) return false;
    const cam = this.ctx.rig.camera;
    cam.updateMatrixWorld();
    if (cam.matrixWorld.equals(this.heldCam)) return false;
    _camMove.multiplyMatrices(cam.matrixWorld, this.heldCamInv);
    _camTurn.setFromRotationMatrix(_camMove);
    this.choreo.moveHeld(_camMove, _camTurn);
    if (this.dragId !== null && isHeldSlot(this.choreo.tiles[this.dragId]?.slot ?? null))
      this.dragPos.applyMatrix4(_camMove);
    this.heldCam.copy(cam.matrixWorld);
    this.heldCamInv.copy(cam.matrixWorld).invert();
    return true;
  }

  /**
   * `SyncInput.heldHand` is built for the preset the camera is heading to.
   * Move its slots to the same place before the camera as it stands now;
   * `followCamera` takes them the rest of the way.
   */
  private placeHeldHand(layout: Layout): void {
    const cam = this.ctx.rig.camera;
    cam.updateMatrixWorld();
    this.heldOn = true;
    this.heldCam.copy(cam.matrixWorld);
    this.heldCamInv.copy(cam.matrixWorld).invert();
    const goal = this.ctx.rig.goalCamera();
    if (goal.matrixWorld.equals(cam.matrixWorld)) return;
    _camMove.multiplyMatrices(cam.matrixWorld, goal.matrixWorldInverse);
    _camTurn.setFromRotationMatrix(_camMove);
    layout.forEach((slot, id) => {
      if (!slot?.quat || !isHeldSlot(slot)) return;
      _lift.set(slot.x, slot.y, slot.z).applyMatrix4(_camMove);
      _q.fromArray(slot.quat).premultiply(_camTurn).normalize();
      layout[id] = {
        ...slot,
        x: _lift.x,
        y: _lift.y,
        z: _lift.z,
        quat: [_q.x, _q.y, _q.z, _q.w],
      };
    });
  }

  /** Project a `GameState` into the scene. Call on every store change. */
  sync(input: SyncInput, now: number): void {
    if (this.tileSheet) return;
    const { me } = input;
    const reveal = input.state.phase === 'resolved' || input.revealAll === true;
    const shownHands = SEATS.filter((s) => (s === me ? input.concealOwn !== true : reveal));
    const { state, swaps } = settleHiddenTiles(this.lastView, { state: input.state, shownHands });
    this.lastView = { state, shownHands };
    const layout = computeLayout(state, me, {
      sortMode: input.sortMode,
      manualOrder: input.manualOrder,
      drawnTileId: input.drawnTileId,
      reveal,
      heldHand: input.heldHand ?? null,
      riverScale: input.riverScale ?? 1,
      hideWalls: input.hideWalls,
      heldMeldsShelf: input.heldMeldsShelf,
      zoomBlock: input.zoomBlock,
      concealOwn: input.concealOwn,
      sideSeatOut: input.sideSeatOut,
      farSeatOut: input.farSeatOut,
      sideMeldsNear: input.sideMeldsNear,
      rows: input.rows,
      sideWallIn: input.sideWallIn,
      leftMeldGap: input.leftMeldGap,
      sideSeamCamera: input.sideSeamCamera,
      sideSeamFelt: input.sideSeamFelt,
      sideMeldScale: input.sideMeldScale,
      farMeldsOnRail: input.farMeldsOnRail,
      hideSideSeats: input.hideSideSeats,
      waitingWalls: input.waiting,
      ownMeldsStanding: input.ownMeldsStanding,
    });
    this.followCamera();
    if (input.heldHand) this.placeHeldHand(layout);
    else this.heldOn = false;
    const prevLayout = this.lastLayout;
    this.lastLayout = layout;
    const waiting = input.waiting === true;
    const snap = input.snap ?? waiting;
    this.lastWaiting = waiting;
    this.syncedAt ??= now;
    this.choreo.setLayout(layout, state, me, now, {
      shuffling: input.shuffling,
      snap,
      swaps,
    });
    // Newest discard: a tile whose zone just became `discard`. A claimed
    // (or otherwise moved) cue tile drops the cue.
    if (prevLayout) {
      for (let id = 0; id < 136; id++) {
        if (layout[id]?.zone === 'discard' && prevLayout[id]?.zone !== 'discard') {
          this.cueDiscardId = id;
          this.pulseUntil = now + PULSE_MS;
        }
      }
    }
    if (this.cueDiscardId !== null && layout[this.cueDiscardId]?.zone !== 'discard') {
      this.cueDiscardId = null;
    }
    if (input.latestDiscardId !== this.latestDiscardId || input.needsDraw !== this.needsDraw) {
      this.pulseUntil = now + PULSE_MS;
    }
    this.latestDiscardId = input.latestDiscardId;
    this.drawnTileId = input.drawnTileId;
    if (input.hintTileId !== this.hintTileId) {
      this.hintTileId = input.hintTileId;
      this.hintUntil = now + HINT_BREATHE_MS;
    }
    this.needsDraw = input.needsDraw;
    this.nearWallDim = input.nearWallDim ?? 1;
    if ((input.sideWallIn ?? 0) !== this.sideWallIn) {
      this.sideWallIn = input.sideWallIn ?? 0;
      this.interiorPublished = false;
    }
    const next = state.wall[state.wall.length - 1];
    this.nextDrawId = next
      ? (layout.findIndex((s) => s?.zone === 'wall' && s.index === 0) ?? null)
      : null;
    if (this.nextDrawId === -1) this.nextDrawId = null;
    this.syncCueHalo(layout, input.canDiscard === true);

    // Face cells: concealed opponents show the back on the printed side.
    for (let id = 0; id < 136; id++) {
      const slot = layout[id];
      if (!slot) continue;
      if (slot.back && slot.zone !== 'wall' && slot.zone !== 'deadWall') this.pool.showBack(id);
      else this.pool.showFace(id);
    }

    // Centre plate + marker + dice. No dealer exists before the opening
    // roll, so the waiting table shows neither chip nor dice.
    this.updatePlate(
      state.prevailingWind,
      waiting ? null : state.wall.length,
      state.deadWall.length > 0 ? input.deadText : undefined,
    );
    const rel = relOf(state.dealer, me);
    const riverScale = input.riverScale ?? 1;
    const markerBase = ownChipOnRail(state, me, !!input.heldHand) ? RAIL_TOP : 0;
    if (waiting) {
      this.marker.visible = false;
      this.markerRel = null;
    } else if (
      rel !== this.markerRel ||
      riverScale !== this.markerScale ||
      markerBase !== this.markerBase
    ) {
      this.markerRel = rel;
      this.markerScale = riverScale;
      this.markerBase = markerBase;
      // Parked in the dealer's near-left corner, glyph facing the dealer
      // (`dealerChipLocal`: beside the arm's end on the wide presets, in
      // front of the near wall's heel on portrait), or on the near rail
      // where the user's fourth meld would cover that. `applyZoomBlend`
      // below sets its height.
      const [lx, lz] = markerBase > 0 ? CHIP_RAIL_SPOT : dealerChipLocal(riverScale, CHIP_RADIUS);
      const [mx, mz] = toWorld(rel, lx, lz);
      this.marker.position.set(mx, markerBase + CHIP_H / 2, mz);
      this.marker.quaternion.setFromAxisAngle(Y_AXIS, (rel * Math.PI) / 2);
    }
    const rolls = waiting ? undefined : state.openingRolls;
    const pair = rolls
      ? (rolls.dice[state.dealer] ?? Object.values(rolls.dice).find((d) => d !== undefined))
      : undefined;
    if (
      pair &&
      (this.diceValues === null || pair[0] !== this.diceValues[0] || pair[1] !== this.diceValues[1])
    ) {
      this.diceValues = [pair[0], pair[1]];
      this.placeDice(pair[0], pair[1]);
    } else if (!pair && this.dice.visible) {
      this.dice.visible = false;
      this.diceValues = null;
    }
    // Portrait river zoom lays out no wall (`hideWalls`); the rail goes
    // with it. From the 84° plan view the near rail projected between
    // the held hand's two rows, so the back row read as lying on the
    // felt and the front row as off the table (round-4 critic). The
    // felt grows past its edge so both held rows sit on cloth: from the
    // plan view its edge otherwise crossed between the rows the way the
    // rail did. Both blend in `update` (`applyZoomBlend`) on the beat the
    // walls take to sink through the felt, rather than switching.
    this.zoomTarget = input.hideWalls === true ? 1 : 0;
    // The chip's visibility follows the blend (re-applied here so a chip
    // that just appeared, or moved seats, takes the current blend).
    this.applyZoomBlend(this.choreo.reducedMotion || snap ? this.zoomTarget : this.zoomBlend);
    this.posesDirty = true;
    this.pendingTransformsDirty = true;
    this.softKeepOutsDirty = true;
    this.requestFullFrame();
  }

  /**
   * Felt scale 1 → `ZOOM_FELT_SCALE`, the rail sunk under the felt plane
   * (its top ends `RAIL_SINK − RAIL_H` below it) and the dealer chip
   * `CHIP_SINK` under it at blend 1; both are only culled once fully
   * under, and the chip stops casting once its top is within
   * `SHADOW_CAST_FLOOR` of the felt (the same rule as a sinking tile).
   */
  private applyZoomBlend(blend: number): void {
    this.zoomBlend = blend;
    this.feltMesh.scale.setScalar(1 + (ZOOM_FELT_SCALE - 1) * blend);
    this.railMesh.position.y = blend === 0 ? 0 : -RAIL_SINK * blend;
    this.railMesh.visible = blend < 1;
    this.marker.position.y = this.markerBase + CHIP_H / 2 - (this.markerBase + CHIP_SINK) * blend;
    this.marker.visible = this.markerRel !== null && blend < 1;
    this.marker.castShadow = this.marker.position.y + CHIP_H / 2 > SHADOW_CAST_FLOOR;
  }

  /**
   * Aim the cue glow: a disc under the drawable stack while the user
   * has to draw, else a band along the user's hand row (its felt-
   * standing slots — the held portrait hand has no felt under it and
   * the tray's turn chip carries that state) while a discard is due;
   * otherwise fade out. Position + size are set here, opacity eases in
   * `update()`.
   */
  private syncCueHalo(layout: Layout, canDiscard: boolean): void {
    this.cueHaloDirty = true;
    const t = this.cueHaloTarget;
    const draw = this.needsDraw && this.nextDrawId !== null ? layout[this.nextDrawId] : null;
    if (draw) {
      t.x = draw.x;
      t.z = draw.z;
      t.sx = CUE_HALO_DRAW;
      t.sz = CUE_HALO_DRAW;
      t.on = true;
      t.band = false;
      return;
    }
    if (canDiscard) {
      let minX = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let z = 0;
      let n = 0;
      for (const slot of layout) {
        if (!slot || slot.zone !== 'hand' || slot.quat !== undefined) continue;
        minX = Math.min(minX, slot.x);
        maxX = Math.max(maxX, slot.x);
        z += slot.z;
        n++;
      }
      if (n > 0) {
        t.x = (minX + maxX) / 2;
        // Centred under the tiles' feet, toward the camera (see the
        // constants): light from under the row, not a bar behind it.
        t.z = z / n + CUE_HALO_HAND_FRONT;
        t.sx = maxX - minX + TILE_W + CUE_HALO_HAND_PAD;
        t.sz = CUE_HALO_HAND_DEPTH;
        t.on = true;
        t.band = true;
        return;
      }
    }
    t.on = false;
  }

  private updatePlate(
    prevailingWind: Wind,
    wallCount: number | null,
    deadText: string | undefined,
  ): void {
    const hideCounts = this.ctx.size.width < this.ctx.size.height;
    const p = this.plateInfo;
    if (
      p?.prevailingWind === prevailingWind &&
      p.wallCount === wallCount &&
      p.deadText === deadText &&
      p.hideCounts === hideCounts
    )
      return;
    this.plateInfo = { prevailingWind, wallCount, deadText, hideCounts };
    drawPlate(this.plateTex.ctx, this.plateTex.size, this.plateInfo);
    this.plateTex.texture.needsUpdate = true;
  }

  private placeDice(a: number, b: number): void {
    // Two small dice resting on the plate's far rim.
    [a, b].forEach((value, i) => {
      const [x, z] = DICE_WORLD[i]!;
      _obj.position.set(x, 0.14 + 0.26 * DICE_SCALE, z);
      const up = DIE_UP[value] ?? DIE_UP[2]!;
      _q.setFromAxisAngle(Y_AXIS, i === 0 ? 0.35 : -0.6);
      _obj.quaternion.copy(_q).multiply(up);
      _obj.scale.setScalar(DICE_SCALE);
      _obj.updateMatrix();
      this.dice.setMatrixAt(i, _obj.matrix);
    });
    this.dice.instanceMatrix.needsUpdate = true;
    this.dice.visible = true;
  }

  /** Finish the camera's and every tile's motion now, as if it had played out. */
  settle(now: number): void {
    this.ctx.rig.snap(this.ctx.rig.goalPreset);
    // Held tiles land before the camera where it stops.
    this.followCamera();
    this.choreo.settle();
    this.pulseUntil = 0;
    this.hintUntil = 0;
    this.wasLive = true;
    this.rested = false;
    this.syncedAt = null;
    // The longest step `update` takes completes every remaining ease.
    this.lastNow = now - 500;
    this.update(0.5, now);
    // A covered canvas has no place on the page: publish again once it shows.
    this.interiorPublished = false;
    this.softKeepOutsDirty = true;
  }

  /** Per-frame: advance motion, write poses. Returns true while animating,
   *  'calm' while only a cue breathes. */
  update(_dt: number, now: number): boolean | 'calm' {
    // The loop clamps dt to 0.1 s so a returning tab doesn't teleport;
    // our springs are exponential smoothers (stable for any step), so
    // use the real elapsed time — at a software rasteriser's 2–3 fps a
    // slide still completes in wall-clock time instead of 4× slower.
    // After a rest the time since the last frame is not time in motion: a
    // slide that took it all at once would be over before it showed.
    const dt = this.rested ? _dt : Math.min(0.5, Math.max(0, (now - this.lastNow) / 1000));
    this.lastNow = now;
    if (this.syncedAt !== null) {
      const wait = Math.min(MAX_START_WAIT_MS, now - this.syncedAt);
      if (wait > 0) this.choreo.postpone(this.syncedAt, wait);
      this.syncedAt = null;
    }
    // The rig has taken this frame's step already (`SceneHost` runs it first).
    const carried = this.followCamera();
    const choreoLive = this.choreo.update(dt, now);
    let live = choreoLive;
    // A glow that breathes: in motion, but slowly.
    let calm = false;
    let shadowDirty = false;
    let transformsDirty = this.pendingTransformsDirty;
    this.pendingTransformsDirty = false;
    if (carried) {
      // The held hand casts no shadow, so the shadow map stays as it is.
      this.posesDirty = true;
      transformsDirty = true;
    }
    if (choreoLive || this.wasLive) {
      live = true;
      this.posesDirty = true;
      transformsDirty = true;
      shadowDirty = true;
      this.softKeepOutsDirty = true;
    }
    this.wasLive = choreoLive;
    // Zoom blend: the rail sinks under the spreading felt while the
    // walls sink through it (`choreography` `vanish`, ~0.36 s).
    if (this.zoomBlend !== this.zoomTarget) {
      const k = this.choreo.reducedMotion ? 1 : Math.min(1, dt * 8);
      let next = this.zoomBlend + (this.zoomTarget - this.zoomBlend) * k;
      if (Math.abs(next - this.zoomTarget) < 0.004) next = this.zoomTarget;
      this.applyZoomBlend(next);
      live = true;
      transformsDirty = true;
      shadowDirty = true;
      this.softKeepOutsDirty = true;
    }
    const pulsing =
      !this.choreo.reducedMotion &&
      now < this.pulseUntil &&
      (this.latestDiscardId !== null ||
        this.cueDiscardId !== null ||
        (this.needsDraw && this.nextDrawId !== null));
    if (pulsing) {
      this.pulseT += dt;
      calm = true;
      this.posesDirty = true;
      // The cue tile bobs by a few hundredths: its shadow can stay.
      if (this.needsDraw && this.nextDrawId !== null) transformsDirty = true;
    } else if (this.pulseT !== 0) {
      // Settle on the pulse's mid-point so the glow doesn't jump.
      this.pulseT = 0;
      live = true;
      this.posesDirty = true;
      if (this.needsDraw && this.nextDrawId !== null) {
        shadowDirty = true;
        transformsDirty = true;
      }
    }
    // Drag lift eases in (the release springs through the choreographer).
    if (this.dragId !== null && this.dragLift < DRAG_LIFT) {
      this.dragLift = Math.min(
        DRAG_LIFT,
        this.dragLift + (DRAG_LIFT - this.dragLift) * Math.min(1, dt * 18),
      );
      if (DRAG_LIFT - this.dragLift < 0.002) this.dragLift = DRAG_LIFT;
      live = true;
      this.posesDirty = true;
      transformsDirty = true;
      shadowDirty = true;
    }
    // Hover lift eases in/out; the hinted tile holds a small steady lift.
    for (let id = 0; id < 136; id++) {
      const target = (id === this.hoverId ? 0.14 : 0) + (id === this.hintTileId ? HINT_LIFT : 0);
      const cur = this.lift[id]!;
      if (Math.abs(cur - target) > 0.001) {
        this.lift[id] = cur + (target - cur) * Math.min(1, dt * 14);
        live = true;
        this.posesDirty = true;
        transformsDirty = true;
        shadowDirty = true;
      } else if (cur !== target) {
        this.lift[id] = target;
        live = true;
        this.posesDirty = true;
        transformsDirty = true;
        shadowDirty = true;
      }
    }
    // Cue halo: ease opacity toward its target, breathe while pulsing.
    {
      const t = this.cueHaloTarget;
      const pulse = this.pulseT === 0 ? 0.6 : 0.5 + 0.5 * Math.sin(this.pulseT * 4.2);
      const rest = t.band ? CUE_HALO_BAND_OPACITY : CUE_HALO_OPACITY;
      const want = t.on ? rest * (0.82 + 0.3 * pulse) : 0;
      const cur = this.cueHaloOpacity;
      if (Math.abs(cur - want) > 0.004) {
        const k = this.choreo.reducedMotion ? 1 : Math.min(1, dt * 9);
        this.cueHaloOpacity = cur + (want - cur) * k;
        calm = true;
      } else if (cur !== want) {
        this.cueHaloOpacity = want;
        calm = true;
      }
      const shown = this.cueHaloOpacity > 0.004;
      if (t.on && shown) {
        if (this.cueHaloDirty || this.cueHaloOpacity !== cur) {
          this.cueHaloDirty = false;
          // Flat on the felt: a unit XY quad turned to lie in XZ.
          _obj.position.set(t.x, 0.015, t.z);
          _obj.quaternion.setFromAxisAngle(X_AXIS, -Math.PI / 2);
          _obj.scale.set(t.sx, t.sz, 1);
          _obj.updateMatrix();
          this.writeGlowQuad(GLOW_HALO, _obj.matrix, 1, 1);
          if (this.glowBandOn !== t.band) {
            this.glowBandOn = t.band;
            this.writeGlowUv(GLOW_HALO, t.band ? this.glowRegions.band : this.glowRegions.disc);
          }
        }
      } else if (!shown) this.collapseGlow(GLOW_HALO);
      this.writeGlowColor(GLOW_HALO, CUE_HALO_COLOR, shown ? this.cueHaloOpacity : 0);
    }
    // Discard-hint frame: ease opacity toward its target; breathe for a
    // while after the hint lands, then hold (static under reduced motion).
    {
      const on = this.hintActive();
      const breathing = on && !this.choreo.reducedMotion && now < this.hintUntil;
      if (breathing) {
        this.hintPhase += dt;
        calm = true;
      } else if (this.hintPhase !== 0) {
        this.hintPhase = 0;
        live = true;
      }
      const breathe = this.hintPhase === 0 ? 0.5 : 0.5 + 0.5 * Math.sin(this.hintPhase * 2.8);
      const want = on ? HINT_OPACITY * (0.8 + 0.2 * breathe) : 0;
      const cur = this.hintOpacity;
      if (Math.abs(cur - want) > 0.004) {
        const k = this.choreo.reducedMotion ? 1 : Math.min(1, dt * 10);
        this.hintOpacity = cur + (want - cur) * k;
        calm = true;
      } else if (cur !== want) {
        this.hintOpacity = want;
        calm = true;
      }
      const shown = this.hintOpacity > 0.004;
      if (this.hintOpacity !== cur && shown) this.posesDirty = true;
      if (!shown) this.collapseGlow(GLOW_HINT);
      this.writeGlowColor(GLOW_HINT, HINT_COLOR, shown ? this.hintOpacity : 0);
      this.glow.visible = shown || this.cueHaloOpacity > 0.004;
    }
    // Tutorial spotlight: the active lesson step publishes the tiles it
    // is about (`three/tutorial/Tutorial3D` → `core/spotlight`); they
    // breathe gold while the set is non-empty, and a change of set
    // renders one frame even when it just cleared.
    const spotIds = getSpotlightTiles();
    if (spotlightVersion() !== this.spotSeq || (spotIds.length > 0 && !this.choreo.reducedMotion)) {
      calm = true;
      this.posesDirty = true;
    }
    this.lastTransformsDirty = transformsDirty;
    if (this.posesDirty) this.writePoses(now);
    if (shadowDirty) this.ctx.renderer.shadowMap.needsUpdate = true;
    this.ctx.rig.camera.updateMatrixWorld();
    this.publishInterior();
    if (this.softKeepOutsDirty && !choreoLive) {
      this.publishSceneSoftKeepOuts();
    }
    this.rested = !live && !calm;
    return live || (calm && 'calm');
  }

  /**
   * Additive (tutorial): publish the river interior — the felt square
   * inside the four walls' visible edges — in client px through
   * `core/sceneRects`, so the discard-pool coach-mark ring is clipped
   * to it instead of the projected square's bounding box, which widens
   * with perspective onto the near wall row and the side wall columns.
   * Bounds: the side and far walls' felt contact lines (their inner
   * faces at y 0) and the near wall's inner top edge (its top face is
   * what the camera sees), sampled along each wall.
   */
  private publishInterior(): void {
    const cam = this.ctx.rig.camera;
    if (this.interiorPublished && cam.matrixWorld.equals(this.interiorCam)) return;
    this.interiorCam.copy(cam.matrixWorld);
    this.interiorPublished = true;
    const stackTop = TILE_D * 2;
    let left = Number.NEGATIVE_INFINITY;
    let right = Number.POSITIVE_INFINITY;
    let top = Number.NEGATIVE_INFINITY;
    let bottom = Number.POSITIVE_INFINITY;
    // Each wall's inner face is a yawed line (`wallInnerFaceAt`, owner's
    // frame): world t along the left / near walls is the owner's x, along
    // the right / far walls it is −x (`toLocal`).
    // The side walls step in by `sideWallIn` on landscape (`LayoutOptions.sideWallIn`).
    for (const t of [-9.5, 0, 9.5]) {
      left = Math.max(left, this.projectPoint(-(wallInnerFaceAt(t) - this.sideWallIn), 0, t).x);
      right = Math.min(right, this.projectPoint(wallInnerFaceAt(-t) - this.sideWallIn, 0, t).x);
      top = Math.max(top, this.projectPoint(t, 0, -wallInnerFaceAt(-t)).y);
      bottom = Math.min(bottom, this.projectPoint(t, stackTop, wallInnerFaceAt(t)).y);
    }
    const r = this.ctx.renderer.domElement.getBoundingClientRect();
    publishRiverInterior({
      left: r.left + left,
      top: r.top + top,
      right: r.left + right,
      bottom: r.top + bottom,
    });
    this.softKeepOutsDirty = true;
  }

  /**
   * Publish projected screen bounds of the remaining near-wall & left-wall
   * runs plus the dealer chip as secondary desktop tutorial soft keep-outs
   * so side-docked and left-column coach cards nudge clear of them when room
   * exists.
   */
  private publishSceneSoftKeepOuts(): void {
    const r = this.ctx.renderer.domElement.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;
    this.softKeepOutsDirty = false;
    const out: ScreenBounds[] = [];

    const nearWall = {
      left: Number.POSITIVE_INFINITY,
      top: Number.POSITIVE_INFINITY,
      right: Number.NEGATIVE_INFINITY,
      bottom: Number.NEGATIVE_INFINITY,
      count: 0,
    };
    const leftWall = {
      left: Number.POSITIVE_INFINITY,
      top: Number.POSITIVE_INFINITY,
      right: Number.NEGATIVE_INFINITY,
      bottom: Number.NEGATIVE_INFINITY,
      count: 0,
    };
    const padPx = 12;
    for (let id = 0; id < 136; id++) {
      const t = this.choreo.tiles[id]!;
      if (
        !t.visible ||
        t.scale <= 0.001 ||
        (t.slot?.zone !== 'wall' && t.slot?.zone !== 'deadWall')
      ) {
        continue;
      }
      // Classify by authoritative slot side (`rel`: 0 = near wall, 3 = left wall)
      // rather than |x| vs |z|, which drops pinwheel-staggered overhang stacks on
      // the near wall and misclassifies the far wall's left overhang as left wall.
      const isNear = t.slot.rel === 0;
      const isLeft = t.slot.rel === 3;
      if (!isNear && !isLeft) continue;
      const pt = this.projectPoint(t.pos.x, t.pos.y + TILE_D * 0.5, t.pos.z);
      const bucket = isNear ? nearWall : leftWall;
      bucket.left = Math.min(bucket.left, r.left + pt.x - padPx);
      bucket.right = Math.max(bucket.right, r.left + pt.x + padPx);
      bucket.top = Math.min(bucket.top, r.top + pt.y - padPx);
      bucket.bottom = Math.max(bucket.bottom, r.top + pt.y + padPx);
      bucket.count++;
    }
    if (nearWall.count > 0) {
      out.push({
        left: nearWall.left,
        top: nearWall.top,
        right: nearWall.right,
        bottom: nearWall.bottom,
      });
    }
    if (leftWall.count > 0) {
      out.push({
        left: leftWall.left,
        top: leftWall.top,
        right: leftWall.right,
        bottom: leftWall.bottom,
      });
    }
    if (this.marker.visible) {
      const chip = this.chipRect();
      if (chip && chip.width > 0 && chip.height > 0) {
        out.push({
          left: r.left + chip.left,
          top: r.top + chip.top,
          right: r.left + chip.left + chip.width,
          bottom: r.top + chip.top + chip.height,
        });
      }
    }
    publishSoftKeepOuts(out);
  }

  private writePoses(now: number): void {
    const pulse = this.pulseT === 0 ? 0.6 : 0.5 + 0.5 * Math.sin(this.pulseT * 4.2);
    const spotIds = getSpotlightTiles();
    const spotSeq = spotlightVersion();
    if (spotSeq !== this.spotSeq) {
      this.spotSeq = spotSeq;
      this.spotMask.fill(0);
      for (const id of spotIds) this.spotMask[id] = 1;
    }
    const spotLevel = spotIds.length > 0 ? spotlightPulse(now, this.choreo.reducedMotion) : 0;
    const cueId = this.latestDiscardId ?? this.cueDiscardId;
    const tiles = this.choreo.tiles;
    for (let id = 0; id < 136; id++) {
      const t = tiles[id]!;
      const p = this.pool.pose(id);
      p.visible = t.visible && t.scale > 0.001;
      if (!p.visible) {
        this.contacts.hide(id);
        continue;
      }
      p.position.copy(t.pos);
      p.position.y += t.bounceY;
      // Hover lift only applies while the tile is in the user's hand: a
      // tapped tile keeps its hover id through the discard on touch
      // (no pointerleave fires when the button unmounts), and must not
      // float once it lands in the river.
      const lift = t.slot?.zone === 'hand' ? this.lift[id]! : 0;
      if (lift !== 0) {
        // Lift along the tile's own up axis so a held (camera-facing)
        // tile rises on screen the same way a table-standing one does.
        _lift.set(0, 1, 0).applyQuaternion(t.quat).multiplyScalar(lift);
        p.position.add(_lift);
      }
      p.quaternion.copy(t.quat);
      p.scale = t.scale * (t.slot?.scale ?? 1);
      let hl = 0;
      const dragged = id === this.dragId && t.slot?.zone === 'hand';
      if (dragged) {
        // Carried tile: under the pointer, lifted, leaning back a shade.
        this.dragPose(t, this.dragPos, _m).decompose(p.position, p.quaternion, _dragV);
      }
      if (this.needsDraw && id === this.nextDrawId) {
        // Primary cue: strong gold pulse plus a small lift off the stack.
        hl = 0.85 + 0.15 * pulse;
        p.position.y += 0.16 + 0.08 * pulse;
      } else if (id === cueId) hl = 0.5 + 0.45 * pulse;
      else if (id === this.drawnTileId) hl = 0.22;
      else if (id === this.hintTileId) hl = 0.12;
      if (spotLevel > 0 && this.spotMask[id] === 1) hl = Math.max(hl, spotLevel);
      if (dragged) hl = Math.max(hl, 0.25);
      p.highlight = hl;
      if (id === this.hintTileId && this.hintOpacity > 0.004) this.placeHintFrame(p);
      const zone = t.slot?.zone;
      // Shadow pass: the held portrait hand never casts — it floats in a
      // near-camera frame, not on the table, and from the fitted river
      // zoom's nearer camera that frame lies inside the key light's
      // shadow frustum, where its two rows threw a long dark band across
      // the left river (a shadow of nothing the eye could see). A tile
      // sinking through the felt (or rising back) stops casting once its
      // top nears the plane (`sinkCastsShadow`).
      const cast = isHeldSlot(t.slot)
        ? false
        : t.flight?.kind === 'vanish' || t.flight?.kind === 'rise'
          ? sinkCastsShadow(orientedBoxTop(p.position.y, p.quaternion, p.scale))
          : true;
      const castBit = cast ? 1 : 0;
      if (this.castsShadow[id] !== castBit) {
        this.castsShadow[id] = castBit;
        (this.shadowCastAttr.array as Float32Array)[id] = castBit;
        this.shadowCastAttr.needsUpdate = true;
      }
      if (isHeldSlot(t.slot)) this.contacts.hide(id);
      else this.contacts.set(id, p.position, p.quaternion, p.scale);
      p.tint.setScalar(1);
      // Dead wall reads as a shaded segment of the same set: its backs
      // take the skin's darker shade (`uDeadBack*`, derived from the skin
      // in `materials.deadBackColors`) and nothing else — no inlay band
      // (round-4: it read as stray yellow stripes on the stacks) and no
      // positional step (see `wallSlotPosition`).
      p.backVariant = zone === 'deadWall' ? 1 : 0;
      if ((zone === 'wall' || zone === 'deadWall') && t.slot?.rel === 0 && this.nearWallDim !== 1)
        p.tint.setScalar(this.nearWallDim);
    }
    this.pool.markDirty();
    this.pool.commit();
    this.contacts.commit();
    this.posesDirty = false;
  }

  /** The hint has a tile to frame: in the user's hand, landed, visible. */
  private hintActive(): boolean {
    if (this.hintTileId === null) return false;
    const t = this.choreo.tiles[this.hintTileId];
    return t?.visible === true && t.slot?.zone === 'hand' && !t.flight;
  }

  /** Park the hint frame a hair in front of `p`'s printed (+Z) face. */
  private placeHintFrame(p: TilePose): void {
    _lift
      .set(0, 0, 1)
      .applyQuaternion(p.quaternion)
      .multiplyScalar((TILE_D / 2 + HINT_GAP) * p.scale);
    _dragV.copy(p.position).add(_lift);
    _settleScale.set(HINT_QUAD_W * p.scale, HINT_QUAD_H * p.scale, 1);
    this.hintPoseM.compose(_dragV, p.quaternion, _settleScale);
    this.writeGlowQuad(GLOW_HINT, this.hintPoseM, 1, 1);
  }

  /** Screen rect (CSS px) of the hint frame's stroke, or null while it is faded out. */
  hintMarkerRect(out?: ScreenRect): ScreenRect | null {
    if (this.hintOpacity <= 0.004 || !this.glow.visible) return null;
    // The quad is a unit plane scaled to the padded size, so the stroke's
    // extents are its fraction of the quad.
    return projectPlaneRect(
      HINT_FRAME_W / HINT_QUAD_W,
      HINT_FRAME_H / HINT_QUAD_H,
      this.hintPoseM,
      this.ctx.rig.camera,
      this.ctx.size.width,
      this.ctx.size.height,
      out,
    );
  }

  /**
   * Write quad `slot`'s corners: a `w × h` plane centred on the origin
   * of `m` (the `PlaneGeometry` corner order the index buffer expects).
   */
  private writeGlowQuad(slot: number, m: Matrix4, w: number, h: number): void {
    this.glowCollapsed[slot] = false;
    const a = this.glowPos.array as Float32Array;
    const base = slot * 4;
    GLOW_CORNERS.forEach((c, i) => {
      _lift.set(c[0] * w, c[1] * h, 0).applyMatrix4(m);
      const o = (base + i) * 3;
      a[o] = _lift.x;
      a[o + 1] = _lift.y;
      a[o + 2] = _lift.z;
    });
    this.glowPos.needsUpdate = true;
  }

  /** A faded quad collapses to a point: no fill, no depth test. */
  private collapseGlow(slot: number): void {
    if (this.glowCollapsed[slot]) return;
    this.glowCollapsed[slot] = true;
    const a = this.glowPos.array as Float32Array;
    a.fill(0, slot * 12, slot * 12 + 12);
    this.glowPos.needsUpdate = true;
  }

  private writeGlowUv(slot: number, r: GlowRegion): void {
    const a = this.glowUv.array as Float32Array;
    const base = slot * 8;
    // top-left, top-right, bottom-left, bottom-right — v up.
    a.set([r.u0, r.v1, r.u1, r.v1, r.u0, r.v0, r.u1, r.v0], base);
    this.glowUv.needsUpdate = true;
  }

  private writeGlowColor(slot: number, c: Color, alpha: number): void {
    const a = this.glowCol.array as Float32Array;
    const base = slot * 16;
    if (a[base] === c.r && a[base + 1] === c.g && a[base + 2] === c.b && a[base + 3] === alpha)
      return;
    for (let i = 0; i < 4; i++) a.set([c.r, c.g, c.b, alpha], base + i * 4);
    this.glowCol.needsUpdate = true;
  }

  /** Screen rect (CSS px) of a tile instance, or null when hidden. */
  tileRect(id: number, out?: ScreenRect): ScreenRect | null {
    const t = this.choreo.tiles[id];
    if (!t || !t.visible) return null;
    this.pool.mesh.updateMatrixWorld();
    const m = this.pool.matrixAt(id, _m);
    return projectTileRect(m, this.ctx.rig.camera, this.ctx.size.width, this.ctx.size.height, out);
  }

  /** The tile box's eight corners, world + screen (`projectTileCorners`); null when hidden. */
  tileCorners(id: number): TileCornerPoint[] | null {
    const t = this.choreo.tiles[id];
    if (!t || !t.visible) return null;
    this.pool.mesh.updateMatrixWorld();
    const m = this.pool.matrixAt(id, _m);
    return projectTileCorners(m, this.ctx.rig.camera, this.ctx.size.width, this.ctx.size.height);
  }

  /** Screen rect (CSS px) of a tile's printed face only — what the
   *  player sees as "the tile"; overlays that hug it use this instead of
   *  the box bounds. Null when hidden. */
  tileFaceRect(id: number, out?: ScreenRect): ScreenRect | null {
    const t = this.choreo.tiles[id];
    if (!t || !t.visible) return null;
    this.pool.mesh.updateMatrixWorld();
    const m = this.pool.matrixAt(id, _m);
    return projectTileFaceRect(
      m,
      this.ctx.rig.camera,
      this.ctx.size.width,
      this.ctx.size.height,
      out,
    );
  }

  /** Screen rect of the place a tile comes to rest, as the camera stands now.
   *  Leaves that pose in `_m`. */
  settledRect(id: number): ScreenRect | null {
    const t = this.choreo.tiles[id];
    if (!t?.slot) return null;
    const pose = t.target ?? (t.flight ? t.flight.to : t.visible ? t : slotPose(t.slot));
    _settleScale.setScalar(t.slot.scale ?? 1);
    _m.compose(pose.pos, pose.quat, _settleScale);
    const { width, height } = this.ctx.size;
    return projectTileRect(_m, this.ctx.rig.camera, width, height);
  }

  /** Project a hand slot through the current camera for input and the
   * destination camera for tutorial overlays that must not move mid-deal. */
  handSlotRects(
    id: number,
    goal: Camera,
  ): { live: ScreenRect | null; goal: ScreenRect | null } | null {
    const t = this.choreo.tiles[id];
    if (!t?.slot) return null;
    const live = this.settledRect(id);
    const { width, height } = this.ctx.size;
    // The held hand travels with the camera, so it is taken along to `goal`.
    if (this.heldOn && isHeldSlot(t.slot))
      _m.premultiply(this.heldCamInv).premultiply(goal.matrixWorld);
    return { live, goal: projectTileRect(_m, goal, width, height) };
  }

  /** Project an arbitrary world point to CSS px. */
  projectPoint(x: number, y: number, z: number): { x: number; y: number } {
    const v = new Vector3(x, y, z).project(this.ctx.rig.camera);
    return {
      x: (v.x * 0.5 + 0.5) * this.ctx.size.width,
      y: (-v.y * 0.5 + 0.5) * this.ctx.size.height,
    };
  }

  get nextDrawTileId(): number | null {
    return this.nextDrawId;
  }

  /** Test / debug introspection — every visible tile's pose + motion. */
  debugSnapshot(now: number): TableDebugSnapshot {
    const tiles: TableDebugTile[] = [];
    this.choreo.tiles.forEach((t, id) => {
      if (!t.visible) return;
      const p = this.pool.pose(id);
      tiles.push({
        id,
        zone: t.slot?.zone ?? null,
        back: t.slot?.back ?? false,
        x: round2(t.pos.x),
        y: round2(t.pos.y),
        z: round2(t.pos.z),
        scale: round2(t.scale),
        // Preserve the value used by sinkCastsShadow. Rounding to two
        // decimals puts values just above 0.15 on the wrong side of the cutoff.
        top: orientedBoxTop(p.position.y, p.quaternion, p.scale),
        castsShadow: this.castsShadow[id] === 1,
        flight: t.flight
          ? {
              kind: t.flight.kind,
              startsIn: Math.round(t.flight.start - now),
              ms: t.flight.duration,
            }
          : null,
      });
    });
    const hint =
      this.hintTileId === null
        ? null
        : {
            tileId: this.hintTileId,
            faceRect: this.tileFaceRect(this.hintTileId),
            markerRect: this.hintMarkerRect(),
          };
    const chip: TableDebugChip | null =
      this.markerRel === null
        ? null
        : {
            visible: this.marker.visible,
            top: this.marker.position.y + CHIP_H / 2,
            castsShadow: this.marker.castShadow,
            rect: this.marker.visible ? this.chipRect() : null,
          };
    return { now, tiles, flights: tiles.filter((t) => t.flight !== null).length, hint, chip };
  }

  /** Screen rect of the dealer chip's top disc (CSS px), from the live camera. */
  private chipRect(): ScreenRect | null {
    const cam = this.ctx.rig.camera;
    const { width, height } = this.ctx.size;
    const p = this.marker.position;
    const y = p.y + CHIP_H / 2;
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const v = new Vector3(p.x + Math.cos(a) * CHIP_RADIUS, y, p.z + Math.sin(a) * CHIP_RADIUS);
      v.project(cam);
      if (v.z > 1) return null;
      const sx = (v.x * 0.5 + 0.5) * width;
      const sy = (-v.y * 0.5 + 0.5) * height;
      minX = Math.min(minX, sx);
      maxX = Math.max(maxX, sx);
      minY = Math.min(minY, sy);
      maxY = Math.max(maxY, sy);
    }
    return { left: minX, top: minY, width: maxX - minX, height: maxY - minY };
  }

  get layout(): Layout | null {
    return this.lastLayout;
  }

  dispose(): void {
    this.unsubSpotlight?.();
    this.unsubSpotlight = null;
    publishRiverInterior(null);
    publishSoftKeepOuts([]);
    if (this.disposed) return;
    this.disposed = true;
    const { scene } = this.ctx;
    scene.remove(
      this.feltMesh,
      this.railMesh,
      this.plate,
      this.plateTopMesh,
      this.marker,
      this.glow,
      this.dice,
      this.pool.mesh,
      this.contacts.mesh,
    );
    this.contacts.dispose();
    this.lights.dispose();
    this.pool.dispose();
    for (const g of this.geometries) g.dispose();
    for (const t of this.textures) t.dispose();
    this.feltMat.dispose();
    (this.railMesh.material as MeshPhysicalMaterial).dispose();
    (this.plate.material as MeshPhysicalMaterial).dispose();
    (this.plateTopMesh.material as MeshPhysicalMaterial).dispose();
    (this.marker.material as MeshPhysicalMaterial).dispose();
    this.glowMat.dispose();
    this.pool.mesh.customDepthMaterial?.dispose();
    this.casterDepth.dispose();
    (this.dice.material as MeshPhysicalMaterial).dispose();
    this.dice.dispose();
    this.ctx.renderer.shadowMap.autoUpdate = true;
  }
}

/**
 * The glow atlas (see `TableScene.glow`): the cue halo's disc and band
 * and the discard-hint frame, each drawn by its own `textures` builder,
 * composited into one canvas with `GLOW_GUTTER` px of transparent
 * canvas around every region. The regions' UV rects are what the quads
 * sample; the source textures are disposed once copied.
 */
function buildGlowAtlas(): {
  texture: Texture;
  regions: { disc: GlowRegion; band: GlowRegion; frame: GlowRegion };
} {
  const frame = buildHintFrameTexture(TILE_W, TILE_H, HINT_PAD, HINT_BLEED, TILE_RADIUS);
  const disc = buildCueHaloTexture();
  const band = buildCueBandTexture();
  const img = (t: Texture) => t.image as HTMLCanvasElement;
  const g = GLOW_GUTTER;
  const fw = img(frame).width;
  const fh = img(frame).height;
  const right = Math.max(img(disc).width, img(band).width);
  const W = g + fw + g + right + g;
  const H = g + Math.max(fh, img(disc).height + g + img(band).height) + g;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2d context unavailable');
  const place = (t: Texture, x: number, y: number): GlowRegion => {
    const i = img(t);
    ctx.drawImage(i, x, y);
    return { u0: x / W, u1: (x + i.width) / W, v0: 1 - (y + i.height) / H, v1: 1 - y / H };
  };
  const regions = {
    frame: place(frame, g, g),
    disc: place(disc, g + fw + g, g),
    band: place(band, g + fw + g, g + img(disc).height + g),
  };
  frame.dispose();
  disc.dispose();
  band.dispose();
  const texture = new CanvasTexture(c);
  texture.colorSpace = SRGBColorSpace;
  texture.minFilter = LinearMipmapLinearFilter;
  return { texture, regions };
}

/** Scenes parked in a pooled runtime, keyed by the runtime's three `Scene`. */
const PARKED = new WeakMap<Scene, TableScene>();

/**
 * The table scene for a `SceneContext`: the one parked in it by the
 * previous host (pre-game lobby → match, or back) reset for `opts`, or
 * a fresh build. Pair with `releaseTableScene` in the handle's
 * `dispose()`. Parking keeps the compiled tile / felt / rail programs
 * and the uploaded face atlas alive across the hand-off, so the match
 * table's first frame costs a layout, not a shader compile.
 */
export function acquireTableScene(ctx: SceneContext, opts: TableSceneOptions): TableScene {
  const parked = PARKED.get(ctx.scene);
  if (parked) {
    PARKED.delete(ctx.scene);
    ctx.onDestroy.delete(parked.destroyHook);
    if (!parked.isDisposed && parked.isTileSheet === (opts.tileSheet ?? false)) {
      parked.reset(opts);
      return parked;
    }
    parked.dispose();
  }
  return new TableScene(ctx, opts);
}

/** Park the scene in a pooled runtime, or dispose it in an unpooled one. */
export function releaseTableScene(ctx: SceneContext, scene: TableScene): void {
  publishRiverInterior(null);
  publishSoftKeepOuts([]);
  if (!ctx.pooled || scene.isDisposed) {
    scene.dispose();
    return;
  }
  PARKED.set(ctx.scene, scene);
  ctx.onDestroy.add(scene.destroyHook);
}

/**
 * Dealer chip: an open cylinder side plus a flat top disc, merged. The
 * top disc lies in XZ (like the centre plate's top) so the canvas
 * reads upright once the chip is yawed toward the dealer; the side's
 * UVs collapse onto the texture's top-left corner, which the texture
 * paints in plain lacquer.
 */
function buildChipGeometry(radius: number, height: number): BufferGeometry {
  const side = new CylinderGeometry(radius, radius * 0.96, height, 40, 1, true);
  const sideUv = side.getAttribute('uv');
  for (let i = 0; i < sideUv.count; i++) sideUv.setXY(i, 0.03, 0.97);
  const top = new CircleGeometry(radius, 40);
  top.rotateX(-Math.PI / 2);
  top.translate(0, height / 2, 0);
  const merged = mergeGeometries([side, top], false) ?? side;
  side.dispose();
  top.dispose();
  return merged;
}

/** Map each face of a die onto its 1..6 cell in the strip. */
function remapDieUv(geo: BufferGeometry): void {
  const uv = geo.getAttribute('uv');
  const arr = new Float32Array(uv.array as Float32Array);
  // +x=1, −x=6, +y=2, −y=5, +z=3, −z=4
  const faceValue = [1, 6, 2, 5, 3, 4];
  const perFace = uv.count / 6;
  for (let v = 0; v < uv.count; v++) {
    const cell = faceValue[Math.floor(v / perFace)]! - 1;
    arr[v * 2] = (cell + arr[v * 2]!) / 6;
  }
  geo.setAttribute('uv', new Float32BufferAttribute(arr, 2));
}
