import type { CSSProperties, ReactNode } from 'react';
import { useI18n } from '../../../i18n';
import { WALL_LOW_THRESHOLD } from '../../../ui/match/GameStatusBar';
import { SEAT_COLOR } from '../../../ui/match/seatColor';
import { GLASS, glassStyle, quietButtonStyle } from '../../../ui/match/tableGlass';
import { TutorialTarget } from '../../../ui/tutorial/TargetRegistry';

interface StatusPillProps {
  windGlyph: string;
  name: string;
  wallCount: number;
  /**
   * Tiles left in the dead wall (gang replacements), so the stacks still
   * standing when the live wall runs dry are accounted for — "0 left ·
   * 14 dead". Desktop shows it throughout; the compact pill only once
   * the live count is low, where it matters and where the row has the
   * room — unless `deadAlways` (phone portrait: the pill carries no name
   * and no turn segment, and the plate's own "14 dead" is ~5 px there,
   * so "69 left · 14 dead" is the one legible dead count on the phone —
   * round-5 critic).
   */
  deadCount?: number | undefined;
  deadAlways?: boolean | undefined;
  isMyTurn: boolean;
  needsDraw: boolean;
  turnCountdown: number | null;
  onPress: () => void;
  compact: boolean;
  /**
   * Render the turn chip (default). Phone portrait passes false: the
   * turn state lives in the action tray under the hand (`TurnChip`),
   * so the chrome pill carries only the wind disc and the wall count.
   */
  showTurn?: boolean | undefined;
  /**
   * Register the turn segment as the `turn-countdown` lesson target
   * (default). The shell passes false while its footer turn chip carries
   * the same id — two live registrations of one id flip-flop the
   * registry on every commit and the coach-mark ring with them.
   */
  turnTarget?: boolean | undefined;
  /** The upright phone's plain row: no ground, rim or shadow until it is touched. */
  quiet?: boolean | undefined;
  style?: CSSProperties | undefined;
}

/**
 * Top status pill — the user's seat wind in a coral disc, display
 * name, live wall count and the turn indicator (with the countdown
 * when a turn timer is armed). Mirrors `GameStatusBar`'s content in
 * the glass language; the whole pill opens the players sheet.
 */
export function StatusPill({
  windGlyph,
  name,
  wallCount,
  deadCount,
  deadAlways = false,
  isMyTurn,
  needsDraw,
  turnCountdown,
  onPress,
  compact,
  showTurn = true,
  turnTarget = true,
  quiet = false,
  style,
}: StatusPillProps) {
  const { m, locale } = useI18n();
  /** The quiet row has no room for the spaces around a Chinese count. */
  const count = (text: string) => (quiet && locale !== 'en' ? text.replaceAll(' ', '') : text);
  const low = wallCount <= WALL_LOW_THRESHOLD;
  return (
    <button
      type="button"
      aria-label={m.openPlayersWith(wallCount, isMyTurn)}
      onClick={onPress}
      className={quiet ? 'mj-quiet-btn' : 'mj-glass-btn'}
      style={(quiet ? quietButtonStyle : glassStyle)({
        borderRadius: quiet ? 12 : 999,
        display: 'inline-flex',
        alignItems: 'center',
        // The quiet row shares 320 px with three buttons, in any system font.
        gap: quiet ? 4 : compact ? 8 : 10,
        padding: quiet ? 0 : compact ? '6px 12px 6px 6px' : '7px 16px 7px 7px',
        cursor: 'pointer',
        pointerEvents: 'auto',
        // Desktop: room for the 240 px name beside the count, the dead
        // tally and the turn segment — the chrome row's toast slot is
        // flex and the far seat's badge projects lower, so nothing is
        // crowded out.
        maxWidth: compact ? 260 : 620,
        minHeight: 44,
        ...style,
      })}
    >
      <span
        style={{
          width: quiet ? 24 : 30,
          height: quiet ? 24 : 30,
          borderRadius: quiet ? 6 : 15,
          background: SEAT_COLOR.bottom,
          color: GLASS.goldInk,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontFamily: GLASS.serif,
          fontWeight: 700,
          fontSize: 15,
          flexShrink: 0,
          boxShadow: quiet ? undefined : '0 2px 8px rgba(0,0,0,0.3)',
        }}
      >
        {windGlyph}
      </span>
      {compact ? null : (
        <>
          <span
            style={{
              fontFamily: GLASS.font,
              fontWeight: 500,
              fontSize: 14,
              color: GLASS.text,
              // The pill has 460 px on desktop; 160 truncated most
              // generated names ("Quick…") with 300 px to spare.
              maxWidth: 240,
              minWidth: 0,
              flexShrink: 1,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {name}
          </span>
          <span
            style={{ width: 1, height: 18, background: 'rgba(244,238,225,0.16)', flexShrink: 0 }}
          />
        </>
      )}
      <span
        aria-label={m.tilesInWall(wallCount)}
        style={{
          fontFamily: GLASS.font,
          fontSize: compact && !quiet ? 11 : 12,
          fontWeight: 600,
          letterSpacing: quiet ? 0 : 0.2,
          fontVariantNumeric: 'tabular-nums',
          color: low ? '#f0a08e' : quiet ? GLASS.text : GLASS.text2,
          whiteSpace: 'nowrap',
          flexShrink: 0,
        }}
      >
        {count(m.tilesLeft(wallCount))}
      </span>
      {deadCount !== undefined && deadCount > 0 && (!compact || low || deadAlways) ? (
        <span
          aria-label={m.tilesInDeadWall(deadCount)}
          style={{
            fontFamily: GLASS.font,
            fontSize: compact && !quiet ? 11 : 12,
            fontWeight: quiet ? 500 : 600,
            letterSpacing: quiet ? 0 : 0.2,
            fontVariantNumeric: 'tabular-nums',
            color: quiet ? GLASS.text2 : GLASS.gold,
            opacity: quiet ? 1 : 0.88,
            whiteSpace: 'nowrap',
            flexShrink: 0,
          }}
        >
          · {count(m.deadTiles(deadCount))}
        </span>
      ) : null}
      {isMyTurn && showTurn ? (
        <MaybeTarget enabled={turnTarget}>
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '3px 9px',
              borderRadius: 999,
              background: 'rgba(216,168,90,0.16)',
              border: '1px solid rgba(216,168,90,0.5)',
              whiteSpace: 'nowrap',
              flexShrink: 0,
            }}
          >
            <span
              aria-label={m.yourTurn}
              className="mj-pulse"
              style={{
                width: 7,
                height: 7,
                borderRadius: 4,
                background: GLASS.gold,
                boxShadow: '0 0 8px rgba(216,168,90,0.9)',
              }}
            />
            <span
              aria-label={turnCountdown !== null ? m.secondsLeft(turnCountdown) : m.noTurnTimer}
              style={{
                fontFamily: GLASS.font,
                fontSize: compact ? 11 : 12,
                fontWeight: 600,
                letterSpacing: 0.2,
                color: GLASS.gold,
              }}
            >
              {compact
                ? needsDraw
                  ? m.draw
                  : m.discard
                : needsDraw
                  ? m.yourTurnDraw
                  : m.yourTurnDiscard}
              {turnCountdown !== null ? ` · ${m.countdown(turnCountdown)}` : ''}
            </span>
          </span>
        </MaybeTarget>
      ) : null}
    </button>
  );
}

/**
 * The pill's turn segment is the `turn-countdown` lesson target only
 * while the shell has no footer turn chip carrying that id (two live
 * registrations of one id flip-flop the registry — and the coach-mark
 * ring — on every commit). Otherwise the segment renders bare, so the
 * DOM holds exactly one element tagged with the id.
 */
function MaybeTarget({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  return enabled ? <TutorialTarget id="turn-countdown">{children}</TutorialTarget> : children;
}
