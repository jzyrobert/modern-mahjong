import type { Action, Tile as MTile, Seat } from '@mahjong/game-logic';
import { type ReactNode, type Ref, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Platform,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useI18n } from '../i18n';
import { useGame } from '../state/game';
import { claimOffer } from './match/claimOffer';
import { CLAIM_KEYS, claimForKey } from './match/keyboardShortcuts';
import { GLASS_SHEET } from './match/sheetTheme';
import type { ThumbSide } from './match/thumbHelpers';
import { MENU } from './menu/theme';
import { TILE_CORNER_RADIUS_RATIO, Tile } from './Tile';
import { type TouchSlop, TouchTarget } from './TouchTarget';
import { useChineseFont } from './tableMarks';
import { isDialogOpen } from './useDismissLayer';

interface ClaimBarProps {
  onAction: (a: Action) => void;
  seat: Seat;
  /** Layout switch. Portrait lays the bar as a single horizontal row;
   *  landscape and desktop stack the option groups in a narrow vertical
   *  column. Landscape fills the 2D table's low side rail, so it keeps
   *  Pass in view and packs the rest; desktop bumps tile + button sizes
   *  for the larger viewport. Defaults to 'portrait'. */
  orientation?: 'portrait' | 'landscape' | 'desktop';
  /** Portrait orientation only: a single ~56 px strip — no CLAIM?
   *  sublabel under the live tile, meld previews inline beside each
   *  button instead of below it, tighter padding. The 3D landscape HUD
   *  floats it in the free-felt band between the rivers and the near
   *  wall, which is only ~45–65 px tall. */
  dense?: boolean;
  /**
   * Glass-strip scale (portrait orientation only). `footer` is the
   * phone-landscape footer variant: a 39 px strip that replaces the
   * sort control in the row under the hand, so a claim never lies on
   * the near wall's tile backs. `large` is the desktop footer strip:
   * 44 px buttons, 22 px meld previews, 18 px glyphs, for a primary CTA
   * that reads at 1440 px instead of the phone's compact sizing.
   * `tray` is the slot under the 3D portrait hand: the default strip
   * while its options fit one row, else two low rows in the same height.
   */
  size?: 'default' | 'footer' | 'large' | 'tray';
  /**
   * `tray` only: always the two low rows, with the options against this side of
   * the slot and the offered tile on the other.
   */
  thumbSide?: ThumbSide | 'off' | undefined;
}

const G = GLASS_SHEET;

/** Glass palette tokens shared by the claim card, options and multi-chi chips. */
const CLAIM_GLASS = {
  panelBg: MENU.glassBg,
  panelBorder: 'rgba(216,168,90,0.65)',
  divider: 'rgba(255,255,255,0.14)',
  ghostBorder: 'rgba(255,255,255,0.2)',
  ghostFg: 'rgba(255,255,255,0.78)',
  chipBgPressed: 'rgba(216,168,90,0.22)',
  cardShadow:
    '0px 0px 0px 1px rgba(216,168,90,0.18), 0px 0px 28px rgba(216,168,90,0.22), 0px 12px 40px rgba(0,0,0,0.35)',
} as const;

/** Glass button surfaces: the primary option takes gold fill; secondaries use gold hairline. */
const GLASS_BTN = {
  primary: {
    bg: G.gold,
    pressed: MENU.goldPressed,
    fg: G.goldInk,
    border: 'rgba(255,235,190,0.55)',
  },
  secondary: {
    bg: G.surface,
    pressed: 'rgba(216,168,90,0.22)',
    fg: G.text,
    border: 'rgba(216,168,90,0.5)',
  },
} as const;

type CallKind = 'chi' | 'peng' | 'gang' | 'hu' | 'pass';

const NO_SLOP: TouchSlop = {};
/** Window height below which the 39 px footer strip would reach the hand. */
const FOOTER_SHORT_H = 370;
/** Height of the footer strip's buttons and run chips. */
const FOOTER_BUTTON_H = 29;
/** Window height below which the landscape rail has no room for the runs' heading. */
const RAIL_SHORT_H = 350;
/** Above the height of one row of options, and below that of two. */
const TRAY_ONE_ROW_H = 66;
/** Width of the strip for one thumb: its far options are still in reach. */
const THUMB_MAX_W = 280;
/** The last step by which a footer strip makes room for its options. */
const FOOTER_TIGHTEST = 4;

/** Px of a landscape window that lie under the hand. */
function underHand(windowH: number): number {
  return Math.floor(windowH * 0.127);
}

/**
 * Px kept free under the landscape claim footer: 5, and less in a window under
 * 315 px tall, where the strip would reach the hand.
 */
export function claimFooterPad(windowH: number): number {
  // Around the buttons: 2 px of strip below and above, then the countdown's edge.
  return Math.max(0, Math.min(5, underHand(windowH) - FOOTER_BUTTON_H - 6));
}

/**
 * The footer strip's buttons and run chips take taps from 8 px above them down
 * to the screen's edge. A claim can't be undone, so that area stops short of
 * the hand: on a 320 px tall phone it is 40 px.
 */
function footerSlop(windowH: number): TouchSlop {
  // From the buttons' top edge to the bottom of the window.
  const buttonTop = claimFooterPad(windowH) + (windowH < FOOTER_SHORT_H ? 2 : 5) + FOOTER_BUTTON_H;
  return { top: Math.max(0, Math.min(8, underHand(windowH) - buttonTop)), bottom: 10 };
}

/**
 * Claim flow buttons, V2.
 *
 * Renders one option per legal claim against the current discard, with
 * a few V2-specific affordances over the original bar:
 *
 *   - **Live discarded tile** is mounted left-of-actions (portrait) or
 *     top-of-actions (landscape / desktop) with a gold halo ring so the
 *     player can see what they're claiming without parsing the
 *     individual previews.
 *   - **Meld previews** by the Peng / Chi / Gang buttons show the
 *     exact 3- or 4-tile shape that would form if the player commits.
 *     Peng and Gang go without where room is short: theirs only repeat
 *     the live tile. Multi-chi degrades to a row of meld-chip buttons in
 *     place of the ambiguous "Chi" → picker flow the original bar used.
 *   - **Win is amplified** with a gold-glow box-shadow; **Pass is
 *     de-emphasised** with a hairline ghost outline — the visual
 *     weight matches the actual stakes of each action.
 *   - **Countdown bar** at the top of the card animates the time left
 *     until `pendingClaims.hardDeadlineMs`; absent in solo (no
 *     deadline) → bar hidden.
 *
 * The fullest offer is Peng, three runs, Gang and Pass: a Win leaves only
 * itself and Pass (`claimOffer`).
 */
export function ClaimBar({
  onAction,
  seat,
  orientation = 'portrait',
  dense = false,
  size = 'default',
  thumbSide = 'off',
}: ClaimBarProps) {
  const { m, claims, locale } = useI18n();
  const state = useGame((s) => s.state);
  const offer = state && claimOffer(state, seat);
  const huFaan = offer?.huFaan ?? null;
  const discard = state?.lastDiscard?.tile ?? state?.pendingClaims?.discard.tile ?? null;
  const chiOpts = offer?.chi ?? [];

  const showChi = chiOpts.length > 0;
  const showPeng = offer?.peng ?? false;
  const showGang = offer?.gang ?? false;
  const showHu = huFaan !== null;
  const showPass = offer?.pass ?? false;
  const firstChiOption = useRef<View>(null);
  const answer = (call: CallKind) => {
    if (call === 'chi') {
      if (!showChi) return;
      // With several runs to choose from, the key goes to the first of them.
      if (chiOpts.length > 1) firstChiOption.current?.focus();
      else onAction({ t: 'declareClaim', seat, claim: { kind: 'chi', with: chiOpts[0]! } });
    } else if ({ peng: showPeng, gang: showGang, hu: showHu, pass: showPass }[call]) {
      onAction({ t: 'declareClaim', seat, claim: { kind: call } });
    }
  };
  const latestAnswer = useRef(answer);
  latestAnswer.current = answer;
  // The strip is a long way from the hand by Tab, and online the offer runs out.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const call = e.repeat || isDialogOpen() ? null : claimForKey(e);
      if (call) latestAnswer.current(call);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
  // Glass theme: the one option that takes the gold fill.
  const primaryKind: CallKind | null = showHu
    ? 'hu'
    : showGang
      ? 'gang'
      : showPeng
        ? 'peng'
        : showChi && chiOpts.length === 1
          ? 'chi'
          : null;

  // The footer strip is one row: a second would lie on the hand. When its
  // options don't fit, it makes room one step at a time:
  //   1. no peng and gang previews (copies of the tile at its head)
  //   2. no heading over the runs
  //   3. less space in and between the buttons, which stay 44 px wide
  //   4. no tile at its head, as long as a run shows it
  // The portrait tray takes a step when a second row starts: `compact`, without
  // the previews and the heading, makes two rows as low as one was.
  const { width: windowW, height: windowH } = useWindowDimensions();
  const optionsRow = useRef<View>(null);
  const words = `${locale}|${claims.peng.label}`;
  const fitKey = `${windowW}|${words}|${chiOpts.length}|${showPeng}|${showGang}|${showHu}`;
  const [fit, setFit] = useState({ key: fitKey, dropped: 0 });
  const dropped = fit.key === fitKey ? fit.dropped : 0;
  useLayoutEffect(() => {
    if (Platform.OS !== 'web') return;
    const row = optionsRow.current as unknown as HTMLElement | null;
    if (!row) return;
    const full =
      size === 'footer'
        ? dropped < FOOTER_TIGHTEST && row.scrollWidth > row.clientWidth + 1
        : size === 'tray' && dropped === 0 && row.offsetHeight > TRAY_ONE_ROW_H;
    if (full) setFit({ key: fitKey, dropped: dropped + 1 });
  });

  const oneHand = size === 'tray' && thumbSide !== 'off';
  const compact = size === 'tray' && (oneHand || dropped > 0);
  const headTile = !(dropped === FOOTER_TIGHTEST && showChi);

  const isVertical = orientation === 'landscape' || orientation === 'desktop';
  const isDesktop = orientation === 'desktop';
  const rail = orientation === 'landscape';
  const shortRail = rail && windowH < RAIL_SHORT_H;
  // Desktop's claim panel floats over the felt with more pixel budget
  // than a phone shell. The visual weight tilts toward the meld
  // previews — the tiles are what the user is parsing ("am I peng-ing
  // 5m or 5p?"), so previews read large while the button chrome stays
  // near mobile-compact sizing rather than dominating the card.
  //
  // Landscape rail (Match Alt D): live tile 32×44 with gold halo, run
  // previews 13×18 — matches the V2 handoff so the rail's claim card
  // reads with the same hierarchy as the portrait bar's tile preview.
  // Only a very low window shrinks the live tile.
  const large = size === 'large';
  const footer = size === 'footer';
  // Lower the strip to its buttons' height (33 px) by shrinking the offered tile.
  const short = footer && windowH < FOOTER_SHORT_H;
  // `large` (the 1440 px desktop footer strip): a 48 × 66 live tile, 24 ×
  // 33 meld previews, 20 px glyphs on 48 px gold buttons — the user's
  // call is the primary CTA on the screen and reads as one from across
  // the room, not at the phone strip's compact sizing. The strip stays
  // ≤ 84 px tall (`Table3DShell.CLAIM_STRIP_LARGE_H`) so it fits the
  // void band under the desktop hand row instead of climbing onto the
  // tiles' bottom edge.
  const tileW = large ? 48 : isDesktop ? 44 : short ? 21 : footer || shortRail ? 26 : 32;
  const tileH = large ? 66 : isDesktop ? 60 : short ? 28 : footer || shortRail ? 35 : 44;
  const previewW = large ? 24 : isDesktop ? 22 : footer ? 12 : 13;
  const previewH = large ? 33 : isDesktop ? 30 : footer ? 16 : 18;
  const buttonPadV = large ? 12 : footer ? 4 : dense ? 6 : 7;
  const tight = dropped >= 3;
  const buttonPadH = large ? 18 : isDesktop ? 11 : tight || oneHand ? 6 : 10;
  const glyphSize = large ? 20 : isDesktop ? 15 : footer ? 13 : 14;
  const labelSize = large ? 13 : 10;
  /** Vertical padding of the dense strip: 39 px footer (incl. border), ~83 px large. */
  const stripPadV = footer || compact ? 1 : large ? 6 : dense ? 6 : 10;

  // Header tile + CLAIM? sublabel. Same content in every orientation;
  // the surrounding layout decides whether to stack with the actions
  // (portrait) or sit above them (landscape / desktop). In the low
  // landscape rail the sublabel stands beside the tile, not below it.
  // Match the live-tile halo's corner curve to the Tile face's actual
  // rounded silhouette (Tile uses `width * TILE_CORNER_RADIUS_RATIO`).
  // Without this, the hard-coded 6 px halo radius traced a tighter
  // corner than the desktop's 44×60 tile (which rounds at ~8 px) and
  // the gold ring stuck out at each corner.
  const haloRadius = tileW * TILE_CORNER_RADIUS_RATIO;
  const tileHeader = discard ? (
    <View
      style={{
        flexDirection: rail ? 'row' : 'column',
        alignItems: 'center',
        gap: rail ? 10 : 4,
        flexShrink: 0,
      }}
    >
      <View
        style={{
          width: tileW,
          height: tileH,
          borderRadius: haloRadius,
          boxShadow: `0 0 0 2px ${MENU.gold}, 0 0 10px ${MENU.gold}80`,
        }}
      >
        <Tile tile={discard} width={tileW} height={tileH} />
      </View>
      {dense || compact ? null : (
        <Text style={{ fontSize: 9, fontWeight: '800', color: G.text2, letterSpacing: 0.4 }}>
          {m.claimPrompt}
        </Text>
      )}
    </View>
  ) : (
    <Text style={{ fontSize: 11, fontWeight: '800', color: G.text2, letterSpacing: 0.5 }}>
      {m.claimPrompt}
    </Text>
  );

  const actionSizing = {
    // Fixed, because the font sets it otherwise, and `footerSlop` counts on it.
    height: footer ? FOOTER_BUTTON_H : undefined,
    padV: buttonPadV,
    padH: buttonPadH,
    glyphSize,
    labelSize,
    previewW,
    previewH,
    inline: rail || compact || (dense && !isVertical),
    // 36 px buttons and chips in rows 8 px apart: 44 px each. The slop counts from
    // inside their 1 px border.
    slop: footer ? footerSlop(windowH) : compact ? { top: 5, bottom: 5 } : NO_SLOP,
    chipPadV: footer ? 0 : compact ? 3.5 : 5,
    chipPadH: tight || rail || compact ? 3 : 8,
    chipGap: tight ? 2 : 4,
  } as const;
  const buttons: ReactNode[] = [];
  if (showPeng && discard) {
    buttons.push(
      <ClaimAction
        key="peng"
        kind="peng"
        primary={primaryKind === 'peng'}
        meldTiles={dropped > 0 || compact || rail ? null : [discard, discard, discard]}
        fullWidth={isVertical}
        sizing={actionSizing}
        onPress={() => answer('peng')}
      />,
    );
  }
  if (showChi && discard) {
    if (chiOpts.length === 1) {
      const opt = chiOpts[0]!;
      const run = sortRun(discard, opt[0], opt[1]);
      buttons.push(
        <ClaimAction
          key="chi"
          kind="chi"
          primary={primaryKind === 'chi'}
          meldTiles={run}
          fullWidth={isVertical}
          sizing={actionSizing}
          onPress={() => answer('chi')}
        />,
      );
    } else {
      buttons.push(
        <ChiChipGroup
          key="chi"
          firstOptionRef={firstChiOption}
          discard={discard}
          options={chiOpts}
          fullWidth={isVertical}
          sideBySide={rail}
          low={footer || compact}
          heading={dropped < 2 && !shortRail && !compact}
          sizing={actionSizing}
          onPick={(opt) => onAction({ t: 'declareClaim', seat, claim: { kind: 'chi', with: opt } })}
        />,
      );
    }
  }
  const gangButton =
    showGang && discard ? (
      <ClaimAction
        key="gang"
        kind="gang"
        primary={primaryKind === 'gang'}
        meldTiles={dropped > 0 || compact || rail ? null : [discard, discard, discard, discard]}
        fullWidth={isVertical}
        sizing={actionSizing}
        onPress={() => answer('gang')}
      />
    ) : null;
  if (gangButton && !rail) buttons.push(gangButton);
  if (showHu) {
    buttons.push(
      <ClaimAction
        key="hu"
        kind="hu"
        primary={primaryKind === 'hu'}
        meldTiles={null}
        faan={huFaan}
        fullWidth={isVertical}
        sizing={actionSizing}
        onPress={() => answer('hu')}
      />,
    );
  }
  const passButton = showPass ? (
    <ClaimAction
      key="pass"
      kind="pass"
      meldTiles={null}
      ghost
      fullWidth={isVertical}
      sizing={actionSizing}
      onPress={() => answer('pass')}
    />
  ) : null;
  if (passButton && !rail) buttons.push(passButton);

  return (
    <View
      testID="claim-bar"
      style={{
        borderRadius: 12,
        backgroundColor: CLAIM_GLASS.panelBg,
        borderWidth: 1,
        borderColor: CLAIM_GLASS.panelBorder,
        boxShadow: CLAIM_GLASS.cardShadow,
        // The touch areas of these two reach past the strip.
        overflow: footer || compact ? 'visible' : 'hidden',
        ...(rail ? { flex: 1, minHeight: 0 } : {}),
        ...(oneHand
          ? {
              width: '100%',
              maxWidth: THUMB_MAX_W,
              alignSelf: thumbSide === 'left' ? 'flex-start' : 'flex-end',
            }
          : {}),
      }}
    >
      {/* A low strip has no height to spare: there the bar lies on its top edge,
          above the tile and the buttons. */}
      <View
        style={
          footer || compact
            ? { position: 'absolute', top: -2, left: 12, right: 12, pointerEvents: 'none' }
            : null
        }
      >
        <CountdownBar
          hardDeadlineMs={state?.pendingClaims?.hardDeadlineMs ?? null}
          totalWindowMs={state?.rules.claimHardWindowMs ?? null}
        />
      </View>
      {rail ? (
        // The bar is all the rail holds, so the card fills it and centres its
        // contents. Pass, with Gang before it, is always in view; the rest
        // scrolls when the window is too low for it.
        <View style={{ flex: 1, minHeight: 0, justifyContent: 'center' }}>
          <ScrollView
            style={{ flexGrow: 0, flexShrink: 1 }}
            contentContainerStyle={{
              alignItems: 'center',
              gap: 6,
              paddingTop: 8,
              paddingHorizontal: 10,
              paddingBottom: 6,
            }}
          >
            {tileHeader}
            {buttons}
          </ScrollView>
          <View
            style={{
              flexDirection: 'row',
              flexShrink: 0,
              gap: 8,
              paddingHorizontal: 10,
              paddingBottom: 8,
            }}
          >
            {gangButton ? <View style={{ flex: 1, minWidth: 0 }}>{gangButton}</View> : null}
            {passButton ? <View style={{ flex: 1, minWidth: 0 }}>{passButton}</View> : null}
          </View>
        </View>
      ) : isVertical ? (
        <View
          style={{
            paddingVertical: 8,
            paddingHorizontal: 10,
            gap: 6,
            alignItems: 'center',
          }}
        >
          {tileHeader}
          <View style={{ width: '100%', gap: 6 }}>{buttons}</View>
        </View>
      ) : (
        <View
          style={{
            flexDirection: oneHand && thumbSide === 'left' ? 'row-reverse' : 'row',
            alignItems: 'center',
            gap: large ? 16 : tight ? 6 : compact ? 8 : 10,
            paddingVertical: stripPadV,
            paddingHorizontal: tight || compact ? 6 : footer ? 10 : large ? 16 : 12,
          }}
        >
          {headTile ? tileHeader : null}
          <View
            ref={optionsRow}
            style={{
              flexDirection: 'row',
              flexWrap: footer ? 'nowrap' : 'wrap',
              alignItems: dense || compact ? 'center' : 'flex-start',
              justifyContent: oneHand && thumbSide === 'right' ? 'flex-end' : 'flex-start',
              gap: tight ? 4 : 8,
              flex: 1,
              minWidth: 0,
            }}
          >
            {buttons}
          </View>
        </View>
      )}
    </View>
  );
}

/** Tells a screen reader which key gives this answer. */
function keyHint(call: CallKind): object {
  return Platform.OS === 'web' ? { 'aria-keyshortcuts': CLAIM_KEYS[call] } : {};
}

interface ClaimActionSizing {
  /** Height of a button or run chip; `undefined` leaves it to the contents. */
  height: number | undefined;
  padV: number;
  padH: number;
  glyphSize: number;
  labelSize: number;
  previewW: number;
  previewH: number;
  /** Meld previews sit beside the button (dense strip, landscape rail) instead of below it. */
  inline?: boolean;
  /** How far past its edges a button takes taps. */
  slop: TouchSlop;
  /** Space over and beside the tiles of a run chip, and between two chips. */
  chipPadV: number;
  chipPadH: number;
  chipGap: number;
}

interface ClaimActionProps {
  kind: CallKind;
  /** This option takes the gold fill. */
  primary?: boolean;
  /** Tile previews rendered below or beside the button. `null` skips
   *  rendering — used for Win (no meld) and Pass (no shape). */
  meldTiles: readonly MTile[] | null;
  faan?: number | null;
  ghost?: boolean;
  fullWidth?: boolean;
  sizing: ClaimActionSizing;
  onPress: () => void;
}

function ClaimAction({
  kind,
  primary = false,
  meldTiles,
  faan = null,
  ghost = false,
  fullWidth = false,
  sizing,
  onPress,
}: ClaimActionProps) {
  const { claims, m, locale } = useI18n();
  const chineseFont = useChineseFont();
  const term = claims[kind];
  // In Chinese the glyph is already the word.
  const label = [locale === 'en' && term.label, faan !== null && m.faanCount(faan)]
    .filter(Boolean)
    .join(' · ');
  const surface = ghost ? null : primary ? GLASS_BTN.primary : GLASS_BTN.secondary;
  const fg = surface ? surface.fg : CLAIM_GLASS.ghostFg;
  return (
    <View
      style={{
        flexDirection: sizing.inline ? 'row' : 'column',
        alignItems: 'center',
        gap: sizing.inline ? 6 : 3,
        width: fullWidth ? '100%' : undefined,
      }}
    >
      <TouchTarget
        slop={sizing.slop}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={term.label}
        {...keyHint(kind)}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 5,
          height: sizing.height,
          paddingVertical: sizing.padV,
          paddingHorizontal: sizing.padH,
          minWidth: 44,
          borderRadius: 9,
          // Beside a preview, full width is what the preview leaves.
          ...(fullWidth ? (sizing.inline ? { flex: 1 } : { width: '100%' }) : null),
          backgroundColor: surface
            ? pressed
              ? surface.pressed
              : surface.bg
            : pressed
              ? G.surfaceHi
              : 'transparent',
          borderWidth: ghost ? 1.5 : 1,
          borderColor: surface ? surface.border : CLAIM_GLASS.ghostBorder,
          boxShadow: !ghost && primary ? '0px 8px 24px rgba(216,168,90,0.28)' : 'none',
        })}
      >
        {chineseFont || locale !== 'en' ? (
          <Text
            style={{
              fontFamily: 'Noto Serif TC',
              fontSize: sizing.glyphSize,
              fontWeight: '700',
              color: fg,
            }}
          >
            {term.glyph}
          </Text>
        ) : null}
        {label ? (
          <Text
            style={{
              fontSize: sizing.labelSize,
              fontWeight: '900',
              color: fg,
              letterSpacing: sizing.labelSize >= 14 ? 1.2 : 0.4,
              textTransform: 'uppercase',
            }}
          >
            {label}
          </Text>
        ) : null}
      </TouchTarget>
      {meldTiles && meldTiles.length > 0 ? (
        <View style={{ flexDirection: 'row', gap: 2 }}>
          {meldTiles.map((t, i) => (
            <Tile
              // biome-ignore lint/suspicious/noArrayIndexKey: positional preview
              key={i}
              tile={t}
              width={sizing.previewW}
              height={sizing.previewH}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

interface ChiChipGroupProps {
  firstOptionRef: Ref<View>;
  discard: MTile;
  options: [MTile, MTile][];
  fullWidth: boolean;
  /** Full width, but with the chips sharing one row under the heading. */
  sideBySide: boolean;
  /** One row of chips as low as the strip's buttons. */
  low: boolean;
  /** Show the "Chi" heading; every chip names the call to a screen reader. */
  heading: boolean;
  sizing: ClaimActionSizing;
  onPick: (option: [MTile, MTile]) => void;
}

/** Multi-chi affordance — surfaces one chip per available chi sequence
 *  instead of a "Chi" button that hides a picker behind a tap. The
 *  chip shows the three-tile sequence inline + a "3·4·5"-style numeric
 *  label so the player can pick from the visible options without
 *  uncovering anything. Portrait flexes into a wrap row; the landscape
 *  rail shares one row between the chips; desktop stacks full-width
 *  chips inside the vertical column. */
function ChiChipGroup({
  firstOptionRef,
  discard,
  options,
  fullWidth,
  sideBySide,
  low,
  heading,
  sizing,
  onPick,
}: ChiChipGroupProps) {
  const { claims, locale } = useI18n();
  const chineseFont = useChineseFont();
  // Chi chip tiles ride a hair smaller than the main meld preview so
  // the chip itself stays compact even at desktop sizing — the chip
  // is already showing 3 tiles + a numeric label inside a Pressable.
  const chipTileW = Math.max(12, sizing.previewW - 2);
  const chipTileH = Math.max(17, sizing.previewH - 1);
  /** One chip a line, with the numbers beside the tiles. */
  const stacked = fullWidth && !sideBySide;
  const chips = options.map((opt, i) => {
    const run = sortRun(discard, opt[0], opt[1]);
    return (
      <TouchTarget
        // biome-ignore lint/suspicious/noArrayIndexKey: position-stable per discard
        key={i}
        ref={i === 0 ? firstOptionRef : null}
        slop={sizing.slop}
        testID="chi-option"
        accessibilityRole="button"
        accessibilityLabel={`${claims.chi.label} ${sequenceLabel(run)}`}
        {...(i === 0 ? keyHint('chi') : {})}
        onPress={() => onPick([opt[0], opt[1]])}
        style={({ pressed }) => ({
          flexDirection: stacked ? 'row' : 'column',
          alignItems: 'center',
          justifyContent: stacked ? 'space-between' : 'center',
          gap: stacked ? 8 : low ? 1 : 3,
          height: sizing.height,
          paddingVertical: sizing.chipPadV,
          paddingHorizontal: sizing.chipPadH,
          borderRadius: 8,
          backgroundColor: pressed ? CLAIM_GLASS.chipBgPressed : G.surface,
          borderWidth: 1,
          borderColor: G.goldBorder,
          ...(stacked ? { width: '100%' } : sideBySide ? { flex: 1 } : null),
        })}
      >
        <View style={{ flexDirection: 'row', gap: 1 }}>
          {run.map((t, j) => (
            <Tile
              // biome-ignore lint/suspicious/noArrayIndexKey: ordered run is positional
              key={j}
              tile={t}
              width={chipTileW}
              height={chipTileH}
            />
          ))}
        </View>
        <Text
          style={{
            fontSize: 8,
            ...(low ? { lineHeight: 9 } : null),
            fontWeight: '800',
            color: G.gold,
            letterSpacing: 0.3,
          }}
        >
          {sequenceLabel(run)}
        </Text>
      </TouchTarget>
    );
  });
  return (
    <View
      style={{
        flexDirection: fullWidth ? 'column' : 'row',
        flexWrap: low ? 'nowrap' : 'wrap',
        gap: sizing.chipGap,
        width: fullWidth ? '100%' : undefined,
      }}
    >
      {heading ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            width: fullWidth ? '100%' : undefined,
          }}
        >
          <View
            style={{ flex: 1, height: 1, backgroundColor: CLAIM_GLASS.divider, opacity: 0.6 }}
          />
          {chineseFont || locale !== 'en' ? (
            <Text
              style={{
                fontFamily: 'Noto Serif TC',
                fontSize: 11,
                fontWeight: '700',
                color: G.gold,
              }}
            >
              {claims.chi.glyph}
            </Text>
          ) : null}
          {locale === 'en' ? (
            <Text
              style={{
                fontSize: 9,
                fontWeight: '800',
                color: G.gold,
                letterSpacing: 0.5,
              }}
            >
              {claims.chi.label.toUpperCase()}
            </Text>
          ) : null}
          <View
            style={{ flex: 1, height: 1, backgroundColor: CLAIM_GLASS.divider, opacity: 0.6 }}
          />
        </View>
      ) : null}
      {sideBySide ? (
        <View style={{ flexDirection: 'row', gap: sizing.chipGap }}>{chips}</View>
      ) : (
        chips
      )}
    </View>
  );
}

function sequenceLabel(run: readonly MTile[]): string {
  return run
    .map((t) => (t.kind === 'suit' ? String(t.rank) : ''))
    .filter(Boolean)
    .join('·');
}

function sortRun(a: MTile, b: MTile, c: MTile): MTile[] {
  return [a, b, c].sort((x, y) => {
    const xr = x.kind === 'suit' ? x.rank : 0;
    const yr = y.kind === 'suit' ? y.rank : 0;
    return xr - yr;
  });
}

interface CountdownBarProps {
  /** Server-clock timestamp at which the engine auto-passes any seat
   *  that hasn't submitted. Null in solo (the rule strips the hard
   *  cap via `soloRulesFrom`), in which case the bar doesn't render. */
  hardDeadlineMs: number | null;
  /** Length of the hard-deadline window in ms (`rules.claimHardWindowMs`).
   *  Used to compute the elapsed-vs-total fraction at mount, so the
   *  bar starts at the correct fill if the user mounts mid-claim
   *  (e.g. tab refresh, late-attached spectator). Null in solo. */
  totalWindowMs: number | null;
}

/** Thin 3-px progress strip at the top of the claim card. Animated
 *  current-fraction → 0 across the time remaining at mount. Hidden
 *  when no hard deadline is set — solo strips `claimHardWindowMs` via
 *  `soloRulesFrom`, so there's no real countdown to surface; the card
 *  collapses to its actions only.
 *
 *  Driven by the engine's *hard* deadline (the auto-pass cap) rather
 *  than the soft floor (`deadlineMs`, the earliest the engine will
 *  resolve). The hard cap is what the user actually races against —
 *  the soft floor is for fairness to slow clickers and never extends
 *  the window. */
function initialFraction(hardDeadlineMs: number | null, totalWindowMs: number | null): number {
  if (hardDeadlineMs === null || totalWindowMs === null) return 0;
  const remaining = hardDeadlineMs - Date.now();
  if (remaining <= 0) return 0;
  return Math.min(1, Math.max(0, remaining / totalWindowMs));
}

function CountdownBar({ hardDeadlineMs, totalWindowMs }: CountdownBarProps) {
  // Seed the Animated.Value at the correct starting fraction so the
  // very first paint already shows the right fill — without the lazy
  // initialiser, the ref captured `0`, the useEffect ran after commit,
  // and the bar visibly popped from empty → start-fraction on mount.
  const fraction = useRef(
    new Animated.Value(initialFraction(hardDeadlineMs, totalWindowMs)),
  ).current;
  useEffect(() => {
    if (hardDeadlineMs === null || totalWindowMs === null) {
      // Reset to 0 so a subsequent claim window that opens while this
      // bar stays mounted doesn't flash at the stale fill for a frame
      // before its own start-fraction is set.
      fraction.setValue(0);
      return;
    }
    const now = Date.now();
    const remaining = hardDeadlineMs - now;
    if (remaining <= 0) {
      fraction.setValue(0);
      return;
    }
    const start = Math.min(1, Math.max(0, remaining / totalWindowMs));
    fraction.setValue(start);
    const anim = Animated.timing(fraction, {
      toValue: 0,
      duration: remaining,
      // The default eases in and out, which shows more or less time than is left.
      easing: Easing.linear,
      useNativeDriver: true,
    });
    anim.start();
    return () => anim.stop();
  }, [hardDeadlineMs, totalWindowMs, fraction]);
  if (hardDeadlineMs === null || totalWindowMs === null) return null;
  return (
    <View
      testID="claim-countdown"
      style={{ height: 3, backgroundColor: G.hairline, width: '100%', overflow: 'hidden' }}
    >
      <Animated.View
        style={{
          height: '100%',
          width: '100%',
          transformOrigin: 'left center',
          transform: [{ scaleX: fraction }],
          backgroundColor: MENU.redHi,
          opacity: 0.85,
        }}
      />
    </View>
  );
}
