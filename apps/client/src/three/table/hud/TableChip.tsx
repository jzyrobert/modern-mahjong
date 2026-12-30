import type { Tile as MTile, Seat, Wind } from '@mahjong/game-logic';
import type { CSSProperties } from 'react';
import { useI18n } from '../../../i18n';
import { tileName } from '../../../i18n/tiles';
import { GLASS } from '../../../ui/match/tableGlass';
import { Tile } from '../../../ui/Tile';
import { useTableMarks } from '../../../ui/tableMarks';
import type { BrowsePointerHandlers } from '../browseDiscards';
import { NO_LONG_PRESS_MENU } from './HitTargets';

export interface TableChipProps {
  /** Newest discard of the hand or the one being read, null before the first. */
  lastDiscard: { tile: MTile; from: Seat } | null;
  lastDiscardName: string | null;
  lastDiscardColour: string | null;
  lastDiscardIsYou: boolean;
  dealerName: string;
  dealerIsYou: boolean;
  prevailingWind: Wind;
  /** Sliding up from here reads the earlier discards. Omit when there are none to read. */
  browse?: BrowsePointerHandlers | undefined;
}

/** The tile, CSS px, its visible thickness included. */
export const TABLE_CHIP_TILE = { width: 38, height: 52 } as const;

/** At most two lines, so that a long name wraps before it is cut. */
export const twoLines: CSSProperties = {
  display: '-webkit-box',
  WebkitBoxOrient: 'vertical',
  WebkitLineClamp: 2,
  overflow: 'hidden',
  overflowWrap: 'anywhere',
};
const quietLine: CSSProperties = {
  ...twoLines,
  fontSize: 12,
  lineHeight: '16px',
  fontWeight: 500,
  color: GLASS.text2,
};
const strongLine: CSSProperties = {
  ...twoLines,
  fontSize: 14,
  lineHeight: '18px',
  fontWeight: 600,
  color: GLASS.text,
};

/**
 * One half of portrait's action tray: the newest discard as an upright tile,
 * with who threw it over what it is. It is the one place on the phone where
 * the last discard reads without zooming (the far river's tiles are ~22 px and
 * upside down). Before the first discard it names the dealer who opens and the
 * prevailing wind. Pure display, so it has no ground or rim of its own. Two
 * small arrows beside the tile tell that it can be turned back to earlier
 * discards (`useDiscardBrowser`).
 */
export function TableChip({
  lastDiscard,
  lastDiscardName,
  lastDiscardColour,
  lastDiscardIsYou,
  dealerName,
  dealerIsYou,
  prevailingWind,
  browse,
}: TableChipProps) {
  const { m, locale } = useI18n();
  const marks = useTableMarks();
  const english = locale === 'en';
  const round = english ? `${marks.wind[prevailingWind]} ${m.round}` : m.windRound(prevailingWind);
  const discarder = lastDiscardIsYou ? null : (lastDiscardName ?? m.seat(lastDiscard?.from ?? 0));
  const who = lastDiscard ? m.discarded(discarder) : m.opens(dealerIsYou ? null : dealerName);
  const what = lastDiscard ? tileName(lastDiscard.tile, locale) : round;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for form controls.
    <div
      role="group"
      data-testid="table-chip"
      aria-label={lastDiscard ? `${who} ${what}` : `${who} · ${what}`}
      {...browse}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        minWidth: 0,
        maxWidth: '100%',
        fontFamily: GLASS.font,
        ...(browse
          ? {
              pointerEvents: 'auto',
              touchAction: 'pinch-zoom',
              cursor: 'ns-resize',
              ...NO_LONG_PRESS_MENU,
            }
          : { pointerEvents: 'none' }),
      }}
    >
      {lastDiscard ? (
        <span
          aria-hidden="true"
          style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}
        >
          <span data-testid="table-chip-tile">
            <Tile tile={lastDiscard.tile} {...TABLE_CHIP_TILE} />
          </span>
          {/* Its room is there from the first discard, so the words never move. */}
          <svg
            aria-hidden="true"
            data-testid="table-chip-browse"
            width="7"
            height="18"
            viewBox="0 0 7 18"
            fill="none"
            stroke={GLASS.text2}
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{ visibility: browse ? 'visible' : 'hidden' }}
          >
            <path d="M1 5l2.5-3L6 5M1 13l2.5 3L6 13" />
          </svg>
        </span>
      ) : english ? (
        <span
          aria-hidden="true"
          style={{
            width: 24,
            flexShrink: 0,
            fontFamily: GLASS.serif,
            fontSize: 20,
            lineHeight: '24px',
            fontWeight: 700,
            textAlign: 'center',
            color: GLASS.text2,
          }}
        >
          {marks.dealer}
        </span>
      ) : null}
      <span
        data-testid="table-chip-text"
        style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}
      >
        <span style={quietLine}>
          {lastDiscard ? (
            <span
              aria-hidden="true"
              style={{
                display: 'inline-block',
                width: 6,
                height: 6,
                marginRight: 6,
                borderRadius: 3,
                verticalAlign: 'middle',
                background: lastDiscardColour ?? GLASS.text2,
              }}
            />
          ) : null}
          {who}
        </span>
        <span style={strongLine}>{what}</span>
      </span>
    </div>
  );
}
