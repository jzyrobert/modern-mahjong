import type { Seat, Wind } from '@mahjong/game-logic';
import { TILE_FONT, useFontDrawsTileInk } from './tileInkFont';
import { WIND_GLYPH } from './winds';

/** The short marks beside players and on the table. */
export interface TableMarks {
  wind: Readonly<Record<Wind, string>>;
  dealer: string;
}

const CHARACTERS: TableMarks = { wind: WIND_GLYPH, dealer: '莊' };
const LETTERS: TableMarks = { wind: { E: 'E', S: 'S', W: 'W', N: 'N' }, dealer: 'D' };

/** Characters, or letters for a system whose fonts have no Chinese. */
export function tableMarks(chineseFont: boolean): TableMarks {
  return chineseFont ? CHARACTERS : LETTERS;
}

/** Whether this system can show Chinese text. Yes on native and in the exported page. */
export function useChineseFont(): boolean {
  return useFontDrawsTileInk(TILE_FONT);
}

export function useTableMarks(): TableMarks {
  return tableMarks(useChineseFont());
}

/** A wind's mark, to go inside a `Text` or `<span>` that styles it. */
export function WindMark({ wind }: { wind: Wind }) {
  return <>{useTableMarks().wind[wind]}</>;
}

const SEAT_WINDS = ['E', 'S', 'W', 'N'] as const;

/**
 * The mark of a seat rather than of its wind this hand: seat 0 is always East,
 * seat 1 South, and so on, whoever deals.
 */
export function SeatMark({ seat }: { seat: Seat }) {
  return <WindMark wind={SEAT_WINDS[seat]} />;
}

/** The dealer's mark, to go inside a `Text` or `<span>` that styles it. */
export function DealerMark() {
  return <>{useTableMarks().dealer}</>;
}
