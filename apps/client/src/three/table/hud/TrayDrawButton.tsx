import type { CSSProperties, MouseEventHandler, ReactNode } from 'react';
import { GLASS } from '../../../ui/match/tableGlass';

/** The widest it gets, on a phone unfolded to the size of a small tablet. */
export const TRAY_DRAW_MAX_W = 240;

/** The countdown under the turn in portrait's tray, on the button or beside no button. */
export const trayTimeStyle: CSSProperties = {
  fontSize: 14,
  lineHeight: '18px',
  fontWeight: 700,
  fontVariantNumeric: 'tabular-nums',
};

interface TrayDrawButtonProps {
  testID: string;
  /** Spoken name. */
  label: string;
  title?: string | undefined;
  text: ReactNode;
  time: string | null;
  onDraw: MouseEventHandler<HTMLElement>;
}

/**
 * Draw in portrait's tray: the one solid gold control there, as wide as its
 * half of the row. Resting and zoomed views share it, so it stays the same size
 * in the same place.
 */
export function TrayDrawButton({ testID, label, title, text, time, onDraw }: TrayDrawButtonProps) {
  return (
    <button
      type="button"
      data-testid={testID}
      aria-label={label}
      title={title}
      onClick={onDraw}
      className="mj-glass-btn"
      style={{
        appearance: 'none',
        width: '100%',
        minHeight: 56,
        padding: '8px 12px',
        border: 0,
        borderRadius: 12,
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        background: GLASS.gold,
        color: GLASS.goldInk,
        fontFamily: GLASS.font,
        textAlign: 'center',
        cursor: 'pointer',
        pointerEvents: 'auto',
        touchAction: 'manipulation',
      }}
    >
      <span style={{ fontSize: 14, lineHeight: '18px', fontWeight: 700 }}>{text}</span>{' '}
      {time === null ? null : <span style={trayTimeStyle}>{time}</span>}
    </button>
  );
}
