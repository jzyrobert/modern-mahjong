import type { CSSProperties } from 'react';
import { useI18n } from '../../../i18n';
import { GLASS, glassStyle } from '../../../ui/match/tableGlass';
import { TutorialTarget } from '../../../ui/tutorial/TargetRegistry';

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
   * `default` — the portrait tray pill (40 px). `large` — the desktop
   * footer cue (48 px, 13 px label). `dense` — the phone-landscape
   * footer (34 px) beside the 30 px sort segments.
   */
  size?: 'default' | 'large' | 'dense' | undefined;
}

/**
 * The portrait action tray's idle occupant: one glass pill that says
 * whose move it is. The user's turn is gold (pulsing dot, `Your turn ·
 * draw / discard`, the countdown when a timer is armed — this is the
 * `turn-countdown` tutorial target on phones, where the status pill in
 * the chrome row carries only the wind and the wall count); an
 * opponent's turn shows their seat colour and name; a claim window says
 * so. The tray swaps this for the claim strip / declare CTAs when the
 * player has a call, so the slot under the hand is never empty.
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
  size = 'default',
}: TurnChipProps) {
  const { m } = useI18n();
  const minHeight = size === 'large' ? 48 : size === 'dense' ? 34 : 40;
  const fontSize = size === 'large' ? 14 : size === 'dense' ? 11.5 : 13;
  const label = isMyTurn
    ? [
        needsDraw ? m.yourTurnDraw : m.yourTurnDiscard,
        ...(turnCountdown === null ? [] : [m.countdown(turnCountdown)]),
      ].join(' · ')
    : claimsOpen
      ? m.claimWindow
      : activeName
        ? m.turnOf(activeName)
        : m.between;
  const dot = isMyTurn ? GLASS.gold : claimsOpen ? '#f0a08e' : (activeColour ?? GLASS.text2);
  const draw = isMyTurn && needsDraw && !claimsOpen ? onDraw : undefined;
  const Chip = draw ? 'button' : 'div';
  const chip = (
    <Chip
      type={draw ? 'button' : undefined}
      className={draw ? 'mj-glass-btn' : undefined}
      onClick={draw}
      title={draw ? m.drawNextTile : undefined}
      data-testid="turn-chip"
      aria-label={
        isMyTurn && !draw
          ? turnCountdown !== null
            ? m.yourTurnLeft(turnCountdown)
            : m.yourTurn
          : label
      }
      style={glassStyle({
        display: 'inline-flex',
        alignItems: 'center',
        gap: size === 'dense' ? 7 : 9,
        padding:
          size === 'large' ? '0 22px 0 16px' : size === 'dense' ? '0 12px 0 10px' : '0 16px 0 12px',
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
