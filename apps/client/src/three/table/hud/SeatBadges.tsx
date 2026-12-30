import type { Seat, Wind } from '@mahjong/game-logic';
import type { CSSProperties } from 'react';
import { useI18n } from '../../../i18n';
import type { MatchMessages } from '../../../i18n/match';
import { type LobbyState, nameForSeat } from '../../../state/game';
import { oppIdentity } from '../../../ui/match/oppIdentity';
import { type Position, SEAT_COLOR } from '../../../ui/match/seatColor';
import { GLASS, glassStyle } from '../../../ui/match/tableGlass';
import { DealerMark, WindMark } from '../../../ui/tableMarks';
import { computeInitials } from '../../../util';

export interface SeatBadgeModel {
  seat: Seat;
  position: Position;
  seatWind: Wind;
  score: number;
  isDealer: boolean;
  isActive: boolean;
  aboutToDraw: boolean;
  drawCountdown: number | null;
  turnCountdown: number | null;
  isYou: boolean;
}

interface SeatBadgeProps {
  model: SeatBadgeModel;
  lobby: LobbyState | null;
  compact: boolean;
  /**
   * Portrait seat strip / landscape rows: three badges share a 388 px
   * row, so the name clamps tighter and the dealer 莊 chip is one size
   * down, inline after the wind glyph.
   */
  dense?: boolean | undefined;
  /**
   * Fills the width its flex parent grants (the portrait footer): the
   * name ellipsises to whatever is left after the disc, wind glyph and
   * dealer chip, so a long name never runs under the sort control.
   */
  fluid?: boolean | undefined;
  /**
   * First word of the name only ("Silent Fox" → "Silent"): the portrait
   * footer on a 360 px phone leaves the fluid badge ~55 px of name after
   * the disc, wind glyph and dealer chip, where a full name ellipsised
   * to two or three letters (round-6).
   */
  shortName?: boolean | undefined;
  /**
   * Disc + wind glyph only (no name / score line, no dealer chip): the
   * portrait seat strip while a claim toast holds its row on a short
   * phone — the three badges shrink to ~30 px discs at the row's ends
   * instead of fading out for the whole toast hold (round-6).
   */
  glyphOnly?: boolean | undefined;
  style?: CSSProperties | undefined;
}

/** The countdown that matters for the seat now, otherwise its points. */
export function seatStatusLine(model: SeatBadgeModel, m: MatchMessages): string {
  if (!model.isActive && model.aboutToDraw && model.drawCountdown !== null)
    return m.drawingIn(model.drawCountdown);
  if (model.isActive && model.turnCountdown !== null)
    return m.shortSecondsLeft(model.turnCountdown);
  return m.points(model.score);
}

/**
 * Glass seat badge — initials disc in the seat colour, name, seat wind,
 * score line (or the live countdown), dealer ribbon and an active-turn
 * gold ring. Content logic mirrors `PlayerBadge`; positions are set by
 * the shell (projected from each seat's world anchor).
 */
export function SeatBadge({
  model,
  lobby,
  compact,
  dense = false,
  fluid = false,
  shortName = false,
  glyphOnly = false,
  style,
}: SeatBadgeProps) {
  const { m } = useI18n();
  const { name, botLabel } = oppIdentity(lobby, model.seat, m);
  const fullName = model.isYou ? nameForSeat(lobby, model.seat, m.seat) : name;
  const initials = computeInitials(fullName);
  const discSize = dense ? 24 : compact ? 26 : 30;
  const discFontSize = compact ? 11 : 12;
  const displayName = shortName ? (fullName.split(/\s+/)[0] ?? fullName) : fullName;
  const colour = SEAT_COLOR[model.position];
  const cue = !model.isActive && model.aboutToDraw;
  return (
    <div
      className="mj-hud-fade"
      // Tutorial coach cards keep off the opponents' badges (their turn
      // state is what a "watch the bots" step points at); the user's own
      // badge is ordinary chrome a card may cover whole.
      data-seat-badge={model.isYou ? 'you' : 'opponent'}
      aria-label={m.seatBadge({ ...model, wind: model.seatWind, name: fullName })}
      style={glassStyle({
        position: 'relative',
        display: 'inline-flex',
        alignItems: 'center',
        gap: dense ? 6 : compact ? 8 : 10,
        padding: glyphOnly
          ? 3
          : dense
            ? '2px 9px 2px 4px'
            : compact
              ? '5px 10px 5px 5px'
              : '6px 12px 6px 6px',
        borderRadius: 999,
        minWidth: 0,
        maxWidth: fluid ? '100%' : dense ? (model.isDealer ? 150 : 132) : undefined,
        border: model.isActive
          ? '1px solid #D8A85A'
          : cue
            ? '1px solid rgba(216,168,90,0.48)'
            : GLASS.border,
        boxShadow: GLASS.shadow,
        transition: 'border-color 240ms ease-out, box-shadow 240ms ease-out',
        pointerEvents: 'none',
        ...style,
      })}
    >
      <span
        style={{
          position: 'relative',
          width: discSize,
          height: discSize,
          borderRadius: 999,
          background: colour,
          filter: 'saturate(0.68)',
          color: GLASS.goldInk,
          fontFamily: glyphOnly ? GLASS.serif : GLASS.font,
          fontWeight: 700,
          fontSize: discFontSize,
          lineHeight: 1,
          letterSpacing: 0,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
          boxShadow: 'inset 0 -1px 0 rgba(0,0,0,0.2)',
        }}
      >
        {glyphOnly ? <WindMark wind={model.seatWind} /> : initials}
      </span>
      {glyphOnly ? null : (
        <span
          style={{
            display: 'flex',
            flexDirection: 'column',
            lineHeight: dense ? 1.08 : 1.15,
            minWidth: 0,
            flex: fluid ? '1 1 auto' : undefined,
          }}
        >
          <span style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
            <span
              style={{
                fontFamily: GLASS.font,
                fontWeight: 600,
                fontSize: dense ? 12 : compact ? 12.5 : 13.5,
                color: GLASS.text,
                maxWidth: fluid ? undefined : dense ? 56 : compact ? 96 : 110,
                minWidth: 0,
                flex: fluid ? '0 1 auto' : undefined,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {displayName}
            </span>
            <span
              style={{
                fontFamily: GLASS.serif,
                fontSize: compact ? 12 : 14,
                fontWeight: 700,
                ...(dense ? { lineHeight: 1 } : {}),
                color: model.isDealer ? '#f0a08e' : GLASS.gold,
                flexShrink: 0,
              }}
            >
              <WindMark wind={model.seatWind} />
            </span>
            {dense && model.isDealer ? (
              // Dense rows carry the same 莊 chip as the full badge, one
              // size down, at the end of the name line — a dot on the
              // avatar read as a rendering glitch at this size.
              <span
                aria-label={m.dealer}
                style={{
                  flexShrink: 0,
                  padding: '1px 4px',
                  borderRadius: 5,
                  lineHeight: 1.2,
                  background: GLASS.red,
                  color: 'white',
                  fontFamily: GLASS.serif,
                  fontSize: 9,
                  fontWeight: 700,
                  boxShadow: '0 1px 4px rgba(177,77,58,0.45)',
                }}
              >
                <DealerMark />
              </span>
            ) : null}
            {botLabel && !compact ? (
              <span
                style={{
                  fontFamily: GLASS.font,
                  fontSize: 11,
                  fontWeight: 600,
                  color: GLASS.text2,
                  letterSpacing: 0.2,
                }}
              >
                {botLabel}
              </span>
            ) : null}
          </span>
          <span
            style={{
              fontFamily: GLASS.font,
              fontSize: compact ? 11 : 12,
              fontWeight: 600,
              letterSpacing: 0.2,
              color:
                cue || (model.isActive && model.turnCountdown !== null)
                  ? GLASS.gold
                  : 'rgba(244,238,225,0.78)',
              whiteSpace: 'nowrap',
            }}
          >
            {seatStatusLine(model, m)}
          </span>
        </span>
      )}
      {model.isDealer && !dense && !glyphOnly ? (
        <span
          aria-label={m.dealer}
          style={{
            marginLeft: 2,
            flexShrink: 0,
            padding: '2px 6px',
            borderRadius: 6,
            background: GLASS.red,
            color: 'white',
            fontFamily: GLASS.serif,
            fontSize: compact ? 10 : 11,
            fontWeight: 700,
            boxShadow: '0 2px 6px rgba(177,77,58,0.45)',
          }}
        >
          <DealerMark />
        </span>
      ) : null}
    </div>
  );
}
