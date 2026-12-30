import { describe, expect, it } from 'vitest';
import type { ClaimOffer } from '../../ui/match/claimOffer';
import { claimStripWidth, desktopFooterFit, FOOTER_GAP, OWN_BADGE_W } from './desktopFooter';

const NONE: ClaimOffer = { huFaan: null, gang: false, peng: false, chi: [], pass: true };
const WIN = { ...NONE, huFaan: 18 };
const run = [] as unknown as ClaimOffer['chi'][number];
/** Peng, three runs, Gang and Pass. */
const FULLEST = { ...NONE, peng: true, gang: true, chi: [run, run, run] };

const fit = (width: number, over: Partial<Parameters<typeof desktopFooterFit>[0]>) =>
  desktopFooterFit({
    room: width - 48 - OWN_BADGE_W - FOOTER_GAP,
    sortInset: 60,
    waits: 13,
    offer: null,
    tall: false,
    turn: null,
    ...over,
  });

describe('desktopFooterFit', () => {
  it.each([
    // [what, width, contents, only the count, strip, sort]
    ['a win', 960, { offer: WIN }, true, 'footer', false],
    ['a win', 1280, { offer: WIN }, true, 'footer', true],
    ['a win', 1920, { offer: WIN, tall: true }, false, 'large', true],
    ['every meld', 768, { offer: FULLEST }, true, 'footer', false],
    ['every meld', 1280, { offer: FULLEST }, true, 'footer', true],
    ['the draw', 820, { turn: 'plain' }, true, 'footer', false],
    ['the draw', 960, { turn: 'plain' }, true, 'footer', true],
    ['the draw, timed', 960, { turn: 'timed' }, true, 'footer', false],
    ['the draw', 1280, { turn: 'timed' }, true, 'footer', true],
    ['the draw, two waits', 1280, { turn: 'timed', waits: 2 }, false, 'footer', true],
    ['another turn', 960, {}, true, 'footer', true],
    ['another turn', 1280, {}, false, 'footer', true],
    [
      'every meld, not ready',
      1440,
      { offer: FULLEST, waits: 0, tall: true },
      false,
      'footer',
      true,
    ],
  ] as const)('%s at %i px', (_, width, contents, countOnly, strip, sort) => {
    expect(fit(width, contents)).toEqual({ countOnly, strip, sort });
  });

  it('leaves the low strip its least room on the narrowest desktop', () => {
    // The strip fits every answer in the 348 px it gets on a 480 px phone.
    const room = 768 - 48 - OWN_BADGE_W - FOOTER_GAP;
    expect(room - 116 - FOOTER_GAP).toBeGreaterThanOrEqual(348);
  });

  it('counts every answer in the width of the strip', () => {
    expect(claimStripWidth(FULLEST, 'footer')).toBeGreaterThan(claimStripWidth(WIN, 'footer'));
    expect(claimStripWidth(FULLEST, 'large')).toBeGreaterThan(900);
  });
});
