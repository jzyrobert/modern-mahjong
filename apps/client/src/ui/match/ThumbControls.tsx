import { type Tile as MTile, tileId } from '@mahjong/game-logic';
import { type ReactNode, type Ref, useEffect, useRef } from 'react';
import {
  type GestureResponderEvent,
  PanResponder,
  Platform,
  Pressable,
  Text,
  View,
} from 'react-native';
import { useI18n } from '../../i18n';
import { useThumbMessages } from '../../i18n/thumb';
import { tileName } from '../../i18n/tiles';
import { ChevronLeftIcon, ChevronRightIcon, MenuIcon, SortIcon } from '../menu/icons';
import { glass, MENU, webStyle } from '../menu/theme';
import { Tile } from '../Tile';
import type { SortMode } from './SortPicker';
import { slideTile, stepTile, type ThumbSide } from './thumbHelpers';

const SIZE = 44;
/** These widths and gaps add up to 242 px, which keeps the middle of Sort in a thumb's reach. */
const GAP = 3;
const DISCARD_W = 50;
/** Room for "Number" in a wide fallback font. */
const SORT_W = 48;
/** Two arrows and Discard. It keeps its width, so that nothing beside it moves. */
const PLAY_W = 2 * SIZE + DISCARD_W + 2 * GAP;
/** A sideways move of this many px on the arrows is a slide, not a tap. */
const SLIDE_START_PX = 10;
const SORTS: readonly SortMode[] = ['suit', 'num', 'manual'];

interface ThumbControlsProps {
  side: ThumbSide;
  /** The hand in the order it is shown. */
  tiles: readonly MTile[];
  drawnTileId: number | null;
  /** The drawn tile is still shown above the hand, and not yet in `tiles`. */
  drawArriving?: boolean;
  selectedTileId: number | null;
  /** Changes with every message from the game, and lets one draw and one discard out for each. */
  turnKey: object;
  canDraw: boolean;
  canDiscard: boolean;
  onDraw: () => void;
  onSelect: (id: number) => void;
  onDiscard: (tile: MTile) => void;
  sortMode: SortMode;
  onSortModeChange: (mode: SortMode) => void;
  menuOpen: boolean;
  onOpenMenu: () => void;
  /** Plain fills instead of glass, and gold only on the next move (the 3D table). */
  quiet?: boolean;
  /** Takes the place of the draw and discard buttons while there is neither. */
  idle?: ReactNode;
}

/**
 * A whole turn from the bottom corner of an upright phone: draw, go through the
 * hand with the arrows, discard. Tiles still take taps of their own. No tile is
 * chosen until the player does it, and Draw lies where the arrows come up, so a
 * second tap on it can't discard.
 */
export function ThumbControls(props: ThumbControlsProps) {
  const {
    side,
    tiles,
    drawnTileId,
    selectedTileId,
    turnKey,
    canDraw,
    canDiscard,
    quiet = false,
  } = props;
  const { m, locale } = useI18n();
  const t = useThumbMessages();
  const ids = tiles.map(tileId);
  const chosen = canDiscard ? tiles.find((tile) => tileId(tile) === selectedTileId) : undefined;
  const chosenId = chosen ? tileId(chosen) : null;
  // The first arrow is to choose the drawn tile, so it waits for that one to come.
  const waiting = props.drawArriving === true && chosenId === null;
  const arrowsReady = canDiscard && !waiting;

  const sentFor = useRef<object | null>(null);
  const once = (send: () => void) => {
    if (sentFor.current === turnKey) return;
    sentFor.current = turnKey;
    send();
  };

  // Draw goes away under the keyboard's focus: the next arrow takes over.
  const nextArrow = useRef<View>(null);
  const passFocus = useRef(false);
  useEffect(() => {
    if (!arrowsReady || !passFocus.current) return;
    passFocus.current = false;
    if (Platform.OS === 'web' && document.activeElement === document.body) {
      nextArrow.current?.focus();
    }
  }, [arrowsReady]);
  // A turn that ends before the arrows are ready leaves no focus to pass on.
  useEffect(() => {
    if (!canDiscard) return;
    return () => {
      passFocus.current = false;
    };
  }, [canDiscard]);

  const live = useRef({ ids, chosenId, drawnTileId, waiting, onSelect: props.onSelect });
  live.current = { ids, chosenId, drawnTileId, waiting, onSelect: props.onSelect };
  /** The tile the slide began on. */
  const slideFrom = useRef<number | null>(null);
  const slid = useRef(false);
  /** The finger came down too early. It has to come down again to slide. */
  const tooEarly = useRef(false);
  /** How far the finger had gone when the slide took over, from where `dx` starts anew. */
  const lead = useRef(0);
  const slideTo = (dx: number) => {
    const now = live.current;
    const to = slideFrom.current === null ? null : slideTile(now.ids, slideFrom.current, dx);
    if (to !== null && to !== now.chosenId) now.onSelect(to);
  };
  const slide = useRef(
    PanResponder.create({
      onStartShouldSetPanResponderCapture: () => {
        slid.current = false;
        tooEarly.current = live.current.waiting;
        return false;
      },
      onMoveShouldSetPanResponderCapture: (_, g) => {
        if (tooEarly.current || live.current.waiting) return false;
        lead.current = g.dx;
        return Math.abs(g.dx) > SLIDE_START_PX && Math.abs(g.dx) > Math.abs(g.dy);
      },
      onPanResponderGrant: () => {
        const now = live.current;
        slid.current = true;
        slideFrom.current = now.chosenId ?? stepTile(now.ids, null, now.drawnTileId, 1);
        slideTo(lead.current);
      },
      onPanResponderMove: (_, g) => slideTo(lead.current + g.dx),
      onPanResponderTerminationRequest: () => false,
    }),
  ).current;
  // To Chrome a quick slide is also a fling, even where nothing scrolls, and the
  // next tap anywhere only stops that. Claim the touch, so that no fling starts.
  const arrowsRef = useRef<View>(null);
  const showArrows = canDiscard && !canDraw;
  useEffect(() => {
    if (Platform.OS !== 'web' || !showArrows) return;
    const node = arrowsRef.current as unknown as HTMLElement | null;
    const claim = (event: TouchEvent) => {
      if (event.cancelable && (event.type === 'touchmove' || slid.current)) event.preventDefault();
    };
    node?.addEventListener('touchmove', claim, { passive: false });
    node?.addEventListener('touchend', claim, { passive: false });
    return () => {
      node?.removeEventListener('touchmove', claim);
      node?.removeEventListener('touchend', claim);
    };
  }, [showArrows]);
  const step = (by: 1 | -1) => (event: GestureResponderEvent) => {
    // The browser may send a click after a slide. One from the keyboard has no `detail`.
    const afterSlide = slid.current;
    slid.current = false;
    if (afterSlide && (event.nativeEvent as unknown as { detail?: number }).detail) return;
    if (waiting) return;
    const to = stepTile(ids, chosenId, drawnTileId, by);
    if (to !== null) props.onSelect(to);
  };

  const discard = (
    <ThumbButton
      quiet={quiet}
      key="discard"
      testID="thumb-discard"
      width={DISCARD_W}
      gold={chosen !== undefined}
      disabled={!chosen}
      label={chosen ? t.discardTile(tileName(chosen, locale)) : t.chooseFirst}
      onPress={() => chosen && once(() => props.onDiscard(chosen))}
    >
      {chosen ? <Tile tile={chosen} width={17} height={23} /> : null}
      <Caption color={chosen ? MENU.goldInk : MENU.text2}>{t.discard}</Caption>
    </ThumbButton>
  );
  const arrows = (
    <View
      key="arrows"
      ref={arrowsRef}
      {...slide.panHandlers}
      style={{
        flexDirection: 'row',
        gap: GAP,
        pointerEvents: 'auto',
        ...webStyle({ touchAction: 'none' }),
      }}
    >
      <ThumbButton
        quiet={quiet}
        testID="thumb-previous"
        label={t.previousTile}
        disabled={waiting}
        faded={waiting}
        onPress={step(-1)}
      >
        <ChevronLeftIcon size={18} color={quiet ? MENU.text : MENU.gold} />
      </ThumbButton>
      <ThumbButton
        quiet={quiet}
        ref={nextArrow}
        testID="thumb-next"
        label={t.nextTile}
        disabled={waiting}
        faded={waiting}
        onPress={step(1)}
      >
        <ChevronRightIcon size={18} color={quiet ? MENU.text : MENU.gold} />
      </ThumbButton>
    </View>
  );
  const choose = side === 'left' ? [arrows, discard] : [discard, arrows];
  const play = canDraw ? (
    <ThumbButton
      quiet={quiet}
      testID="thumb-draw"
      width={2 * SIZE + GAP}
      gold
      label={m.drawNextTile}
      onPress={() =>
        once(() => {
          passFocus.current = true;
          props.onDraw();
        })
      }
    >
      <Text style={{ fontSize: 14, fontWeight: '800', color: MENU.goldInk }}>{t.draw}</Text>
    </ThumbButton>
  ) : canDiscard ? (
    choose
  ) : (
    props.idle
  );

  const nextSort = SORTS[(SORTS.indexOf(props.sortMode) + 1) % SORTS.length]!;
  // From the thumb's edge inwards.
  const controls = [
    <View
      key="play"
      style={{
        width: PLAY_W,
        minHeight: SIZE,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: side === 'left' ? 'flex-start' : 'flex-end',
        gap: GAP,
      }}
    >
      {play}
    </View>,
    <ThumbButton
      quiet={quiet}
      key="menu"
      testID="thumb-menu"
      label={m.openMenu}
      expanded={props.menuOpen}
      onPress={props.onOpenMenu}
    >
      <MenuIcon size={18} color={MENU.text} />
    </ThumbButton>,
    <ThumbButton
      quiet={quiet}
      key="sort"
      testID="thumb-sort"
      width={SORT_W}
      label={m.sortCycle(m.sort[props.sortMode])}
      onPress={() => props.onSortModeChange(nextSort)}
    >
      <SortIcon size={14} color={MENU.text2} />
      <Caption color={MENU.text2}>{m.sort[props.sortMode]}</Caption>
    </ThumbButton>,
  ];
  return (
    <View
      testID="thumb-controls"
      style={{
        flexDirection: 'row',
        alignSelf: side === 'left' ? 'flex-start' : 'flex-end',
        gap: GAP,
        pointerEvents: 'box-none',
      }}
    >
      {side === 'left' ? controls : controls.reverse()}
      <Text
        testID="thumb-chosen"
        accessibilityLiveRegion="polite"
        style={{
          position: 'absolute',
          width: 1,
          height: 1,
          overflow: 'hidden',
          opacity: 0,
          pointerEvents: 'none',
        }}
      >
        {chosen ? t.chosen(tileName(chosen, locale)) : ''}
      </Text>
    </View>
  );
}

function Caption({ color, children }: { color: string; children: string }) {
  return (
    <Text numberOfLines={1} style={{ fontSize: 10, lineHeight: 12, fontWeight: '700', color }}>
      {children}
    </Text>
  );
}

interface ThumbButtonProps {
  ref?: Ref<View>;
  testID: string;
  label: string;
  onPress: (event: GestureResponderEvent) => void;
  width?: number;
  gold?: boolean;
  disabled?: boolean;
  faded?: boolean;
  expanded?: boolean;
  quiet: boolean;
  children: ReactNode;
}

function ThumbButton({
  ref,
  testID,
  label,
  onPress,
  width = SIZE,
  gold = false,
  disabled = false,
  faded = false,
  expanded,
  quiet,
  children,
}: ThumbButtonProps) {
  return (
    <Pressable
      ref={ref}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      {...(expanded === undefined ? {} : { 'aria-expanded': expanded })}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        width,
        height: SIZE,
        opacity: faded ? 0.5 : 1,
        // The 3D footer lets touches through to the table, and this would inherit that.
        pointerEvents: 'auto',
        alignItems: 'center',
        justifyContent: 'center',
        ...(quiet
          ? {
              borderRadius: 12,
              borderWidth: 1,
              borderColor: MENU.hairlineSoft,
              backgroundColor: MENU.fill,
            }
          : glass({ radius: 12 })),
        ...(gold
          ? { backgroundColor: MENU.gold, borderColor: quiet ? MENU.gold : MENU.goldHi }
          : pressed
            ? { backgroundColor: MENU.fillHi }
            : null),
      })}
    >
      {children}
    </Pressable>
  );
}
