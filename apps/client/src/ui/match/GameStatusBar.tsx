import type { ReactNode } from 'react';
import { Text, useWindowDimensions, View, type ViewStyle } from 'react-native';
import { useI18n } from '../../i18n';
import { glass, MENU } from '../menu/theme';
import { TouchTarget } from '../TouchTarget';
import { GLASS_SHEET } from './sheetTheme';

function Divider() {
  return (
    <View
      accessible={false}
      importantForAccessibility="no"
      style={{
        width: 1,
        height: 12,
        backgroundColor: GLASS_SHEET.border,
        flexShrink: 0,
      }}
    />
  );
}

interface GameStatusBarProps {
  /** Wind glyph (東/南/西/北) to render in the leading circle. The
   *  caller picks which wind to surface — active-player shells pass
   *  the user's own seat wind so the pill mirrors the user's identity;
   *  the spectator view passes the prevailing round wind. */
  windGlyph: string;
  /** Background colour of the wind circle — the user's seat colour for
   *  active players (coral, since the user is always bottom-position),
   *  or a jade tint for spectators. */
  windBg: string;
  /** Glyph text colour. Dark ink on coral for the user identity; gold on jade
   *  for spectators. */
  windFg: string;
  /** Name shown next to the wind circle — the user's display name when
   *  surfacing identity, the dealer name for spectator views. */
  name: string;
  wallCount: number;
  isMyTurn: boolean;
  /** Whole seconds remaining until `state.turnDeadlineMs` for the
   *  user. Rendered alongside the "Your turn" dot as "Ns left" when
   *  set; null when the rule is off, in solo with timer disabled, or
   *  outside `phase: 'turn'`. The mobile shell has no PlayerBadge for
   *  the user's own seat (the felt's bottom is just `Hand` + sort
   *  picker), so this pill is the only place a self-turn countdown
   *  can surface on phone widths. */
  turnCountdown?: number | null;
  /** Optional — when provided, the whole pill becomes a Pressable
   *  that opens the players bottom-sheet on tap. Wired from
   *  `Match.tsx`; surfaces a roster + scores without consuming
   *  another TopBar slot. */
  onPress?: () => void;
  /** Optional content rendered at the right edge of the pill, separated
   *  from the status content by a hairline. `MobileShell` uses this to
   *  absorb the standalone `TopBar`'s LIVE indicator + ☰ menu button so
   *  the chrome stays a single row on phone-class viewports — at 320 px
   *  the two pills couldn't fit side-by-side and the outer flex wrapped
   *  the menu button onto its own line, eating ~50 px of vertical space.
   *  Desktop leaves this unset and continues to render `TopBar`
   *  separately (the perimeter felt has horizontal room to spare). */
  trailing?: ReactNode;
  /** Let a host with adjacent controls choose based on the actual room in its header. */
  compact?: boolean;
  /** Optional inline-scores slot — when given, renders a hairline
   *  divider followed by the supplied node (typically per-seat chips
   *  like 東:+12 南:-4). Lets PortraitShell collapse the standalone
   *  `Scoreboard` card into the status pill, recovering ~40 px of
   *  vertical space without a separate row. */
  inlineScores?: ReactNode;
}

/** Wall depth at or below which the wall-count chip turns red — surfaced as
 *  an exported constant so `MobileShell.tsx`'s landscape `RailStatusCard`
 *  uses the same threshold instead of inlining its own. */
export const WALL_LOW_THRESHOLD = 14;

/** Red ink used by the wall-count chip (and the LandscapeShell's
 *  info-rail Wall row) when `wallCount <= WALL_LOW_THRESHOLD`. Exported
 *  so other status surfaces stay in sync with this pill's palette
 *  rather than duplicating the hex. */
export const STATUS_LOW_WALL_RED = MENU.redHi;

/**
 * Top-of-table status pill — wind glyph in a seat-coloured circle, the
 * player's name, live wall depletion bar, and a "YOUR TURN" indicator
 * when on the move. Active-match shells fill the identity slot with the
 * user's own seat wind + colour + display name so the pill mirrors the
 * "you" identity; the spectator view repurposes the same slot for the
 * prevailing round wind + dealer name.
 */
export function GameStatusBar({
  windGlyph,
  windBg,
  windFg,
  name,
  wallCount,
  isMyTurn,
  turnCountdown = null,
  onPress,
  trailing,
  compact: compactOverride,
  inlineScores,
}: GameStatusBarProps) {
  const { m } = useI18n();
  const { width } = useWindowDimensions();
  const compact = compactOverride ?? width < 380;
  const statusGap = compact ? 4 : 8;
  const outerGap = compact ? 5 : 8;
  const stackTrailing = compact && Boolean(trailing);
  const stackScores = width < 560 && Boolean(inlineScores);
  const low = wallCount <= WALL_LOW_THRESHOLD;
  // Press surface is the status content itself, NOT the outer pill —
  // when `trailing` contains nested Pressables (the mobile chrome's ☰
  // button), nesting them inside an outer Pressable would fire both
  // handlers on tap (react-native-web doesn't stop click propagation
  // automatically), so the players sheet would open behind the menu
  // sheet. Splitting the press surface from the trailing slot keeps
  // each tap target isolated.
  const statusStyle: ViewStyle = {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'nowrap',
    flexShrink: 1,
    minWidth: 0,
    gap: statusGap,
  };
  const content = (
    <>
      <View
        style={{
          width: 22,
          height: 22,
          borderRadius: 11,
          backgroundColor: windBg,
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
        }}
      >
        <Text
          style={{
            fontFamily: 'Noto Serif TC',
            fontSize: 12,
            fontWeight: '700',
            color: windFg,
          }}
        >
          {windGlyph}
        </Text>
      </View>
      <Text
        style={{
          fontSize: 11,
          fontWeight: '800',
          color: MENU.text,
          letterSpacing: 0.3,
          flexShrink: 1,
          minWidth: 0,
          maxWidth: compact && !stackTrailing ? 80 : 110,
        }}
        numberOfLines={1}
      >
        {name}
      </Text>
      <Divider />
      <Text
        accessibilityLabel={m.tilesInWall(wallCount)}
        numberOfLines={1}
        style={{
          fontSize: 10,
          letterSpacing: 0.4,
          color: low ? STATUS_LOW_WALL_RED : MENU.text,
          fontWeight: '700',
          flexShrink: 0,
        }}
      >
        {m.tileCount(wallCount)}
      </Text>
      {isMyTurn ? (
        <View
          accessibilityLabel={m.yourTurn}
          style={{
            width: 8,
            height: 8,
            borderRadius: 4,
            backgroundColor: MENU.gold,
            boxShadow: '0px 0px 4px rgba(216,168,90,0.6)',
            flexShrink: 0,
          }}
        />
      ) : null}
      {isMyTurn ? (
        <Text
          numberOfLines={1}
          style={{
            fontSize: 10,
            fontWeight: '800',
            color: MENU.gold,
            letterSpacing: 0.4,
            flexShrink: 0,
          }}
          accessibilityLabel={turnCountdown !== null ? m.secondsLeft(turnCountdown) : m.noTurnTimer}
        >
          {turnCountdown !== null ? m.shortSecondsLeft(turnCountdown) : '∞'}
        </Text>
      ) : null}
    </>
  );
  const status = onPress ? (
    <TouchTarget
      slop={{ top: 12, bottom: 12, left: 8 }}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={m.openPlayersWith(wallCount, isMyTurn)}
      style={statusStyle}
    >
      {content}
    </TouchTarget>
  ) : (
    <View style={statusStyle}>{content}</View>
  );
  // Reserve the same rows throughout a hand. On phones the turn indicator
  // and timer can otherwise push the room code onto a row of its own.
  // In compact layouts, move room code + viewers below status so the player name,
  // wall count, and turn timer never collide with a 5-char code.
  const row: ViewStyle = {
    flexDirection: 'row',
    alignItems: 'center',
    gap: outerGap,
    minWidth: 0,
  };
  const showSecondRow = stackScores || stackTrailing;
  return (
    <View
      testID="game-status-bar"
      style={{
        minHeight: 44,
        justifyContent: 'center',
        flexShrink: 1,
        minWidth: 0,
        gap: 3,
        paddingVertical: 5,
        paddingLeft: compact ? 7 : 8,
        paddingRight: compact ? 7 : 10,
        ...glass({ radius: 12 }),
      }}
    >
      <View style={row}>
        {status}
        {inlineScores && !stackScores ? (
          <>
            <Divider />
            {inlineScores}
          </>
        ) : null}
        {trailing && !stackTrailing ? (
          <>
            <Divider />
            {trailing}
          </>
        ) : null}
      </View>
      {showSecondRow ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: stackScores ? 'space-between' : 'flex-end',
            flexWrap: 'wrap',
            gap: 6,
            rowGap: 2,
            minWidth: 0,
          }}
        >
          {stackScores ? inlineScores : null}
          {stackTrailing ? trailing : null}
        </View>
      ) : null}
    </View>
  );
}
