import type { CSSProperties } from 'react';
import { useI18n } from '../../../i18n';
import { GLASS, glassStyle } from '../../../ui/match/tableGlass';
import { TutorialTarget } from '../../../ui/tutorial/TargetRegistry';
import { HIDDEN_TEXT } from './HitTargets';
import { twoLines } from './TableChip';
import { TRAY_DRAW_MAX_W, TrayDrawButton, trayTimeStyle } from './TrayDrawButton';

export interface TurnChipProps {
  /** It is the user's turn (draw or discard). */
  isMyTurn: boolean;
  needsDraw: boolean;
  /** The same draw action as the wall. Omit when the tray is hidden. */
  onDraw?: React.MouseEventHandler<HTMLElement> | undefined;
  turnCountdown: number | null;
  /** Whose turn it is otherwise (display name), or null between turns. */
  activeName: string | null;
  /** Seat colour of the active opponent (the badge disc colour). */
  activeColour: string | null;
  /** A claim window is open (the table waits on calls, not a turn). */
  claimsOpen: boolean;
  style?: CSSProperties | undefined;
  /**
   * `tray` — its half of portrait's action tray. `large` — the desktop
   * footer cue (48 px, 13 px label). `dense` — the phone-landscape
   * footer (34 px) beside the 30 px sort segments.
   */
  size: 'tray' | 'large' | 'dense';
  /** Tray: a ready-hand badge is over it, which leaves 36 px for the turn and its time. */
  low?: boolean | undefined;
}

/**
 * `Your turn · draw` in a cell that may be too narrow for it. The dot is
 * painted on the space where the line breaks, and a browser drops the space at
 * the end of a line, so the dot goes with it. As text it is always there.
 */
function TurnWords({ text }: { text: string }) {
  const [turn, ...rest] = text.split(' · ');
  if (rest.length === 0) return text;
  return (
    <>
      {turn}
      <span style={HIDDEN_TEXT}> ·</span>
      <span
        data-testid="turn-dot"
        style={{
          wordSpacing: 6,
          background: 'radial-gradient(circle, currentColor 1.1px, transparent 1.6px)',
        }}
      >
        {' '}
      </span>
      {rest.join(' · ')}
    </>
  );
}

/**
 * Whose move it is: `Your turn · draw / discard` with the countdown when a
 * timer is armed (the `turn-countdown` tutorial target), an opponent's name
 * with their seat colour, or a claim window. It is the Draw button too while
 * the player is to draw. In portrait's tray only that button is gold: a status
 * there is plain text beside the last discard, without a ground or a rim. The
 * tray swaps it for the claim strip / declare CTAs when the player has a call.
 */
export function TurnChip({
  isMyTurn,
  needsDraw,
  onDraw,
  turnCountdown,
  activeName,
  activeColour,
  claimsOpen,
  style,
  size,
  low = false,
}: TurnChipProps) {
  const { m } = useI18n();
  const minHeight = size === 'large' ? 48 : 34;
  const fontSize = size === 'large' ? 14 : 11.5;
  const time = isMyTurn && turnCountdown !== null ? m.countdown(turnCountdown) : null;
  const text = isMyTurn
    ? needsDraw
      ? m.yourTurnDraw
      : m.yourTurnDiscard
    : claimsOpen
      ? m.claimWindow
      : activeName
        ? m.turnOf(activeName)
        : m.between;
  const label = time === null ? text : `${text} · ${time}`;
  const dot = isMyTurn ? GLASS.gold : claimsOpen ? '#f0a08e' : (activeColour ?? GLASS.text2);
  const draw = isMyTurn && needsDraw && !claimsOpen ? onDraw : undefined;
  const spoken =
    isMyTurn && !draw
      ? turnCountdown !== null
        ? m.yourTurnLeft(turnCountdown)
        : m.yourTurn
      : label;
  if (size === 'tray') {
    if (draw) {
      return (
        <TutorialTarget id="turn-countdown" style={{ width: '100%', maxWidth: TRAY_DRAW_MAX_W }}>
          <TrayDrawButton
            testID="turn-chip"
            label={spoken}
            title={m.drawNextTile}
            text={<TurnWords text={text} />}
            time={time}
            onDraw={draw}
          />
        </TutorialTarget>
      );
    }
    const status = (
      <div
        data-testid="turn-chip"
        aria-label={spoken}
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          gap: 8,
          minHeight: 36,
          maxWidth: '100%',
          fontFamily: GLASS.font,
          color: GLASS.text,
          pointerEvents: 'none',
          ...style,
        }}
      >
        <span
          aria-hidden="true"
          style={{
            width: 8,
            height: 8,
            marginTop: 5,
            borderRadius: 4,
            flexShrink: 0,
            background: claimsOpen ? GLASS.text2 : (activeColour ?? GLASS.text2),
          }}
        />
        <span style={{ minWidth: 0 }}>
          <span style={{ ...twoLines, fontSize: 14, lineHeight: '18px', fontWeight: 600 }}>
            {isMyTurn ? <TurnWords text={text} /> : text}
            {low && time !== null ? (
              <>
                {' '}
                <span style={trayTimeStyle}>{time}</span>
              </>
            ) : null}
          </span>
          {!low && time !== null ? (
            <>
              {' '}
              <span style={{ ...trayTimeStyle, display: 'block' }}>{time}</span>
            </>
          ) : null}
        </span>
      </div>
    );
    return isMyTurn ? (
      <TutorialTarget id="turn-countdown" style={{ maxWidth: '100%' }}>
        {status}
      </TutorialTarget>
    ) : (
      status
    );
  }
  const Chip = draw ? 'button' : 'div';
  const chip = (
    <Chip
      type={draw ? 'button' : undefined}
      className={draw ? 'mj-glass-btn' : undefined}
      onClick={draw}
      title={draw ? m.drawNextTile : undefined}
      data-testid="turn-chip"
      aria-label={spoken}
      style={glassStyle({
        display: 'inline-flex',
        alignItems: 'center',
        gap: size === 'dense' ? 7 : 9,
        padding: size === 'large' ? '0 22px 0 16px' : '0 12px 0 10px',
        minHeight,
        borderRadius: 999,
        border: isMyTurn ? '1px solid rgba(216,168,90,0.75)' : GLASS.border,
        background: draw ? GLASS.gold : isMyTurn ? 'rgba(216,168,90,0.14)' : GLASS.bg,
        boxShadow: isMyTurn
          ? '0 0 0 1px rgba(216,168,90,0.16), 0 6px 18px rgba(0,0,0,0.28)'
          : GLASS.shadow,
        pointerEvents: draw ? 'auto' : 'none',
        cursor: draw ? 'pointer' : undefined,
        touchAction: draw ? 'manipulation' : undefined,
        whiteSpace: 'nowrap',
        ...style,
      })}
    >
      {draw ? (
        <svg
          aria-hidden="true"
          width="16"
          height="16"
          viewBox="0 0 18 18"
          fill="none"
          stroke={GLASS.goldInk}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M9 2v10m-4-4 4 4 4-4M3 16h12" />
        </svg>
      ) : (
        <span
          className={isMyTurn ? 'mj-pulse' : undefined}
          style={{
            width: size === 'large' ? 10 : 8,
            height: size === 'large' ? 10 : 8,
            borderRadius: 5,
            background: dot,
            boxShadow: isMyTurn ? '0 0 10px rgba(216,168,90,0.9)' : 'none',
            flexShrink: 0,
          }}
        />
      )}
      <span
        style={{
          fontFamily: GLASS.font,
          fontSize,
          fontWeight: draw ? 700 : 600,
          letterSpacing: 0.2,
          color: draw ? GLASS.goldInk : isMyTurn ? GLASS.gold : GLASS.text,
        }}
      >
        {label}
      </span>
    </Chip>
  );
  return isMyTurn ? <TutorialTarget id="turn-countdown">{chip}</TutorialTarget> : chip;
}
