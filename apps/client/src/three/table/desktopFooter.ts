import type { ClaimOffer } from '../../ui/match/claimOffer';

/** The claim strip's two sizes on desktop (`ClaimBar`). */
export type StripSize = 'large' | 'footer';

/** Px between the columns of the footer, and between the controls in its centre. */
export const FOOTER_GAP = 12;
/** The player's own badge at its widest: a long name, the wind and the dealer's mark. */
export const OWN_BADGE_W = 224;
/** The sort control in its longest language. */
const SORT_W = 236;
/** The turn chip, without and with a countdown. */
const TURN_CHIP = { plain: 210, timed: 250 };
/** The ready-hand badge: with its tiles, and low with only their number. */
const READY = { base: 150, tile: 36, count: 116 };

/**
 * Px of each part of the claim strip, for the widest fonts. `footer` goes
 * without the copies of the offered tile and the runs' heading, which that size
 * drops by itself when it is short of room.
 */
const STRIP = {
  large: { frame: 98, peng: 192, gang: 222, chi: 196, run: 90, runs: 60, win: 230, pass: 108 },
  footer: { frame: 58, peng: 78, gang: 78, chi: 124, run: 60, runs: 0, win: 156, pass: 72 },
};
const STRIP_GAP = 8;

export function claimStripWidth(offer: ClaimOffer, size: StripSize): number {
  const px = STRIP[size];
  const runs = offer.chi.length;
  const parts = [
    offer.peng ? px.peng : 0,
    runs > 1 ? px.runs + runs * px.run : runs === 1 ? px.chi : 0,
    offer.gang ? px.gang : 0,
    offer.huFaan === null ? 0 : px.win,
    offer.pass ? px.pass : 0,
  ].filter((w) => w > 0);
  return px.frame + parts.reduce((sum, w) => sum + w, 0) + STRIP_GAP * (parts.length - 1);
}

export interface DesktopFooterFit {
  /** The ready-hand badge is the low one that only counts its tiles. */
  countOnly: boolean;
  strip: StripSize;
  sort: boolean;
}

interface FooterContents {
  /** Px right of the player's own badge. */
  room: number;
  /** Px the sort control stops short of the row's end. */
  sortInset: number;
  waits: number;
  offer: ClaimOffer | null;
  /** The space under the hand holds the large strip. */
  tall: boolean;
  /** The turn chip in the row, if any. */
  turn: keyof typeof TURN_CHIP | null;
}

/**
 * What the desktop footer shows so that nothing in it overlaps. It gives up, in
 * this order: the names of the winning tiles, the large claim strip, and the sort
 * control. Every answer to a claim stays; the low strip tightens by itself.
 */
export function desktopFooterFit({
  room,
  sortInset,
  waits,
  offer,
  tall,
  turn,
}: FooterContents): DesktopFooterFit {
  const besideSort = room - SORT_W - sortInset - FOOTER_GAP;
  const fits = (countOnly: boolean, strip: StripSize) => {
    const parts = [
      waits > 0 ? (countOnly ? READY.count : READY.base + waits * READY.tile) : 0,
      offer ? claimStripWidth(offer, strip) : turn ? TURN_CHIP[turn] : 0,
    ].filter((w) => w > 0);
    const gaps = FOOTER_GAP * Math.max(0, parts.length - 1);
    return parts.reduce((sum, w) => sum + w, gaps) <= besideSort;
  };
  for (const strip of tall ? (['large', 'footer'] as const) : (['footer'] as const)) {
    for (const countOnly of waits > 0 ? [false, true] : [false]) {
      if (fits(countOnly, strip)) return { countOnly, strip, sort: true };
    }
  }
  return { countOnly: waits > 0, strip: 'footer', sort: false };
}
