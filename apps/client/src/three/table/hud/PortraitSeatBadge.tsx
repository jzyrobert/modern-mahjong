import type { CSSProperties } from 'react';
import { useI18n } from '../../../i18n';
import { type LobbyState, nameForSeat } from '../../../state/game';
import { oppIdentity } from '../../../ui/match/oppIdentity';
import { SEAT_COLOR } from '../../../ui/match/seatColor';
import { GLASS } from '../../../ui/match/tableGlass';
import { MENU } from '../../../ui/menu/palette';
import { DealerMark, WindMark } from '../../../ui/tableMarks';
import { type SeatBadgeModel, seatStatusLine } from './SeatBadges';

interface PortraitSeatBadgeProps {
  model: SeatBadgeModel;
  lobby: LobbyState | null;
  /** First word of the name only, where the cell is narrow. */
  shortName?: boolean | undefined;
  /** The wind marker alone, while a claim toast or a claim row needs the space. */
  glyphOnly?: boolean | undefined;
  style?: CSSProperties | undefined;
}

/** Side of the wind marker, CSS px. */
export const SEAT_MARKER = 20;

const oneLine: CSSProperties = {
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
};

/**
 * One cell of the upright phone's score strip, and the user's own badge there:
 * the seat's wind on its colour, then the name over the points. The cell has no
 * ground of its own. A line in the seat's colour under the text marks the turn,
 * at half strength while that player is about to draw.
 */
export function PortraitSeatBadge({
  model,
  lobby,
  shortName = false,
  glyphOnly = false,
  style,
}: PortraitSeatBadgeProps) {
  const { m } = useI18n();
  const fullName = model.isYou
    ? nameForSeat(lobby, model.seat, m.seat)
    : oppIdentity(lobby, model.seat, m).name;
  const colour = SEAT_COLOR[model.position];
  const cue = !model.isActive && model.aboutToDraw;
  return (
    <div
      className="mj-hud-fade"
      data-seat-badge={model.isYou ? 'you' : 'opponent'}
      aria-label={m.seatBadge({ ...model, wind: model.seatWind, name: fullName })}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        height: 32,
        minWidth: 0,
        maxWidth: '100%',
        boxSizing: 'border-box',
        color: GLASS.text,
        fontFamily: GLASS.font,
        pointerEvents: 'none',
        ...style,
      }}
    >
      <span
        style={{
          width: SEAT_MARKER,
          height: SEAT_MARKER,
          borderRadius: 6,
          background: colour,
          color: GLASS.goldInk,
          fontFamily: GLASS.serif,
          fontWeight: 700,
          fontSize: 13,
          lineHeight: 1,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
        }}
      >
        <WindMark wind={model.seatWind} />
      </span>
      {glyphOnly ? null : (
        <span
          style={{
            position: 'relative',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            height: '100%',
            minWidth: 0,
          }}
        >
          <span style={{ display: 'flex', alignItems: 'baseline', gap: 4, minWidth: 0 }}>
            <span
              style={{
                ...oneLine,
                fontSize: 12,
                lineHeight: '15px',
                fontWeight: model.isActive ? 700 : 600,
              }}
            >
              {shortName ? (fullName.split(/\s+/)[0] ?? fullName) : fullName}
            </span>
            {model.isDealer ? (
              <span
                aria-label={m.dealer}
                style={{
                  flexShrink: 0,
                  color: MENU.redHi,
                  fontFamily: GLASS.serif,
                  fontSize: 12,
                  lineHeight: '15px',
                  fontWeight: 700,
                }}
              >
                <DealerMark />
              </span>
            ) : null}
          </span>
          <span
            style={{
              ...oneLine,
              fontSize: 11,
              lineHeight: '14px',
              fontWeight: 500,
              fontVariantNumeric: 'tabular-nums',
              color: model.isActive || cue ? GLASS.text : GLASS.text2,
            }}
          >
            {seatStatusLine(model, m)}
          </span>
          {model.isActive || cue ? (
            <span
              data-seat-turn={model.isActive ? 'active' : 'next'}
              style={{
                position: 'absolute',
                left: 0,
                right: 0,
                bottom: 0,
                height: 2,
                borderRadius: 1,
                background: colour,
                opacity: cue ? 0.5 : 1,
              }}
            />
          ) : null}
        </span>
      )}
    </div>
  );
}
