import { describe, expect, test } from 'vitest';
import {
  CARD_GAP,
  CARD_HEIGHT_ESTIMATE,
  CENTRE_CHROME_GAP,
  CENTRE_DRIFT_MAX,
  CENTRE_MAX_WIDTH_SHORT,
  CHROME_GAP,
  CLAIM_GAP_MIN,
  centredRoom,
  clearGrazers,
  containedIn,
  encloseStraddlers,
  FEATHER_OUT,
  FEATHER_TIGHT,
  featherFor,
  focusRect,
  GRAZE_MIN_PAD,
  GRAZE_PAD,
  HALO_OVERHANG,
  HALO_PAD,
  haloFor,
  intersectionArea,
  MAX_KEEPOUT_SHIFT,
  NARROW_STRIP_HEIGHT_ESTIMATE,
  NARROW_STRIP_HEIGHT_MIN,
  NO_OPEN_SIDES,
  NOTCH_DEPTH,
  NOTCH_MAX_GAP,
  noSideSlot,
  placeCaption,
  placeMeasured,
  placementRect,
  RING_EDGE_MARGIN,
  SIDE_GUTTER,
  SIDE_REDOCK_MIN_WIDTH,
  STRADDLE_MAX,
  STRADDLE_PAD,
  STRIP_HEIGHT_ESTIMATE,
  STRIP_HEIGHT_MIN,
  STRIP_MIN_BAND,
  STRIP_STRETCH_MAX,
  safeInset,
  sideDockRoom,
  sideIdealTop,
  slotRoom,
  stripHeightEstimate,
  trimStraddlers,
  untrimmedCardHeight,
} from './placement';

const phone = { width: 412, height: 915 };
const landscape = { width: 915, height: 412 };
const desktop = { width: 1440, height: 900 };

function inside(
  p: { left: number; top: number; width: number },
  h: number,
  vp: { width: number; height: number },
) {
  return p.left >= 0 && p.top >= 0 && p.left + p.width <= vp.width && p.top + h <= vp.height;
}

describe('claimTile', () => {
  // Measured on the 3D table, claims step 4 of 5.
  const cases = [
    {
      viewport: landscape,
      halo: { left: 330.5, top: 367, width: 254, height: 63 },
      hand: { left: 161.2, top: 287.9, width: 633.3, height: 77.6 },
      badges: [
        { left: 804.2, top: 84, width: 98.8, height: 39 },
        { left: 416.7, top: 8, width: 81.7, height: 30.8 },
        { left: 12, top: 60, width: 84, height: 39 },
      ],
      tile: { left: 376.4, top: 135.5, width: 34.3, height: 21.5 },
      height: 167,
    },
    {
      viewport: { width: 700, height: 412 },
      halo: { left: 223, top: 367, width: 254, height: 63 },
      hand: { left: 0.9, top: 287.9, width: 631.4, height: 77.4 },
      badges: [
        { left: 599.9, top: 84, width: 88.1, height: 39 },
        { left: 309, top: 8, width: 82, height: 30.8 },
        { left: 12, top: 60, width: 84, height: 39 },
      ],
      tile: { left: 241.2, top: 135.7, width: 35.6, height: 21.5 },
      height: 167,
    },
    {
      viewport: { width: 412, height: 700 },
      halo: { left: 93, top: 545, width: 226, height: 99 },
      hand: { left: 34, top: 397, width: 344, height: 153 },
      badges: [
        { left: 12, top: 64, width: 84, height: 31 },
        { left: 160, top: 64, width: 89, height: 31 },
        { left: 312, top: 64, width: 88, height: 31 },
      ],
      tile: { left: 151, top: 204, width: 26, height: 22 },
      height: 197,
    },
  ];
  const inputFor = (c: (typeof cases)[number]) => ({
    viewport: c.viewport,
    halo: c.halo,
    cardHeight: c.height,
    avoid: c.badges,
    keepOut: [c.hand],
    keepOutSoft: [c.badges],
  });

  test.each(cases)('the lesson leaves the tile in view at $viewport', (c) => {
    const input = inputFor(c);
    // Without the rule the card hides it.
    expect(intersectionArea(placementRect(placeCaption(input), input), c.tile)).toBeGreaterThan(0);
    // The same before and after the card has been measured.
    for (const cardHeight of [null, c.height]) {
      const placed = placeCaption({ ...input, cardHeight, claimTile: c.tile });
      const card = placementRect(placed, input);
      expect(placed.kind).toBe('strip');
      expect(card.top - (c.tile.top + c.tile.height)).toBeGreaterThanOrEqual(CHROME_GAP);
      expect(placed.overlapsChrome).toBe(false);
      for (const r of [...c.badges, c.hand, c.halo]) expect(intersectionArea(card, r)).toBe(0);
    }
  });

  // Measured on the 3D table, step 4 of 5 of each lesson. The right-hand
  // player's discard lies nearer the hand than the one in the claims lesson.
  test.each([
    {
      lesson: 'peng',
      halo: { left: 218.3, top: 367, width: 263.4, height: 63 },
      badges: [
        { left: 593.1, top: 84, width: 94.9, height: 39 },
        { left: 309.6, top: 8, width: 80.8, height: 30.8 },
        { left: 12, top: 60, width: 88.1, height: 39 },
      ],
    },
    {
      lesson: 'open-gang-claim',
      halo: { left: 148.3, top: 367, width: 403.4, height: 63 },
      badges: [
        { left: 592.5, top: 84, width: 95.5, height: 39 },
        { left: 305.6, top: 8, width: 88.8, height: 30.8 },
        { left: 12, top: 60, width: 91.6, height: 39 },
      ],
    },
  ])('$lesson: a band shorter than the strip estimate still holds the real strip', (c) => {
    const hand = { left: 0.9, top: 287.9, width: 631.4, height: 77.4 };
    const tile = { left: 372.7, top: 160.5, width: 37.2, height: 24.8 };
    const viewport = { width: 700, height: 412 };
    const input = inputFor({ ...c, viewport, hand, tile, height: 167 });
    const band = hand.top - (tile.top + tile.height) - 2 * CHROME_GAP;
    expect(band).toBeLessThan(stripHeightEstimate(viewport.width));
    expect(intersectionArea(placementRect(placeCaption(input), input), tile)).toBeGreaterThan(0);

    for (const cardHeight of [null, 167]) {
      const at = (stripHeight: number | null) => ({ ...input, cardHeight, stripHeight });
      // Placed as a strip first, or its height would never be known.
      const first = placeCaption({ ...at(null), claimTile: tile });
      expect(first.kind).toBe('strip');
      expect(first.room).toBeCloseTo(band, 6);
      // Measured, it stays exactly there, clear of everything.
      const measured = at(STRIP_HEIGHT_MIN);
      const placed = placeCaption({ ...measured, claimTile: tile });
      expect(placed).toEqual(first);
      const card = placementRect(placed, measured);
      expect(card.top - (tile.top + tile.height)).toBeGreaterThanOrEqual(CHROME_GAP);
      expect(placed.overlapsChrome).toBe(false);
      for (const r of [...c.badges, hand, c.halo]) expect(intersectionArea(card, r)).toBe(0);
      // A longer text that outgrows the band gives the card back, for good.
      const tooTall = at(Math.ceil(band) + 1);
      expect(placeCaption({ ...tooTall, claimTile: tile })).toEqual(placeCaption(tooTall));
    }
  });

  // Measured on the 3D table. `handTop` is the tiles' own edge, 6 px inside
  // their region, and `strip` the height with two lines of text.
  const smallPhones = {
    '568×320': {
      viewport: { width: 568, height: 320 },
      hand: { left: 20.3, top: 222.3, width: 494.6, height: 63 },
      handTop: 228.3,
      header: [
        { left: 12, top: 8, width: 89.7, height: 40 },
        { left: 109.7, top: 8, width: 38, height: 38 },
        { left: 155.7, top: 8, width: 38, height: 38 },
        { left: 344, top: 4, width: 88, height: 50 },
      ],
      // The chrome scan also reports the hand: its box, then a tile.
      scanned: [
        { left: 20.3, top: 222.3, width: 494.6, height: 63 },
        { left: 100.4, top: 228.3, width: 44, height: 51 },
      ],
      strip: STRIP_HEIGHT_MIN,
    },
    '640×360': {
      viewport: { width: 640, height: 360 },
      hand: { left: 25.6, top: 250.8, width: 554.9, height: 69.3 },
      handTop: 256.8,
      header: [
        { left: 12, top: 8, width: 89.7, height: 40 },
        { left: 109.7, top: 8, width: 38, height: 38 },
        { left: 155.7, top: 8, width: 38, height: 38 },
        { left: 380, top: 4, width: 124, height: 50 },
      ],
      scanned: [
        { left: 25.6, top: 250.8, width: 554.9, height: 69.3 },
        { left: 115.4, top: 256.8, width: 48, height: 57 },
      ],
      strip: STRIP_HEIGHT_MIN,
    },
    '320×568': {
      viewport: { width: 320, height: 568 },
      hand: { left: 0, top: 273.5, width: 320, height: 145 },
      handTop: 279.5,
      header: [
        { left: 12, top: 12, width: 152, height: 44 },
        { left: 212, top: 12, width: 44, height: 44 },
        { left: 264, top: 12, width: 44, height: 44 },
      ],
      // The zoom button over the discards, the offered one included.
      scanned: [{ left: 90.9, top: 134, width: 138.1, height: 86.8 }],
      strip: NARROW_STRIP_HEIGHT_MIN,
    },
  };
  test.each([
    {
      lesson: 'peng',
      size: '568×320' as const,
      halo: { left: 154.8, top: 289.2, width: 258.4, height: 48.8 },
      badges: [
        { left: 467.5, top: 84, width: 88.5, height: 39 },
        { left: 241, top: 8, width: 86.1, height: 30.8 },
        { left: 12, top: 60, width: 88.1, height: 39 },
      ],
      tile: { left: 306.9, top: 124.4, width: 29.3, height: 19.4 },
      height: 167,
      overBadges: false,
    },
    {
      lesson: 'open-gang-claim',
      size: '568×320' as const,
      halo: { left: 84.8, top: 289.2, width: 398.4, height: 48.8 },
      badges: [
        { left: 458.5, top: 84, width: 97.5, height: 39 },
        { left: 242.7, top: 8, width: 82.7, height: 30.8 },
        { left: 12, top: 60, width: 95.5, height: 39 },
      ],
      tile: { left: 306.9, top: 124.4, width: 29.3, height: 19.4 },
      height: 167,
      overBadges: false,
    },
    {
      lesson: 'peng',
      size: '640×360' as const,
      halo: { left: 190.8, top: 321, width: 251.4, height: 57 },
      badges: [
        { left: 539.5, top: 84, width: 88.5, height: 39 },
        { left: 277, top: 8, width: 86.1, height: 30.8 },
        { left: 12, top: 60, width: 88.1, height: 39 },
      ],
      tile: { left: 346.6, top: 140, width: 33, height: 21.8 },
      height: 167,
      overBadges: false,
    },
    {
      lesson: 'open-gang-claim',
      size: '640×360' as const,
      halo: { left: 126.9, top: 321, width: 392.3, height: 57 },
      badges: [
        { left: 530.5, top: 84, width: 97.5, height: 39 },
        { left: 278.7, top: 8, width: 82.7, height: 30.8 },
        { left: 12, top: 60, width: 95.5, height: 39 },
      ],
      tile: { left: 346.6, top: 140, width: 33, height: 21.8 },
      height: 167,
      overBadges: false,
    },
    {
      lesson: 'claims',
      size: '320×568' as const,
      halo: { left: 47.4, top: 412.5, width: 225.2, height: 99 },
      badges: [
        { left: 12, top: 64, width: 84.1, height: 30.8 },
        { left: 113.2, top: 64, width: 91.6, height: 30.8 },
        { left: 221.9, top: 64, width: 86.1, height: 30.8 },
      ],
      tile: { left: 126.2, top: 160.3, width: 16.2, height: 13.2 },
      height: 167,
      overBadges: false,
    },
    {
      lesson: 'peng',
      size: '320×568' as const,
      halo: { left: 42.7, top: 412.5, width: 234.6, height: 99 },
      badges: [
        { left: 12, top: 64, width: 81.3, height: 30.8 },
        { left: 116.8, top: 64, width: 86.1, height: 30.8 },
        { left: 226.3, top: 64, width: 81.7, height: 30.8 },
      ],
      tile: { left: 177.9, top: 174.6, width: 16.6, height: 13.5 },
      height: 188,
      // Three lines of text.
      strip: 112,
      overBadges: true,
    },
    {
      lesson: 'open-gang-claim',
      size: '320×568' as const,
      halo: { left: 12, top: 416.5, width: 296, height: 95.5 },
      badges: [
        { left: 12, top: 64, width: 88.4, height: 30.8 },
        { left: 117.8, top: 64, width: 82.7, height: 30.8 },
        { left: 217.7, top: 64, width: 90.3, height: 30.8 },
      ],
      tile: { left: 177.9, top: 174.6, width: 16.6, height: 13.5 },
      height: 167,
      overBadges: true,
    },
  ])('$lesson at $size: the strip squeezes in beside the tile', (c) => {
    const { viewport, hand, handTop, header, scanned, strip: twoLines } = smallPhones[c.size];
    const strip = c.strip ?? twoLines;
    const input = {
      ...inputFor({ ...c, viewport, hand }),
      avoid: [...header, ...scanned, ...c.badges],
    };
    for (const cardHeight of [null, c.height]) {
      const at = (stripHeight: number | null) => ({
        ...input,
        cardHeight,
        stripHeight,
        claimTile: c.tile,
      });
      // A strip before it is measured, or its height would never be known.
      expect(placeCaption(at(null)).kind).toBe('strip');
      const placed = placeCaption(at(strip));
      expect(placed.kind).toBe('strip');
      expect(placed.room).toBeGreaterThanOrEqual(strip);
      const card = placementRect(placed, at(strip));
      expect(inside(placed, card.height, viewport)).toBe(true);

      const cardBottom = card.top + card.height;
      const toTile = c.overBadges
        ? c.tile.top - cardBottom
        : card.top - (c.tile.top + c.tile.height);
      expect(toTile).toBeGreaterThanOrEqual(CLAIM_GAP_MIN);
      expect(handTop - cardBottom).toBeGreaterThanOrEqual(CLAIM_GAP_MIN);
      for (const r of [...header, c.halo]) expect(intersectionArea(card, r)).toBe(0);
      for (const badge of c.badges) {
        // Covered whole on a solid card, or not touched.
        if (c.overBadges) expect(containedIn(badge, card)).toBe(true);
        else expect(intersectionArea(card, badge)).toBe(0);
      }
      if (c.overBadges) expect(placed.overlapsChrome).toBe(true);
      if (viewport.width > viewport.height) expect(placed.overlapsChrome).toBe(false);
    }
  });

  test('a tall phone keeps the full card when it fits under the tile', () => {
    const input = {
      viewport: phone,
      halo: { left: 93, top: 760, width: 226, height: 99 },
      cardHeight: 197,
      keepOut: [{ left: 34, top: 612, width: 344, height: 153 }],
    };
    const tile = { left: 151, top: 300, width: 26, height: 22 };
    const placed = placeCaption({ ...input, claimTile: tile });
    expect(placed.kind).toBe('above');
    expect(intersectionArea(placementRect(placed, input), tile)).toBe(0);
  });

  test('with no free band the card stays where it was', () => {
    const input = inputFor(cases[0]!);
    const tile = { left: 440, top: 190, width: 36, height: 30 };
    expect(placeCaption({ ...input, claimTile: tile })).toEqual(placeCaption(input));
  });
});

describe('haloFor', () => {
  test('pads symmetrically and clamps to the origin', () => {
    expect(haloFor({ x: 100, y: 50, w: 40, h: 20 })).toEqual({
      left: 100 - HALO_PAD,
      top: 50 - HALO_PAD,
      width: 40 + HALO_PAD * 2,
      height: 20 + HALO_PAD * 2,
    });
    expect(haloFor({ x: 2, y: 3, w: 10, h: 10 })?.left).toBe(0);
    expect(haloFor(null)).toBeNull();
  });

  test('opens onto the viewport edge only where no ring can fit before it', () => {
    // Result panel taller than a landscape phone: the bottom runs past
    // the screen edge, so that side overhangs (clipped by the overlay)
    // and no stroke is drawn across the panel's action row; the top,
    // 4 px in, has less than MIN_RING_PAD of room and opens too (a
    // stroke squeezed into 4 px read as flush with the edge); the sides
    // stay padded.
    const h = haloFor({ x: 220, y: 4, w: 480, h: 460 }, landscape);
    expect(h).toEqual({
      left: 212,
      top: -HALO_OVERHANG,
      width: 496,
      height: 412 + HALO_OVERHANG * 2,
    });
    // Ten px in, the top keeps a closed ring at the edge margin.
    expect(haloFor({ x: 220, y: 10, w: 480, h: 460 }, landscape)?.top).toBe(RING_EDGE_MARGIN);
    // A panel flush with the top edge opens there.
    expect(haloFor({ x: 220, y: 0, w: 480, h: 460 }, landscape)?.top).toBe(-HALO_OVERHANG);
    // Horizontal sides never open: the hand container spans a phone
    // edge to edge but its tiles sit inside the shell padding, so the
    // side clamp frames them.
    const wide = haloFor({ x: 0, y: 815, w: 412, h: 100 }, phone);
    expect(wide?.left).toBe(12);
    expect((wide?.left ?? 0) + (wide?.width ?? 0)).toBe(400);
    expect((wide?.top ?? 0) + (wide?.height ?? 0)).toBe(915 + HALO_OVERHANG);
    // Hand tiles ending 10 px above the bottom edge: the bottom keeps a
    // closed, full-pad ring inside the edge margin.
    const hand = haloFor({ x: 195, y: 335, w: 595, h: 67 }, landscape);
    expect(hand?.top).toBe(335 - HALO_PAD);
    expect(hand?.left).toBe(195 - HALO_PAD);
    expect((hand?.top ?? 0) + (hand?.height ?? 0)).toBe(412 - RING_EDGE_MARGIN);
    // Padding alone poking past the safe line is still clamped.
    const inset = haloFor({ x: 100, y: 20, w: 40, h: 20 }, phone);
    expect(inset?.top).toBe(12);
    // The desktop claim strip ends inside the 24 px safe inset with room
    // for a full ring below it: the bottom stays closed and padded.
    const strip = haloFor({ x: 557, y: 802, w: 325, h: 74 }, desktop);
    expect((strip?.top ?? 0) + (strip?.height ?? 0)).toBe(876 + HALO_PAD);
    // The landscape claim strip ends 8 px above the screen edge: the
    // ring closes with a reduced 6 px pad instead of its side strokes
    // running off the bottom of the screen.
    const flush = haloFor({ x: 338, y: 367, w: 244, h: 37 }, landscape);
    expect((flush?.top ?? 0) + (flush?.height ?? 0)).toBe(412 - RING_EDGE_MARGIN);
    // …but with less than MIN_RING_PAD of room the side opens: the 3D
    // landscape footer's claim strip and tsumo button end 5 px above the
    // screen edge, where a closed ring sat flush with it (round-5 critic).
    const tight = haloFor({ x: 338, y: 370, w: 244, h: 37 }, landscape);
    expect((tight?.top ?? 0) + (tight?.height ?? 0)).toBe(412 + HALO_OVERHANG);
    expect(haloFor({ x: 338, y: 372, w: 244, h: 37 }, landscape)?.height).toBe(
      412 + HALO_OVERHANG - (372 - HALO_PAD),
    );
    // A well-inset target is untouched.
    expect(haloFor({ x: 100, y: 100, w: 40, h: 20 }, phone)).toEqual({
      left: 92,
      top: 92,
      width: 56,
      height: 36,
    });
  });
});

describe('placeCaption with chrome to avoid', () => {
  const hand = { left: 12, top: 800, width: 388, height: 100 };
  // YOUR TURN pill + sort chips row sitting 6 px above the hand halo.
  const actionRow = [
    { left: 20, top: 770, width: 140, height: 24 },
    { left: 240, top: 770, width: 160, height: 24 },
  ];

  test('above dock lifts clear of the adjacent action row instead of bisecting it', () => {
    const p = placeCaption({ viewport: phone, halo: hand, cardHeight: 220, avoid: actionRow });
    expect(p.kind).toBe('above');
    expect(p.top + 220 + CHROME_GAP).toBeLessThanOrEqual(770);
    expect(p.overlapsChrome).toBe(false);
    // The notch survives while the gap is small, aimed at the halo
    // centre; a card pushed further away drops it (see below).
    const gap = hand.top - (p.top + 220);
    expect(p.gap).toBe(gap);
    if (gap <= NOTCH_MAX_GAP) {
      expect((p.notch ?? 0) + p.left).toBeCloseTo(hand.left + hand.width / 2, 0);
    } else {
      expect(p.notch).toBeNull();
    }
    expect(inside(p, 220, phone)).toBe(true);
  });

  test("chrome mostly inside the halo (the target's own buttons) is ignored", () => {
    const inHalo = [{ left: 30, top: 820, width: 100, height: 30 }];
    const plain = placeCaption({ viewport: phone, halo: hand, cardHeight: 220 });
    const p = placeCaption({ viewport: phone, halo: hand, cardHeight: 220, avoid: inHalo });
    expect(p).toEqual(plain);
  });

  test('prefers the vertical slot that ends up clear of chrome', () => {
    // More room below (so below is preferred), but a solid block of
    // chrome under the halo cannot be cleared within the safe area.
    const halo = { left: 100, top: 300, width: 200, height: 60 };
    const block = [{ left: 0, top: 380, width: 412, height: 535 }];
    const p = placeCaption({ viewport: phone, halo, cardHeight: 200, avoid: block });
    expect(p.kind).toBe('above');
    expect(p.overlapsChrome).toBe(false);
  });

  test('reports overlap when no slot can be made clear', () => {
    const halo = { left: 100, top: 300, width: 200, height: 60 };
    const everywhere = [
      { left: 0, top: 0, width: 412, height: 280 },
      { left: 0, top: 380, width: 412, height: 535 },
    ];
    const p = placeCaption({ viewport: phone, halo, cardHeight: 200, avoid: everywhere });
    expect(p.overlapsChrome).toBe(true);
    expect(inside(p, 200, phone)).toBe(true);
  });

  test('covers a control fully rather than clipping its edge when it cannot clear it', () => {
    // Dice modal on a phone: the card cannot fit between the top HUD
    // and the halo, so it docks flush to the safe top and covers the
    // HUD instead of cutting 5 px into the menu button.
    const halo = { left: 12, top: 287, width: 388, height: 340 };
    const hud = [
      { left: 362, top: 12, width: 38, height: 33 },
      { left: 40, top: 22, width: 200, height: 14 },
      // Action row + hand tiles below: docking there would cover far more.
      { left: 12, top: 777, width: 388, height: 26 },
      { left: 20, top: 805, width: 372, height: 90 },
    ];
    const p = placeCaption({ viewport: phone, halo, cardHeight: 232, avoid: hud });
    expect(p.kind).toBe('above');
    expect(p.top).toBe(12);
    expect(p.overlapsChrome).toBe(true);
  });

  test('side dock pulls its inner edge past a chip it would otherwise clip', () => {
    // Landscape phone, dice modal halo, `Player` chip ending 7 px inside
    // the strip the card docks into.
    const halo = { left: 230, top: 30, width: 440, height: 350 };
    const chip = [{ left: 655, top: 150, width: 42, height: 20 }];
    const p = placeCaption({ viewport: landscape, halo, cardHeight: 280, avoid: chip });
    expect(p.kind).toBe('right');
    expect(p.left).toBeGreaterThanOrEqual(697 + CHROME_GAP);
    expect(p.width).toBeGreaterThanOrEqual(168);
    expect(p.overlapsChrome).toBe(false);
  });

  test('side dock nudges past a chip the target itself half covers', () => {
    // Landscape phone dice modal: the `Player` chip is 58% under the
    // modal, so it is not "chrome to dodge" for the row search, but the
    // sliver peeking out must not be cut by the card's inner edge.
    const halo = { left: 239, top: 35, width: 436, height: 342 };
    const chip = [{ left: 648, top: 51, width: 48, height: 17 }];
    const p = placeCaption({ viewport: landscape, halo, cardHeight: 289, avoid: chip });
    expect(p.kind).toBe('right');
    expect(p.left).toBeGreaterThanOrEqual(696 + CHROME_GAP);
    expect(p.left + p.width).toBeLessThanOrEqual(915 - safeInset(915));
    expect(p.overlapsChrome).toBe(false);
  });

  test('side dock slides down off the top status row', () => {
    const halo = { left: 210, top: 20, width: 480, height: 372 };
    const statusRow = [{ left: 700, top: 14, width: 200, height: 40 }];
    const p = placeCaption({ viewport: landscape, halo, cardHeight: 320, avoid: statusRow });
    expect(p.kind).toBe('right');
    expect(p.top).toBeGreaterThanOrEqual(54 + CHROME_GAP);
    expect(p.overlapsChrome).toBe(false);
    expect(inside(p, 320, landscape)).toBe(true);
  });
});

describe('placeCaption: notch footprint and side re-dock', () => {
  test('the notch tip clears chrome too, not just the card body', () => {
    // Desktop own-hand: the wall counter pill sits 60 px above the halo.
    const hand = { left: 200, top: 680, width: 600, height: 80 };
    const counter = [{ left: 700, top: 612, width: 40, height: 14 }];
    // Neither side strip is wide enough, so the dock must stay vertical.
    const vp = { width: 1000, height: 900 };
    const p = placeCaption({ viewport: vp, halo: hand, cardHeight: 215, avoid: counter });
    expect(p.kind).toBe('above');
    // Card bottom + notch + gutter ends above the pill.
    expect(p.top + 215 + NOTCH_DEPTH + CHROME_GAP).toBeLessThanOrEqual(612);
  });

  test('a vertical dock pushed far from the halo drops its notch', () => {
    const halo = { left: 12, top: 800, width: 388, height: 100 };
    // Solid chrome band directly above the hand, too tall to sit beside.
    const band = [{ left: 12, top: 720, width: 388, height: 60 }];
    const p = placeCaption({ viewport: phone, halo, cardHeight: 200, avoid: band });
    expect(p.kind).toBe('above');
    expect(p.gap ?? 0).toBeGreaterThan(NOTCH_MAX_GAP);
    expect(p.notch).toBeNull();
    expect(p.overlapsChrome).toBe(false);
  });

  test('re-docks beside the halo on desktop when chrome pushes the card away', () => {
    // 1440×900 own-hand step: plate + sort chips + turn pill row above
    // the hand, wall counter above that. Right of the hand there is a
    // 420 px strip.
    const hand = { left: 420, top: 680, width: 600, height: 80 };
    const row = [
      { left: 450, top: 636, width: 130, height: 40 },
      { left: 600, top: 644, width: 200, height: 30 },
      { left: 830, top: 644, width: 160, height: 30 },
      { left: 700, top: 612, width: 40, height: 14 },
    ];
    const p = placeCaption({ viewport: desktop, halo: hand, cardHeight: 215, avoid: row });
    expect(p.kind).toBe('right');
    expect(p.left).toBe(1020 + 12);
    expect(p.left + p.width).toBe(1440 - 24);
    expect(p.notch).not.toBeNull();
    expect(p.top + 215).toBeLessThanOrEqual(900 - 24);
    expect(inside(p, 215, desktop)).toBe(true);
  });

  test('keeps the vertical dock when the only side strip is too narrow', () => {
    // Landscape phone: 195 px left of the hand is room for a compact
    // side card but not a comfortable one — stay above with no notch.
    const hand = { left: 195, top: 327, width: 595, height: 100 };
    const band = [{ left: 195, top: 250, width: 595, height: 60 }];
    const p = placeCaption({ viewport: landscape, halo: hand, cardHeight: 150, avoid: band });
    expect(p.kind).toBe('above');
    expect(p.notch).toBeNull();
  });

  test('a vertical dock slides sideways to keep a gutter from chrome beside it', () => {
    // Landscape phone own-hand: the round panel's labels start 8 px
    // right of where the centred card would end.
    const hand = { left: 204, top: 342, width: 580, height: 88 };
    const labels = [
      { left: 722, top: 134, width: 20, height: 11 },
      { left: 722, top: 149, width: 31, height: 11 },
    ];
    const plain = placeCaption({ viewport: landscape, halo: hand, cardHeight: 216 });
    const p = placeCaption({ viewport: landscape, halo: hand, cardHeight: 216, avoid: labels });
    expect(plain.left + plain.width).toBe(714);
    expect(p.left + p.width).toBeLessThanOrEqual(722 - SIDE_GUTTER);
    expect(p.kind).toBe('above');
    // Notch still aims at the halo centre.
    expect((p.notch ?? 0) + p.left).toBeCloseTo(hand.left + hand.width / 2, 0);
  });

  test('side dock respects the 24 px desktop inset on its outer edge', () => {
    // Result panel centred on desktop; the card must not touch the halo.
    const panel = { left: 420, top: 100, width: 600, height: 700 };
    const p = placeCaption({ viewport: desktop, halo: panel, cardHeight: 300 });
    expect(p.kind).toBe('right');
    expect(p.gap).toBe(12);
    expect(p.left + p.width).toBeLessThanOrEqual(1440 - 24);
  });
});

describe('featherFor', () => {
  const dice = { left: 240, top: 30, width: 440, height: 350 };

  test('keeps the full feather with nothing nearby', () => {
    expect(featherFor(dice, [])).toEqual({
      top: FEATHER_OUT,
      right: FEATHER_OUT,
      bottom: FEATHER_OUT,
      left: FEATHER_OUT,
    });
  });

  test('tightens only the side that butts against an opaque neighbour', () => {
    // Hand row starting right under the dice modal on a landscape phone.
    const hand = { left: 200, top: 376, width: 520, height: 36 };
    const f = featherFor(dice, [hand]);
    expect(f.bottom).toBe(FEATHER_TIGHT);
    expect(f.top).toBe(FEATHER_OUT);
    expect(f.left).toBe(FEATHER_OUT);
    expect(f.right).toBe(FEATHER_OUT);
  });

  test('ignores neighbours mostly inside the halo and ones outside the band', () => {
    const inside = { left: 300, top: 100, width: 100, height: 40 };
    const far = { left: 240, top: 420, width: 440, height: 40 };
    const beside = { left: 0, top: 100, width: 200, height: 40 }; // 40 px gap on the left
    const f = featherFor(dice, [inside, far, beside]);
    expect(f).toEqual({
      top: FEATHER_OUT,
      right: FEATHER_OUT,
      bottom: FEATHER_OUT,
      left: FEATHER_OUT,
    });
  });
});

describe('placeCaption', () => {
  test('a fractional tile edge cannot move Done across the screen after claiming a peng', () => {
    const tops = [489.875, 488.444, 489.875].map((top) => {
      const p = placeCaption({
        viewport: { width: 1280, height: 720 },
        halo: null,
        cardHeight: 260,
        avoid: [
          { left: 632, top: 101, width: 41, height: 31 },
          { left: 629, top, width: 22, height: 30 },
        ],
      });
      expect(p.top + 260 + CENTRE_CHROME_GAP).toBeLessThanOrEqual(top);
      return p.top;
    });
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(2);
  });

  test('no target → centred card inside the safe area', () => {
    const p = placeCaption({ viewport: phone, halo: null, cardHeight: 200 });
    expect(p.kind).toBe('center');
    expect(p.notch).toBeNull();
    expect(p.left).toBe(safeInset(phone.width));
    expect(p.top).toBe(Math.round((915 - 200) / 2));
    expect(inside(p, 200, phone)).toBe(true);
  });

  test('own-hand at the bottom → docks above with a notch on the halo centre', () => {
    const halo = { left: 12, top: 760, width: 388, height: 120 };
    const p = placeCaption({ viewport: phone, halo, cardHeight: 220 });
    expect(p.kind).toBe('above');
    expect(p.top + 220 + CARD_GAP).toBeLessThanOrEqual(halo.top);
    expect(p.notch).not.toBeNull();
    // Notch aims at the halo centre in card-local coordinates.
    expect((p.notch ?? 0) + p.left).toBeCloseTo(halo.left + halo.width / 2, 0);
    expect(inside(p, 220, phone)).toBe(true);
  });

  test('top-chrome target → docks below', () => {
    const halo = { left: 300, top: 8, width: 100, height: 40 };
    const p = placeCaption({ viewport: phone, halo, cardHeight: 200 });
    expect(p.kind).toBe('below');
    expect(p.top).toBe(halo.top + halo.height + CARD_GAP);
    // Card clamps to the right safe edge; notch stays inside the card.
    expect(p.left + p.width).toBeLessThanOrEqual(phone.width - safeInset(phone.width));
    expect(p.notch).toBeLessThanOrEqual(p.width);
  });

  test('tall centred result panel on desktop → side dock, CTA on screen', () => {
    const halo = { left: 470, top: 80, width: 500, height: 740 };
    const p = placeCaption({ viewport: desktop, halo, cardHeight: 260 });
    expect(p.kind === 'left' || p.kind === 'right').toBe(true);
    expect(p.left >= halo.left + halo.width || p.left + p.width <= halo.left).toBe(true);
    expect(inside(p, 260, desktop)).toBe(true);
  });

  test('tall centred result panel on a portrait phone → overlaps the bottom only', () => {
    const halo = { left: 16, top: 60, width: 380, height: 800 };
    const p = placeCaption({ viewport: phone, halo, cardHeight: 240 });
    expect(p.kind).toBe('below');
    expect(p.top).toBe(915 - 240 - safeInset(phone.width));
    expect(inside(p, 240, phone)).toBe(true);
    // Sitting over the panel: the card deepens its tint even though the
    // panel's buttons are spotlit content rather than chrome to dodge.
    expect(p.overlapsChrome).toBe(true);
  });

  test('landscape phone result panel → narrow side card clamped vertically', () => {
    const halo = { left: 218, top: 20, width: 480, height: 372 };
    const p = placeCaption({ viewport: landscape, halo, cardHeight: 330 });
    expect(p.kind === 'left' || p.kind === 'right').toBe(true);
    expect(p.width).toBeGreaterThanOrEqual(168);
    expect(inside(p, 330, landscape)).toBe(true);
  });

  test('unmeasured card uses the tall estimate and still stays on screen', () => {
    const halo = { left: 12, top: 800, width: 388, height: 100 };
    const p = placeCaption({ viewport: phone, halo, cardHeight: null });
    expect(p.top).toBeGreaterThanOrEqual(safeInset(phone.width));
  });
});

describe('placeCaption: centred card over chrome', () => {
  // Landscape phone, scoring-intro step 0: the Order / Player toggle in
  // the discards header and the hand row at the bottom both fall under
  // a dead-centre 300 px card. (Short viewports widen the centred card
  // to CENTRE_MAX_WIDTH_SHORT — see the width tests below.)
  const toggle = { left: 602, top: 51, width: 94, height: 17 };
  const hand = { left: 210, top: 350, width: 560, height: 62 };

  test('dead centre with nothing underneath', () => {
    const p = placeCaption({ viewport: landscape, halo: null, cardHeight: 300 });
    expect(p.kind).toBe('center');
    expect(p.left).toBe(Math.round((915 - CENTRE_MAX_WIDTH_SHORT) / 2));
    expect(p.overlapsChrome).toBe(false);
  });

  test('slides off chrome it would otherwise ghost through', () => {
    const p = placeCaption({
      viewport: landscape,
      halo: null,
      cardHeight: 300,
      avoid: [toggle, hand],
    });
    expect(p.kind).toBe('center');
    const card = { left: p.left, top: p.top, width: p.width, height: 300 };
    const hits = (r: typeof toggle) =>
      card.left < r.left + r.width &&
      card.left + card.width > r.left &&
      card.top < r.top + r.height &&
      card.top + card.height > r.top;
    // The toggle is either clear of the card or swallowed whole — never
    // bisected; the hand row always stays clear.
    const covers = (r: typeof toggle) =>
      r.left >= card.left &&
      r.left + r.width <= card.left + card.width &&
      r.top >= card.top &&
      r.top + r.height <= card.top + card.height;
    expect(!hits(toggle) || covers(toggle)).toBe(true);
    expect(hits(hand)).toBe(false);
    expect(p.overlapsChrome).toBe(hits(toggle));
    expect(inside(p, 300, landscape)).toBe(true);
    expect(p.left).toBeGreaterThanOrEqual(safeInset(915));
  });

  test('covers a small toggle whole near centre rather than sliding 70 px off it', () => {
    // Landscape phone, 300 px card: the toggle's y range overlaps every
    // top the hand row allows, so only a horizontal move can clear it.
    // A 20 px shift that swallows the toggle (solid card) keeps the card
    // reading as centred; the clear spot is 74 px off and does not.
    const tallToggle = { left: 602, top: 51, width: 94, height: 17 };
    const p = placeCaption({
      viewport: landscape,
      halo: null,
      cardHeight: 300,
      avoid: [tallToggle, hand],
    });
    const idealLeft = Math.round((915 - CENTRE_MAX_WIDTH_SHORT) / 2);
    expect(Math.abs(p.left - idealLeft)).toBeLessThanOrEqual(CENTRE_DRIFT_MAX);
    expect(p.overlapsChrome).toBe(true);
    // Fully covered, never bisected.
    expect(p.left).toBeLessThanOrEqual(tallToggle.left);
    expect(p.left + p.width).toBeGreaterThanOrEqual(tallToggle.left + tallToggle.width);
    // ≥ 12 px of air above the hand row.
    expect(p.top + 300 + CENTRE_CHROME_GAP).toBeLessThanOrEqual(hand.top);
  });

  test('keeps CENTRE_CHROME_GAP of air even when a closer spot merely does not touch', () => {
    // Toggle at y 45..63 with a 305 px card: flush-over-the-toggle (top 45,
    // bottom 350) clears the hand row at 352 by 2 px and sits nearer the
    // ideal, but the spot 12 px above the hand wins on air.
    const toggle45 = { left: 602, top: 45, width: 94, height: 18 };
    const hand352 = { left: 210, top: 352, width: 560, height: 60 };
    const p = placeCaption({
      viewport: landscape,
      halo: null,
      cardHeight: 305,
      avoid: [toggle45, hand352],
    });
    expect(p.top + 305 + CENTRE_CHROME_GAP).toBeLessThanOrEqual(hand352.top);
    expect(Math.abs(p.left - Math.round((915 - CENTRE_MAX_WIDTH_SHORT) / 2))).toBeLessThanOrEqual(
      CENTRE_DRIFT_MAX,
    );
  });

  test('a landscape intro narrows to clear the status column and stay centred', () => {
    for (const left of [21, 722]) {
      const rail = { left, top: 102, width: 172, height: 200 };
      const p = placeCaption({
        viewport: landscape,
        halo: null,
        cardHeight: 209,
        avoid: [rail],
      });
      expect(p.overlapsChrome).toBe(false);
      expect(Math.abs(p.left + p.width / 2 - landscape.width / 2)).toBeLessThanOrEqual(
        CENTRE_DRIFT_MAX + 0.5,
      );
      expect(p.width).toBeGreaterThanOrEqual(440);
    }
  });

  test('prefers a vertical shift over a sideways one when both clear the chrome', () => {
    const chip = { left: 430, top: 60, width: 60, height: 20 };
    const p = placeCaption({ viewport: landscape, halo: null, cardHeight: 200, avoid: [chip] });
    expect(p.left).toBe(Math.round((915 - CENTRE_MAX_WIDTH_SHORT) / 2));
    expect(p.overlapsChrome).toBe(false);
    expect(p.top).toBeGreaterThanOrEqual(60 + 20 + CENTRE_CHROME_GAP);
  });

  test('reports the overlap (→ solid card) when no nearby spot is clear', () => {
    // A wall of chrome across the whole middle band: nothing within the
    // shift budget clears it, so the card stays put and paints solid.
    const wall = { left: 0, top: 100, width: 915, height: 60 };
    const p = placeCaption({ viewport: landscape, halo: null, cardHeight: 300, avoid: [wall] });
    expect(p.kind).toBe('center');
    expect(p.overlapsChrome).toBe(true);
  });
});

describe('encloseStraddlers', () => {
  const halo = { left: 500, top: 280, width: 440, height: 340 };

  test('grows to swallow a label the ring would bisect', () => {
    // The "69 left" wall counter sits across the dice modal's bottom edge.
    const counter = { left: 700, top: 612, width: 40, height: 14 };
    const out = encloseStraddlers(halo, [counter], desktop);
    expect(out).not.toBeNull();
    expect(out!.top + out!.height).toBe(626 + STRADDLE_PAD);
    expect(out!.left).toBe(halo.left);
    expect(out!.width).toBe(halo.width);
  });

  test('grows sideways for a chip peeking past the right edge', () => {
    const chip = { left: 900, top: 300, width: 60, height: 18 };
    const out = encloseStraddlers(halo, [chip], desktop);
    expect(out!.left + out!.width).toBe(960 + STRADDLE_PAD);
  });

  test('never pulls in a neighbour whose centre lies outside the ring', () => {
    // Landscape scoring-1: the seat strip's '西 Bao' badge sits 20 px
    // above the result panel with only its bottom 6 px inside the halo
    // padding. It is a neighbour, not a bisected label — the ring must
    // hug the panel (HALO_PAD) instead of lighting the badge.
    const badge = { left: 690, top: 262, width: 120, height: 24 };
    expect(encloseStraddlers(halo, [badge], desktop)).toBe(halo);
    // The same badge mostly inside the ring is enclosed as before.
    const inside = { left: 690, top: 270, width: 120, height: 24 };
    expect(encloseStraddlers(halo, [inside], desktop)?.top).toBe(270 - STRADDLE_PAD);
  });

  test('leaves the halo alone for a neighbour that overhangs too far', () => {
    const region = { left: 400, top: 600, width: 640, height: 60 };
    const out = encloseStraddlers(halo, [region], desktop);
    expect(out).toBe(halo);
    expect(600 + 60 - (halo.top + halo.height)).toBeGreaterThan(STRADDLE_MAX);
  });

  test('ignores chrome that does not touch the ring and clamps to the safe inset', () => {
    const far = { left: 100, top: 100, width: 40, height: 14 };
    expect(encloseStraddlers(halo, [far], desktop)).toBe(halo);
    const edge = { left: 1392, top: 300, width: 30, height: 18 };
    const wide = { left: 500, top: 280, width: 910, height: 340 };
    const out = encloseStraddlers(wide, [edge], desktop);
    expect(out!.left + out!.width).toBe(1440 - safeInset(1440));
  });
});

describe('trimStraddlers', () => {
  // Landscape phone, basics step 0: the dice modal (halo) overlaps the
  // top ~50 px of the 14 hand tiles; each tile is ~55 × 80 and runs to
  // the bottom edge.
  const modal = { left: 210, top: 40, width: 495, height: 340 };
  const tiles = Array.from({ length: 14 }, (_, i) => ({
    left: 215 + i * 40,
    top: 330,
    width: 36,
    height: 80,
  }));

  test('cuts the ring back to the modal portion above the hand row and opens that side', () => {
    const { halo, open } = trimStraddlers(modal, tiles);
    expect(open).toEqual({ top: false, right: false, bottom: true, left: false });
    expect(halo).toEqual({ left: 210, top: 40, width: 495, height: 330 - STRADDLE_PAD - 40 });
  });

  test('cuts above a hand row that barely sticks out below, instead of growing around it', () => {
    const tall = { ...modal, height: 412 - 14 - modal.top };
    expect(330 + 80 - (tall.top + tall.height)).toBeLessThan(STRADDLE_MAX);
    const { halo, open } = trimStraddlers(encloseStraddlers(tall, tiles, landscape), tiles);
    expect(open.bottom).toBe(true);
    expect(halo).toEqual({ ...tall, height: 330 - STRADDLE_PAD - tall.top });
  });

  test('leaves a lone small chip to encloseStraddlers', () => {
    const counter = { left: 400, top: 372, width: 40, height: 14 };
    const out = trimStraddlers(modal, [counter]);
    expect(out.halo).toBe(modal);
    expect(out.open).toEqual({ top: false, right: false, bottom: false, left: false });
  });

  test('ignores neighbours that only touch the halo padding', () => {
    // Tiles 6 px under the claim bar: they cross the 8 px pad but not the
    // target proper — featherFor tightens that side, the ring stays whole.
    const bar = { left: 100, top: 300, width: 600, height: 72 };
    const row = tiles.map((t) => ({ ...t, top: 366 }));
    expect(trimStraddlers(bar, row).halo).toBe(bar);
  });

  test('keeps the ring whole when the neighbour covers most of the target', () => {
    const region = { left: 0, top: 150, width: 915, height: 400 };
    expect(trimStraddlers(modal, [region]).halo).toBe(modal);
  });

  test('a null halo passes through', () => {
    expect(trimStraddlers(null, tiles)).toEqual({ halo: null, open: NO_OPEN_SIDES });
  });
});

describe('centredRoom', () => {
  // 3D landscape phone: HUD pills across the top (bottom ≈ 45), seat
  // badges at the sides, the hand row from y 300.
  const hand = { left: 115, top: 300, width: 685, height: 70 };
  const hud = [
    { left: 12, top: 12, width: 213, height: 33 },
    { left: 232, top: 12, width: 38, height: 33 },
    { left: 415, top: 12, width: 85, height: 33 },
  ];
  const sideBadges = [
    { left: 12, top: 60, width: 94, height: 34 },
    { left: 820, top: 90, width: 80, height: 34 },
  ];
  test('measures from the chrome above the card column to the hand row', () => {
    const room = centredRoom(hand, [...hud, ...sideBadges, hand], landscape, 440);
    expect(room).toBe(300 - CENTRE_CHROME_GAP - (45 + CENTRE_CHROME_GAP));
  });
  test('falls back to the safe inset with nothing above, and ignores lower-half chrome', () => {
    const low = [{ left: 300, top: 250, width: 100, height: 30 }];
    // A column card beside a keep-out region measures its own column,
    // not the centre: chrome under the centre (the result panel's title)
    // does not bound a card docked in the free column to its right.
    const centreChrome = { left: 300, top: 120, width: 200, height: 40 };
    expect(centredRoom(hand, [...hud, centreChrome, hand], landscape, 400, 500)).toBe(
      centredRoom(hand, [...hud, hand], landscape, 400, 500),
    );
    expect(centredRoom(hand, [...hud, centreChrome, hand], landscape, 400)).toBeLessThan(
      centredRoom(hand, [...hud, hand], landscape, 400),
    );
    expect(centredRoom(hand, [...low, hand], landscape, 440)).toBe(
      300 - CENTRE_CHROME_GAP - safeInset(915),
    );
  });
});

describe('sideIdealTop', () => {
  test('bottom-third halo aligns the card bottom to the halo bottom', () => {
    const halo = { left: 420, top: 682, width: 600, height: 76 };
    expect(sideIdealTop(halo, 216, 900)).toBe(682 + 76 - 216);
  });
  test('top-third halo aligns the card top to the halo top', () => {
    const halo = { left: 229, top: 26, width: 456, height: 180 };
    expect(sideIdealTop(halo, 330, 412)).toBe(26);
  });
  test('middle band centres on the halo', () => {
    const halo = { left: 470, top: 200, width: 500, height: 400 };
    expect(sideIdealTop(halo, 260, 900)).toBe(400 - 130);
  });
  test('desktop own-hand side dock stays on the felt', () => {
    // The plate / sort-chip / turn-pill row above the hand pushes the
    // above-dock away, so the card re-docks beside the halo; the
    // bottom-third rule then hangs it from the halo's bottom edge
    // instead of centring it half over the rail.
    const halo = { left: 420, top: 682, width: 600, height: 76 };
    const row = [
      { left: 445, top: 635, width: 145, height: 50 },
      { left: 605, top: 645, width: 210, height: 28 },
      { left: 840, top: 645, width: 160, height: 28 },
    ];
    const p = placeCaption({ viewport: desktop, halo, cardHeight: 216, avoid: row });
    expect(p.kind === 'left' || p.kind === 'right').toBe(true);
    expect(p.top + 216).toBeLessThanOrEqual(halo.top + halo.height + 1);
    expect(p.notch).not.toBeNull();
  });
});

describe('focusRect', () => {
  const panel = { x: 30, y: 200, w: 350, h: 620 };
  test('clips the target to the band through the descendant', () => {
    const button = { left: 60, top: 400, width: 120, height: 36 };
    expect(focusRect(panel, button)).toEqual({ x: 30, y: 200, w: 350, h: 436 + HALO_PAD - 200 });
  });
  test('starts at the content box when the wrapper carries an outer margin', () => {
    const wrapper = { x: 238, y: 16, w: 440, h: 427 };
    const paper = { left: 238, top: 32, width: 440, height: 411 };
    const button = { left: 253, top: 160, width: 120, height: 36 };
    expect(focusRect(wrapper, button, HALO_PAD, paper)).toEqual({
      x: 238,
      y: 32,
      w: 440,
      h: 196 + HALO_PAD - 32,
    });
    // A "first child" that is not near the top (a scrolled list) is ignored.
    const low = { left: 238, top: 300, width: 440, height: 100 };
    expect(focusRect(wrapper, button, HALO_PAD, low).y).toBe(16);
  });

  test('returns the target unchanged without a descendant or when the clip is moot', () => {
    expect(focusRect(panel, null)).toBe(panel);
    const low = { left: 60, top: 810, width: 120, height: 36 };
    expect(focusRect(panel, low)).toBe(panel);
    const above = { left: 60, top: 100, width: 120, height: 36 };
    expect(focusRect(panel, above)).toBe(panel);
  });
});

describe('placeCaption: keepClear (partly spotlit target)', () => {
  // Desktop: the result panel spans 360..1080 × 220..660 but only its
  // score header + hand (top 200 px) is spotlit.
  const panel = { left: 360, top: 220, width: 720, height: 440 };
  const halo = { left: 352, top: 212, width: 736, height: 216 };

  test('re-docks beside the halo instead of covering the rest of the panel', () => {
    const p = placeCaption({ viewport: desktop, halo, cardHeight: 300, keepClear: panel });
    expect(p.kind === 'left' || p.kind === 'right').toBe(true);
    expect(p.left >= panel.left + panel.width || p.left + p.width <= panel.left).toBe(true);
    expect(p.overlapsChrome).toBe(false);
  });

  test('stays vertical without keepClear', () => {
    const p = placeCaption({ viewport: desktop, halo, cardHeight: 300 });
    expect(p.kind).toBe('below');
  });

  test('docks snug under the focus band over the dimmed remainder instead of floating past it', () => {
    // Portrait: the ideal below-dock lands on the panel's rules chips.
    // Those are the spotlit target's own dimmed remainder, which the
    // solid card covers whole — so the card stays at CARD_GAP with its
    // notch on the ring rather than dropping 90 px to clear them (where
    // the notch would point at the chips). Without `keepClear` the same
    // chrome pushes the card down and the long gap drops the notch.
    const phonePanel = { left: 16, top: 200, width: 380, height: 620 };
    const phoneHalo = { left: 12, top: 192, width: 388, height: 236 };
    const faanChips = { left: 200, top: 490, width: 180, height: 25 };
    const startButton = { left: 30, top: 700, width: 140, height: 44 };
    const sortChips = { left: 240, top: 782, width: 160, height: 24 };
    const avoid = [faanChips, startButton, sortChips];
    const p = placeCaption({
      viewport: phone,
      halo: phoneHalo,
      cardHeight: 284,
      avoid,
      keepClear: phonePanel,
    });
    expect(p.kind).toBe('below');
    expect(p.top).toBe(192 + 236 + CARD_GAP);
    expect(p.gap).toBe(CARD_GAP);
    expect(p.notch).not.toBeNull();
    expect(p.overlapsChrome).toBe(true);
    const without = placeCaption({ viewport: phone, halo: phoneHalo, cardHeight: 284, avoid });
    expect(without.top).toBe(490 + 25 + CHROME_GAP + NOTCH_DEPTH);
    expect(without.gap).toBeGreaterThan(NOTCH_MAX_GAP);
    expect(without.notch).toBeNull();
  });

  test('portrait phone: no side strip, so the card sits below and paints solid', () => {
    const phonePanel = { left: 16, top: 200, width: 380, height: 620 };
    const phoneHalo = { left: 12, top: 192, width: 388, height: 236 };
    const p = placeCaption({
      viewport: phone,
      halo: phoneHalo,
      cardHeight: 330,
      keepClear: phonePanel,
    });
    expect(p.kind).toBe('below');
    expect(p.notch).not.toBeNull();
    expect(p.overlapsChrome).toBe(true);
    expect(inside(p, 330, phone)).toBe(true);
  });
});

describe('placeCaption: landscape bottom strip', () => {
  // The 3D dice panel on a landscape phone: 620 px wide (12 px strips on
  // either side are far below SIDE_CARD_MIN_WIDTH), trimmed above the
  // hand row at y ≈ 298, so neither vertical slot fits a card either.
  const modal = { left: 139, top: 87, width: 637, height: 211 };

  test('a wide modal with no slot and no side strip gets the bottom strip, not the overlap dock', () => {
    const p = placeCaption({ viewport: landscape, halo: modal, cardHeight: 235 });
    expect(p.kind).toBe('strip');
    expect(p.left).toBe(12);
    expect(p.width).toBe(915 - 24);
    // Unmeasured: the estimate keeps the strip inside the safe area…
    expect(p.top).toBe(412 - 12 - STRIP_HEIGHT_ESTIMATE);
    expect(p.notch).toBeNull();
    // …and it never climbs onto the lit modal.
    expect(p.top).toBeGreaterThanOrEqual(modal.top + modal.height);
  });

  test('the measured strip height positions it, the card height never does', () => {
    const p = placeCaption({ viewport: landscape, halo: modal, cardHeight: null, stripHeight: 89 });
    expect(p.kind).toBe('strip');
    expect(p.top).toBe(412 - 12 - 89);
    // A strip-sized *card* height would make the vertical slot look like
    // it fits; the overlay keeps the two measurements apart for exactly
    // this reason, so a card of 89 px here is a caller bug — but the
    // strip height alone must not flip the dock.
    const again = placeCaption({
      viewport: landscape,
      halo: modal,
      cardHeight: 235,
      stripHeight: 89,
    });
    expect(again.kind).toBe('strip');
  });

  test('covers the dimmed hand row and reports it so the strip paints solid', () => {
    const hand = { left: 110, top: 302, width: 700, height: 70 };
    const p = placeCaption({ viewport: landscape, halo: modal, cardHeight: 235, avoid: [hand] });
    expect(p.kind).toBe('strip');
    expect(p.overlapsChrome).toBe(true);
  });

  test('portrait keeps the overlap-bottom fallback', () => {
    const tall = { left: 20, top: 40, width: 372, height: 800 };
    const p = placeCaption({ viewport: phone, halo: tall, cardHeight: 240 });
    expect(p.kind).toBe('below');
  });
});

describe('placeCaption: side dock beside a modal is deterministic', () => {
  // Desktop 3D dice panel taller than either vertical slot allows, with
  // the right seat badge sitting in the right strip at mid-height.
  const modal = { left: 400, top: 200, width: 640, height: 500 };
  const badge = { left: 1140, top: 420, width: 150, height: 60 };

  test('a badge within the halo span is covered whole at the ideal top, found or not', () => {
    const without = placeCaption({ viewport: desktop, halo: modal, cardHeight: 248 });
    const withBadge = placeCaption({
      viewport: desktop,
      halo: modal,
      cardHeight: 248,
      avoid: [badge],
    });
    expect(without.kind).toBe('right');
    expect(withBadge.kind).toBe('right');
    expect(withBadge.top).toBe(without.top);
    expect(withBadge.left).toBe(without.left);
    // The card paints solid over the badge it swallowed.
    expect(withBadge.overlapsChrome).toBe(true);
  });

  test('a badge the card would bisect still moves it', () => {
    const without = placeCaption({ viewport: desktop, halo: modal, cardHeight: 248 });
    const straddling = { left: 1140, top: without.top + 248 - 20, width: 150, height: 60 };
    const p = placeCaption({
      viewport: desktop,
      halo: modal,
      cardHeight: 248,
      avoid: [straddling],
    });
    expect(p.kind).toBe('right');
    const card = { left: p.left, top: p.top, width: p.width, height: 248 };
    const a = intersectionArea(card, straddling);
    expect(a === 0 || a === straddling.width * straddling.height).toBe(true);
  });
});

describe('placeCaption: centred card width on a short viewport', () => {
  test('landscape phone widens the centred card to CENTRE_MAX_WIDTH_SHORT', () => {
    const p = placeCaption({ viewport: landscape, halo: null, cardHeight: 200 });
    expect(p.kind).toBe('center');
    expect(p.width).toBe(CENTRE_MAX_WIDTH_SHORT);
    expect(p.left).toBe(Math.round((915 - CENTRE_MAX_WIDTH_SHORT) / 2));
  });

  test('portrait and desktop keep CARD_MAX_WIDTH', () => {
    expect(placeCaption({ viewport: desktop, halo: null, cardHeight: 200 }).width).toBe(440);
    expect(placeCaption({ viewport: phone, halo: null, cardHeight: 200 }).width).toBe(412 - 24);
  });
});

describe('clearGrazers: chrome reaching into the padding band nudges the edge off it', () => {
  // The landscape 3D hand row: tiles y 300..362, footer badge + sort pill
  // 5 px under them — the padded halo (…370) crossed their top edges.
  const hand = haloFor({ x: 110, y: 300, w: 700, h: 62 }, landscape)!;
  const badge = { left: 12, top: 367, width: 140, height: 40 };
  const pill = { left: 700, top: 367, width: 200, height: 40 };

  test('the bottom edge pulls back to GRAZE_PAD above the grazing controls', () => {
    const out = clearGrazers(hand, [badge, pill])!;
    expect(out.top).toBe(hand.top);
    expect(out.left).toBe(hand.left);
    expect(out.left + out.width).toBe(hand.left + hand.width);
    expect(out.top + out.height).toBe(367 - GRAZE_PAD);
    // …while still padding the target itself.
    expect(out.top + out.height).toBeGreaterThanOrEqual(362 + GRAZE_MIN_PAD);
  });

  test('a graze deeper than the padding allows keeps GRAZE_MIN_PAD to the target', () => {
    const close = { left: 12, top: 363, width: 140, height: 40 };
    const out = clearGrazers(hand, [close])!;
    expect(out.top + out.height).toBe(362 + GRAZE_MIN_PAD);
  });

  test('chrome reaching into the target proper is left to trimStraddlers', () => {
    const deep = { left: 12, top: 355, width: 700, height: 60 };
    expect(clearGrazers(hand, [deep])).toBe(hand);
  });

  test('a control mostly inside the ring (a bisected label) is not backed away from', () => {
    const label = { left: 400, top: 350, width: 60, height: 24 };
    expect(clearGrazers(hand, [label])).toBe(hand);
  });

  test('a neighbour clear of the halo leaves it untouched', () => {
    const far = { left: 12, top: 380, width: 140, height: 30 };
    expect(clearGrazers(hand, [far])).toBe(hand);
  });

  test('works on every side', () => {
    const halo = { left: 100, top: 100, width: 200, height: 100 };
    const above = { left: 120, top: 40, width: 60, height: 64 }; // bottom 104, 4 px into band
    const leftC = { left: 40, top: 120, width: 64, height: 40 }; // right 104
    const rightC = { left: 296, top: 120, width: 60, height: 40 }; // left 296, 4 px in
    const out = clearGrazers(halo, [above, leftC, rightC])!;
    expect(out.top).toBe(104 + GRAZE_PAD);
    expect(out.left).toBe(104 + GRAZE_PAD);
    expect(out.left + out.width).toBe(296 - GRAZE_PAD);
    expect(out.top + out.height).toBe(200);
  });
});

describe('placeCaption: a lifted vertical dock does not redock beside the halo over chrome', () => {
  // Landscape 3D win lesson: the tsumo button sits under the hand row at
  // the bottom edge (ring open below), the card above it is pushed up
  // over the hand row's height, and a 300 px side slot exists on both
  // sides. The side card would cover the last four hand tiles whole —
  // the vertical dock must stay.
  const halo = { left: 330, top: 361, width: 259, height: 412 + HALO_OVERHANG - 361 };
  const tiles = Array.from({ length: 14 }, (_, i) => ({
    left: 125 + i * 47.5,
    top: 295,
    width: 46,
    height: 62,
  }));
  test('keeps the above dock instead of covering the hand', () => {
    const p = placeCaption({ viewport: landscape, halo, cardHeight: 230, avoid: tiles });
    expect(p.kind).toBe('above');
    for (const t of tiles) expect(intersectionArea({ ...p, height: 230 }, t)).toBe(0);
  });
  test('still redocks beside the halo when the side slot is clear', () => {
    const p = placeCaption({ viewport: landscape, halo, cardHeight: 230, avoid: [tiles[6]!] });
    expect(['left', 'right']).toContain(p.kind);
  });
});

describe('keepOut regions: the card never lands on the hand rows', () => {
  // 3D portrait phone: two rows of hand tiles (registered own-hand rect
  // incl. its 6 px pad), the claim strip below them, the footer under
  // that. Numbers from the phone probe on the claims lesson.
  const hand = { left: 40, top: 571, width: 332, height: 177 };
  const footer = [
    { left: 12, top: 862, width: 358, height: 40 },
    { left: 206, top: 866, width: 194, height: 32 },
  ];
  const strip = haloFor({ x: 101.5, y: 761, w: 209, h: 80 }, phone)!;

  test('a bottom target docks the card above both hand rows, notch dropped', () => {
    const p = placeCaption({
      viewport: phone,
      halo: strip,
      cardHeight: 195,
      avoid: footer,
      keepOut: [hand],
    });
    expect(p.kind).toBe('above');
    expect(p.top + 195 + NOTCH_DEPTH).toBeLessThanOrEqual(hand.top - CHROME_GAP + 1);
    expect(p.overlapsChrome).toBe(false);
    expect(p.notch).toBeNull();
    expect(p.top).toBeGreaterThanOrEqual(safeInset(phone.width));
    // The dodge is longer than a chrome dodge may be.
    expect(strip.top - CARD_GAP - 195 - p.top).toBeGreaterThan(140);
    expect(strip.top - CARD_GAP - 195 - p.top).toBeLessThanOrEqual(MAX_KEEPOUT_SHIFT);
  });

  test('without the keep-out the same card covered the upper row (the regression)', () => {
    const p = placeCaption({ viewport: phone, halo: strip, cardHeight: 195, avoid: footer });
    expect(
      intersectionArea({ left: p.left, top: p.top, width: p.width, height: 195 }, hand),
    ).toBeGreaterThan(0);
  });

  test('the dice modal card falls back to a strip in the band under the hand, footer covered whole', () => {
    // Dice modal spans 132-543; below it only the 34 px gap to the hand
    // and the 155 px band under the hand are free.
    const modal = haloFor({ x: 12, y: 132, w: 388, h: 411 }, phone)!;
    const p = placeCaption({
      viewport: phone,
      halo: modal,
      cardHeight: 250,
      avoid: footer,
      keepOut: [hand],
    });
    expect(p.kind).toBe('strip');
    expect(p.left).toBe(safeInset(phone.width));
    expect(p.width).toBe(phone.width - safeInset(phone.width) * 2);
    // Clear of the hand, inside the safe area…
    expect(p.top).toBeGreaterThanOrEqual(hand.top + hand.height + CHROME_GAP);
    expect(p.top + NARROW_STRIP_HEIGHT_ESTIMATE).toBeLessThanOrEqual(
      phone.height - safeInset(phone.width),
    );
    // …and over the footer whole (solid card), never bisecting it.
    const card = { left: p.left, top: p.top, width: p.width, height: NARROW_STRIP_HEIGHT_ESTIMATE };
    for (const f of footer) {
      const a = intersectionArea(card, f);
      if (a > 0) expect(a).toBeCloseTo(f.width * f.height, 0);
    }
    expect(p.overlapsChrome).toBe(true);
    // A measured strip height repositions it inside the same band.
    const measured = placeCaption({
      viewport: phone,
      halo: modal,
      cardHeight: 250,
      stripHeight: 134,
      avoid: footer,
      keepOut: [hand],
    });
    expect(measured.kind).toBe('strip');
    expect(measured.top).toBeGreaterThanOrEqual(hand.top + hand.height + CHROME_GAP);
    expect(measured.top + 134).toBeLessThanOrEqual(phone.height - safeInset(phone.width));
  });

  test('a keep-out mostly inside the halo is the spotlit content, not a region to dodge', () => {
    const own = haloFor({ x: 40, y: 571, w: 332, h: 177 }, phone)!;
    const p = placeCaption({ viewport: phone, halo: own, cardHeight: 195, keepOut: [hand] });
    expect(p.kind).toBe('above');
    expect(p.gap).toBe(CARD_GAP);
  });

  test('desktop: the hand row as a keep-out changes nothing for a card that already clears it', () => {
    const handRow = { left: 344, top: 707, width: 752, height: 89 };
    const desk = haloFor({ x: 557, y: 802, w: 325, h: 74 }, desktop)!;
    const a = placeCaption({ viewport: desktop, halo: desk, cardHeight: 195, avoid: [handRow] });
    const b = placeCaption({
      viewport: desktop,
      halo: desk,
      cardHeight: 195,
      avoid: [handRow],
      keepOut: [handRow],
    });
    expect(b).toEqual(a);
    expect(
      intersectionArea({ left: b.left, top: b.top, width: b.width, height: 195 }, handRow),
    ).toBe(0);
  });
});

describe('centred card: keep-out regions and the side column', () => {
  // Landscape phone, drawn-game lesson-complete card: the result panel
  // fills the left 12-490 column; the free right column is ~400 wide.
  const panel = { left: 12, top: 8, width: 478, height: 396 };
  const seat = { left: 812, top: 85, width: 91, height: 36 };

  test('docks into the free column beside the panel, no wider than the column', () => {
    const p = placeCaption({
      viewport: landscape,
      halo: null,
      cardHeight: 200,
      avoid: [seat],
      keepOut: [panel],
    });
    expect(p.kind).toBe('center');
    const card = { left: p.left, top: p.top, width: p.width, height: 200 };
    expect(intersectionArea(card, panel)).toBe(0);
    expect(p.left).toBe(panel.left + panel.width + CENTRE_CHROME_GAP);
    expect(p.width).toBeGreaterThanOrEqual(SIDE_REDOCK_MIN_WIDTH);
    expect(p.left + p.width).toBeLessThanOrEqual(landscape.width - safeInset(landscape.width));
    // The seat badge in that column is dodged, not bisected.
    expect(intersectionArea(card, seat)).toBe(0);
    expect(p.overlapsChrome).toBe(false);
  });

  test('a phone-portrait panel leaving no column keeps the centred, solid fallback', () => {
    const tall = { left: 12, top: 60, width: 388, height: 700 };
    const p = placeCaption({ viewport: phone, halo: null, cardHeight: 220, keepOut: [tall] });
    expect(p.kind).toBe('center');
    expect(p.width).toBe(388);
    expect(p.overlapsChrome).toBe(true);
  });

  test('a card that already clears every keep-out is unchanged', () => {
    const a = placeCaption({ viewport: desktop, halo: null, cardHeight: 200 });
    const b = placeCaption({
      viewport: desktop,
      halo: null,
      cardHeight: 200,
      keepOut: [{ left: 344, top: 707, width: 752, height: 89 }],
    });
    expect(b).toEqual(a);
  });
});

describe('clearGrazers: two grazers on one edge keep the tightest pull', () => {
  // Landscape 3D probe: own-hand rect 285-363.4, footer badge at 371,
  // sort pill at 369 (2 px higher, listed *after* the badge).
  const hand = haloFor({ x: 116.3, y: 285, w: 682.4, h: 78.4 }, landscape)!;
  const badge = { left: 12, top: 371, width: 166, height: 34 };
  const pill = { left: 703, top: 369, width: 200, height: 38 };

  test('the pill (tighter) wins whatever order the scan lists them in', () => {
    const a = clearGrazers(hand, [badge, pill])!;
    const b = clearGrazers(hand, [pill, badge])!;
    expect(a.top + a.height).toBeCloseTo(369 - GRAZE_PAD, 5);
    expect(b.top + b.height).toBeCloseTo(369 - GRAZE_PAD, 5);
    // ≥ 2 px of clear felt between a 1.5 px stroke centred on the edge
    // and the pill's border.
    expect(369 - (a.top + a.height) - 0.75).toBeGreaterThanOrEqual(2);
  });
});

describe('band strip: stretches to swallow the chrome under it whole', () => {
  // Phone dice step, probe numbers: hand rows 571-749, then the turn chip
  // (760-800) and table chip (808-842) in the (paint-less, unscanned)
  // action tray, the footer (863-903). No natural-height strip fits the
  // 146 px band without cutting a chip; stretched from the chips' top to
  // the safe line it covers every one of them whole.
  const hand = { left: 14, top: 570.7, width: 384, height: 178.7 };
  const chrome = [
    { left: 99.5, top: 760, width: 213, height: 40 },
    { left: 98, top: 808, width: 216, height: 34 },
    { left: 12, top: 864, width: 180, height: 38 },
    { left: 200, top: 863, width: 200, height: 40 },
  ];
  const modal = haloFor({ x: 12, y: 132, w: 388, h: 411 }, phone)!;

  test('the strip covers the chips and the footer whole, never a chip in two', () => {
    const p = placeCaption({
      viewport: phone,
      halo: modal,
      cardHeight: 250,
      stripHeight: 120,
      avoid: chrome,
      keepOut: [hand],
    });
    expect(p.kind).toBe('strip');
    expect(p.height).toBeDefined();
    expect(p.height! - 120).toBeLessThanOrEqual(STRIP_STRETCH_MAX);
    const card = { left: p.left, top: p.top, width: p.width, height: p.height! };
    expect(intersectionArea(card, hand)).toBe(0);
    expect(p.top + p.height!).toBeLessThanOrEqual(phone.height - safeInset(phone.width));
    // Every chip / footer control it touches is covered whole.
    for (const r of chrome) {
      const a = intersectionArea(card, r);
      expect(a === 0 || Math.abs(a - r.width * r.height) < 1, JSON.stringify(r)).toBe(true);
    }
  });

  test('a band with room for a clean natural strip keeps the natural height', () => {
    const p = placeCaption({
      viewport: phone,
      halo: modal,
      cardHeight: 250,
      stripHeight: 120,
      avoid: [],
      keepOut: [hand],
    });
    expect(p.kind).toBe('strip');
    expect(p.height).toBeUndefined();
    expect(p.top).toBe(hand.top + hand.height + CHROME_GAP);
  });
});

describe('slotRoom / noSideSlot: the room a docked card may grow into', () => {
  test('the larger vertical slot less the halo gap and the safe inset', () => {
    // 360×640 dice card: the modal halo spans 101–346, the card docks
    // below it and may use everything down to the safe edge.
    const small = { width: 360, height: 640 };
    const modal = { left: 12, top: 101, width: 336, height: 245 };
    expect(slotRoom(modal, small)).toBe(640 - 346 - CARD_GAP - safeInset(360));
    // A bottom target (the landscape own-hand row) grows upward instead.
    const hand = { left: 115, top: 300, width: 685, height: 70 };
    expect(slotRoom(hand, landscape)).toBe(300 - CARD_GAP - safeInset(915));
  });
  test('a full-width halo leaves no side slot; a desktop hand row does', () => {
    expect(noSideSlot({ left: 12, top: 101, width: 336, height: 245 }, phone)).toBe(true);
    expect(noSideSlot({ left: 115, top: 300, width: 685, height: 70 }, landscape)).toBe(true);
    expect(noSideSlot({ left: 344, top: 707, width: 752, height: 89 }, desktop)).toBe(false);
  });
});

describe('untrimmedCardHeight: the first placement of a card', () => {
  const small = { width: 844, height: 390 };
  const hand = { left: 133, top: 264, width: 662, height: 83 };
  test('a hand row just short of the estimate still gets a docked card, not the strip over it', () => {
    const place = (cardHeight: number) =>
      placeCaption({ viewport: small, halo: hand, cardHeight, avoid: [] });
    expect(place(CARD_HEIGHT_ESTIMATE).kind).toBe('strip');
    const h = untrimmedCardHeight(hand, small);
    const p = place(h);
    expect(p.kind).toBe('above');
    expect(p.top + h).toBeLessThanOrEqual(hand.top);
  });
  test('the estimate stands with room to spare, with a side slot, and where no card would fit', () => {
    const roomy = { ...hand, top: 290 };
    const narrow = { left: 300, top: 264, width: 200, height: 83 };
    const panel = { left: 12, top: 12, width: 820, height: 366 };
    for (const halo of [null, roomy, narrow, panel])
      expect(untrimmedCardHeight(halo, small)).toBe(CARD_HEIGHT_ESTIMATE);
  });
  test('a card measured a little too tall for its slot is placed there too', () => {
    // "Take your post-peng turn" on a 667×375 phone, off the live page.
    const viewport = { width: 667, height: 375 };
    const row = { left: 55.3, top: 253.5, width: 506.1, height: 80.7 };
    const place = (cardHeight: number) =>
      placeCaption({ viewport, halo: row, cardHeight, avoid: [] }).kind;
    expect(place(230)).toBe('strip');
    expect(place(untrimmedCardHeight(row, viewport, 230))).toBe('above');
    expect(untrimmedCardHeight(row, viewport, 200)).toBe(200);
  });
});

describe('strip placements report the band they may grow into', () => {
  const hand = { left: 40, top: 571, width: 332, height: 177 };
  const footer = [
    { left: 12, top: 862, width: 358, height: 40 },
    { left: 206, top: 866, width: 194, height: 32 },
  ];
  test('the band strip under the portrait hand: hand bottom + gap to the safe edge', () => {
    const modal = haloFor({ x: 12, y: 132, w: 388, h: 411 }, phone)!;
    const p = placeCaption({
      viewport: phone,
      halo: modal,
      cardHeight: 250,
      avoid: footer,
      keepOut: [hand],
    });
    expect(p.kind).toBe('strip');
    const bandTop = hand.top + hand.height + CHROME_GAP;
    const bandBottom = phone.height - safeInset(phone.width);
    expect(p.room).toBe(bandBottom - bandTop);
    // A strip measured at (almost) the band's height still lands in the band.
    const grown = placeCaption({
      viewport: phone,
      halo: modal,
      cardHeight: 250,
      stripHeight: (p.room ?? 0) - 4,
      avoid: footer,
      keepOut: [hand],
    });
    expect(grown.kind).toBe('strip');
    expect(grown.top).toBeGreaterThanOrEqual(bandTop);
    expect(grown.top + (p.room ?? 0) - 4).toBeLessThanOrEqual(bandBottom);
  });
  test('the landscape fallback strip: from under the ring to the safe edge', () => {
    // Wide modal on a landscape phone, no keep-out registered: neither
    // slot fits, the side strips are too narrow, the bottom strip wins.
    const modal = haloFor({ x: 150, y: 128, w: 616, h: 157 }, landscape)!;
    const p = placeCaption({ viewport: landscape, halo: modal, cardHeight: 250 });
    expect(p.kind).toBe('strip');
    const haloBottom = modal.top + modal.height;
    expect(p.room).toBe(landscape.height - safeInset(landscape.width) - (haloBottom + CHROME_GAP));
    expect(p.room).toBeGreaterThanOrEqual(STRIP_HEIGHT_ESTIMATE);
  });
  test('docked and centred cards carry no strip room', () => {
    const own = haloFor({ x: 40, y: 571, w: 332, h: 177 }, phone)!;
    expect(placeCaption({ viewport: phone, halo: own, cardHeight: 195 }).room).toBeUndefined();
    expect(placeCaption({ viewport: phone, halo: null, cardHeight: 195 }).room).toBeUndefined();
  });
});

describe('basics-4 (river ring, hand below): the strip wins over a card on the hand', () => {
  // 3D phone probes of the `watch-bots` step: the river ring mid-screen,
  // the two-row hand under it, the seat strip and HUD over it.
  const cases = [
    {
      name: '360×640',
      viewport: { width: 360, height: 640 },
      ring: { left: 97.7, top: 152.5, width: 164.7, height: 109 },
      hand: { left: 15.3, top: 344.2, width: 329.5, height: 146 },
      chrome: [
        { left: 12, top: 64, width: 336, height: 34 },
        { left: 12, top: 12, width: 120, height: 40 },
      ],
      band: 152.5 - CHROME_GAP - safeInset(360),
    },
    {
      name: '412×700',
      viewport: { width: 412, height: 700 },
      ring: { left: 109.7, top: 161.5, width: 192.5, height: 142 },
      hand: { left: 33.9, top: 397.4, width: 344.2, height: 152.5 },
      chrome: [
        { left: 12, top: 64, width: 388, height: 34 },
        { left: 12, top: 12, width: 120, height: 40 },
      ],
      band: 161.5 - CHROME_GAP - safeInset(412),
    },
  ];
  for (const c of cases) {
    test(`${c.name}: a strip too tall for the top band still lands there, never on the hand`, () => {
      const handRect = {
        left: c.hand.left,
        top: c.hand.top,
        width: c.hand.width,
        height: c.hand.height,
      };
      // 249 px card (regular frame, four lines) and a 140 px strip — the
      // three-line-floor strip that once missed the 132 px band.
      for (const stripHeight of [null, 140, 116]) {
        const p = placeCaption({
          viewport: c.viewport,
          halo: c.ring,
          cardHeight: 249,
          stripHeight,
          avoid: c.chrome,
          keepOut: [handRect],
        });
        expect(p.kind, `strip ${stripHeight}`).toBe('strip');
        expect(p.room).toBeCloseTo(c.band, 5);
        expect(p.top).toBeGreaterThanOrEqual(safeInset(c.viewport.width));
        const height = Math.min(stripHeight ?? NARROW_STRIP_HEIGHT_ESTIMATE, p.room ?? 0);
        const card = { left: p.left, top: p.top, width: p.width, height };
        expect(intersectionArea(card, handRect)).toBe(0);
        expect(handRect.top - (card.top + card.height)).toBeGreaterThanOrEqual(CHROME_GAP);
        expect(intersectionArea(card, c.ring)).toBe(0);
      }
    });
  }
  test('a band under STRIP_MIN_BAND is not used for an oversize strip', () => {
    // Ring and hand leave only ~90 px bands.
    const vp = { width: 360, height: 400 };
    const ring = { left: 60, top: 110, width: 240, height: 100 };
    const hand = { left: 10, top: 300, width: 340, height: 60 };
    const p = placeCaption({
      viewport: vp,
      halo: ring,
      cardHeight: 200,
      stripHeight: 140,
      keepOut: [hand],
    });
    expect(p.kind).not.toBe('strip');
    expect(STRIP_MIN_BAND).toBeGreaterThan(90);
  });
});

describe('portrait overlap fallback: never onto the hand', () => {
  // Classic phone (412×700) dice step: the modal fills 175–520, the
  // two hand rows sit under it from 590, the header row and discards
  // toggle are above. No slot fits a 237 px card.
  const vp = { width: 412, height: 700 };
  const modal = haloFor({ x: 20, y: 183, w: 372, h: 330 }, vp)!;
  const hand = { left: 12, top: 590, width: 388, height: 100 };
  const header = [
    { left: 12, top: 12, width: 340, height: 34 },
    { left: 300, top: 132, width: 90, height: 24 },
  ];
  test('with the hand as a keep-out the card takes the band over the header', () => {
    const p = placeCaption({
      viewport: vp,
      halo: modal,
      cardHeight: 237,
      avoid: header,
      keepOut: [hand],
    });
    expect(p.kind).toBe('strip');
    const height = Math.min(NARROW_STRIP_HEIGHT_ESTIMATE, p.room ?? 0);
    const card = { left: p.left, top: p.top, width: p.width, height };
    expect(intersectionArea(card, hand)).toBe(0);
    expect(intersectionArea(card, modal)).toBe(0);
  });
  test('without a keep-out the overlap dock stands (the result-panel steps)', () => {
    const p = placeCaption({ viewport: vp, halo: modal, cardHeight: 237, avoid: header });
    expect(p.kind).toBe('below');
    expect(p.top + 237).toBeLessThanOrEqual(vp.height - safeInset(vp.width));
  });
});

/**
 * Round-5 critic: the "watch the bots" card covered a bot's badge at
 * every viewport, and no-target cards parked over the plate and rivers.
 * Geometry from the 3D probes of `tutorial-basics-4` / `-basics-1` /
 * `-scoring-0` (`shots/r6u-before`).
 */
describe('keepOutSoft: regions the card keeps off when it can', () => {
  const desktopRiver = { left: 494, top: 260, width: 478, height: 333 };
  const desktopHand = { left: 371, top: 713, width: 698, height: 77 };
  const desktopBadges = [
    { left: 102, top: 364, width: 165, height: 44 },
    { left: 1173, top: 364, width: 156, height: 44 },
    { left: 635, top: 106, width: 170, height: 44 },
  ];

  test('desktop river card: the side dock slides under the badge instead of covering it', () => {
    const p = placeCaption({
      viewport: desktop,
      halo: desktopRiver,
      cardHeight: 216,
      keepOut: [desktopHand, ...desktopBadges],
    });
    expect(p.kind).toBe('left');
    const card = placementRect(p, { viewport: desktop, halo: desktopRiver, cardHeight: 216 });
    for (const b of desktopBadges) expect(intersectionArea(card, b)).toBe(0);
    expect(intersectionArea(card, desktopHand)).toBe(0);
    // Still beside the ring.
    expect(p.top).toBeLessThanOrEqual(desktopRiver.top + desktopRiver.height);
    expect(p.top + 216).toBeGreaterThanOrEqual(desktopRiver.top);
  });

  test('desktop no-target card: the river interior as a soft keep-out puts the card beside the table', () => {
    const p = placeCaption({
      viewport: desktop,
      halo: null,
      cardHeight: 195,
      keepOut: [desktopHand],
      keepOutSoft: [[desktopRiver], desktopBadges],
    });
    expect(p.kind).toBe('center');
    const card = placementRect(p, { viewport: desktop, halo: null, cardHeight: 195 });
    expect(intersectionArea(card, desktopRiver)).toBe(0);
    for (const b of desktopBadges) expect(intersectionArea(card, b)).toBe(0);
    expect(intersectionArea(card, desktopHand)).toBe(0);
    // In one of the two columns beside the river block, inside the insets.
    expect(
      p.left >= desktopRiver.left + desktopRiver.width || p.left + p.width <= desktopRiver.left,
    ).toBe(true);
    expect(p.left).toBeGreaterThanOrEqual(safeInset(1440) - 1);
    expect(p.left + p.width).toBeLessThanOrEqual(1440 - safeInset(1440) + 1);
  });

  test('the last soft group is dropped first when honouring all of them leaves no room', () => {
    // A 300 px card cannot clear both the badge and the hand in the
    // column beside the river: the badges give way, the river holds.
    const p = placeCaption({
      viewport: desktop,
      halo: null,
      cardHeight: 300,
      keepOut: [desktopHand],
      keepOutSoft: [[desktopRiver], desktopBadges],
    });
    const card = placementRect(p, { viewport: desktop, halo: null, cardHeight: 300 });
    expect(intersectionArea(card, desktopRiver)).toBe(0);
    expect(intersectionArea(card, desktopHand)).toBe(0);
  });

  test('every soft group gives way before a hard keep-out is crossed', () => {
    // Portrait phone: the river block fills the band between the seat
    // strip and the hand, so no centred card clears it — the card falls
    // back to the band (as before) rather than onto the hand.
    const vp = { width: 412, height: 700 };
    const hand = { left: 40, top: 403, width: 332, height: 141 };
    const strip = { left: 12, top: 64, width: 388, height: 34 };
    const river = { left: 106, top: 158, width: 200, height: 147 };
    const p = placeCaption({
      viewport: vp,
      halo: null,
      cardHeight: 216,
      keepOut: [hand, strip],
      keepOutSoft: [[river]],
    });
    const card = placementRect(p, { viewport: vp, halo: null, cardHeight: 216 });
    expect(intersectionArea(card, hand)).toBe(0);
    expect(intersectionArea(card, strip)).toBe(0);
    expect(p).toEqual(
      placeCaption({ viewport: vp, halo: null, cardHeight: 216, keepOut: [hand, strip] }),
    );
  });

  test('phone river card: with the seat strip as a keep-out the strip lands under the hand', () => {
    // 412×700 probe: seat strip 64–98, river ring 166–297, hand 403–544.
    const vp = { width: 412, height: 700 };
    const ring = { left: 116, top: 166, width: 190, height: 131 };
    const hand = { left: 40, top: 403.5, width: 332, height: 140.5 };
    const seatStrip = { left: 12, top: 64, width: 388, height: 34 };
    const chrome = [
      seatStrip,
      { left: 12, top: 12, width: 120, height: 40 },
      { left: 140, top: 552, width: 130, height: 36 },
      { left: 90, top: 600, width: 240, height: 34 },
      { left: 12, top: 651, width: 114, height: 34 },
      { left: 200, top: 651, width: 200, height: 34 },
    ];
    const p = placeCaption({
      viewport: vp,
      halo: ring,
      cardHeight: 216,
      stripHeight: 134,
      avoid: chrome,
      keepOut: [hand, seatStrip],
    });
    expect(p.kind).toBe('strip');
    expect(p.top).toBeGreaterThanOrEqual(hand.top + hand.height + CHROME_GAP);
    expect(p.room).toBeCloseTo(700 - 12 - (hand.top + hand.height + CHROME_GAP), 5);
    // The band ends at the safe line, not a region: no breathing needed,
    // so the 134 px four-line strip fits the 136 px band whole.
    expect(p.bandEndsAtRegion).toBe(false);
    const card = placementRect(p, { viewport: vp, halo: ring, cardHeight: 216, stripHeight: 134 });
    expect(intersectionArea(card, seatStrip)).toBe(0);
    expect(intersectionArea(card, hand)).toBe(0);
    // Without the seat strip as a keep-out the top band still wins; its
    // strip hangs under the safe line and grows up toward it — not a
    // region either.
    const top = placeCaption({
      viewport: vp,
      halo: ring,
      cardHeight: 216,
      stripHeight: 134,
      avoid: chrome,
      keepOut: [hand],
    });
    expect(top.kind).toBe('strip');
    expect(top.top).toBe(12);
    expect(top.bandEndsAtRegion).toBe(false);
    // A band that ends at a region on the far side (the hand under a
    // strip placed below a top-of-screen ring) keeps the breathing.
    const mid = placeCaption({
      viewport: vp,
      halo: { left: 100, top: 60, width: 200, height: 100 },
      cardHeight: 300,
      stripHeight: 134,
      keepOut: [hand, { left: 12, top: 640, width: 388, height: 50 }],
    });
    expect(mid.kind).toBe('strip');
    expect(mid.top).toBe(160 + CHROME_GAP);
    expect(mid.bandEndsAtRegion).toBe(true);
  });
});

describe('sideDockRoom: the band a side card has between the regions crossing its strip', () => {
  // 915×412 river card: ring 331–599 × 100–214, left badge 12–99 × 60–98,
  // hand 146–769 × 291–357.
  const ring = { left: 330.6, top: 100.2, width: 268.5, height: 114.4 };
  const badge = { left: 12, top: 60, width: 87, height: 38 };
  const hand = { left: 146, top: 291, width: 622, height: 66 };
  test('landscape: the badge above and the hand below bound the left strip', () => {
    expect(sideDockRoom(ring, [badge, hand], landscape)).toBeCloseTo(
      291 - CHROME_GAP - (98 + CHROME_GAP),
      5,
    );
    // Without the badge the band runs from the safe inset to the hand.
    expect(sideDockRoom(ring, [hand], landscape)).toBeCloseTo(291 - CHROME_GAP - 12, 5);
  });
  test('unbounded without a side strip or without crossing regions', () => {
    const wide = { left: 12, top: 100, width: 891, height: 100 };
    expect(sideDockRoom(wide, [badge, hand], landscape)).toBe(Number.POSITIVE_INFINITY);
    expect(sideDockRoom(ring, [], landscape)).toBe(Number.POSITIVE_INFINITY);
    // A region mostly inside the ring is the spotlit content.
    const inner = { left: 340, top: 110, width: 100, height: 40 };
    expect(sideDockRoom(ring, [inner], landscape)).toBe(Number.POSITIVE_INFINITY);
  });
  test('a tight side card fits the band the room reports and clears both regions', () => {
    const room = sideDockRoom(ring, [badge, hand], landscape);
    // Tight frame: ~106 px of chrome around three lines and the cue.
    const h = 106 + 3 * 21 + 12;
    expect(h).toBeLessThanOrEqual(room + CHROME_GAP);
    const p = placeCaption({
      viewport: landscape,
      halo: ring,
      cardHeight: h,
      keepOut: [badge, hand],
    });
    expect(p.kind).toBe('left');
    const card = placementRect(p, { viewport: landscape, halo: ring, cardHeight: h });
    expect(intersectionArea(card, badge)).toBe(0);
    expect(intersectionArea(card, hand)).toBe(0);
  });
});

describe('landscape dice strip: stretches over the hand tops under the modal', () => {
  // 915×412 probe: modal ring 149–766 × 128–285, hand row from 291, the
  // 81 px strip at 319 left a 28 px sliver of tile tops showing.
  const modal = { left: 149.5, top: 127.5, width: 616, height: 157 };
  const hand = { left: 122, top: 291, width: 670, height: 66 };
  test('the strip top moves up to the row (never onto the ring) and reports its height', () => {
    const p = placeCaption({
      viewport: landscape,
      halo: modal,
      cardHeight: 240,
      stripHeight: 81,
      keepOut: [hand],
    });
    expect(p.kind).toBe('strip');
    // Up to the row's top less the pad, but never nearer the ring than
    // the pad (the modal's ring ends 6.5 px above the row here).
    expect(p.top).toBe(
      Math.round(Math.max(modal.top + modal.height + STRADDLE_PAD, 291 - STRADDLE_PAD)),
    );
    expect(p.top).toBeLessThan(291);
    expect(p.height).toBe(412 - 12 - p.top);
    // The natural strip already covering the row is left alone.
    const tall = placeCaption({
      viewport: landscape,
      halo: modal,
      cardHeight: 240,
      stripHeight: 112,
      keepOut: [hand],
    });
    expect(tall.top).toBe(412 - 12 - 112);
    expect(tall.height).toBeUndefined();
  });
  test('a row too far above the strip is not chased', () => {
    const far = { left: 122, top: 240, width: 670, height: 117 };
    const p = placeCaption({
      viewport: landscape,
      halo: { ...modal, height: 100 },
      cardHeight: 240,
      stripHeight: 81,
      keepOut: [far],
    });
    expect(p.kind).toBe('strip');
    expect(p.top).toBe(412 - 12 - 81);
    expect(p.height).toBeUndefined();
  });
});

describe('desktop wall-run & dealer-chip soft keep-outs', () => {
  test('side-docked wall card slides up clear of remaining near-wall stacks', () => {
    const wallHalo = { left: 500, top: 260, width: 440, height: 320 };
    const hand = { left: 370, top: 710, width: 700, height: 80 };
    const nearWallRun = { left: 24, top: 520, width: 460, height: 60 };
    const p = placeCaption({
      viewport: desktop,
      halo: wallHalo,
      cardHeight: 200,
      keepOut: [hand],
      keepOutSoft: [[nearWallRun]],
    });
    const card = placementRect(p, { viewport: desktop, halo: wallHalo, cardHeight: 200 });
    expect(intersectionArea(card, nearWallRun)).toBe(0);
    expect(intersectionArea(card, hand)).toBe(0);
  });

  test('left-column river card stays clear of dealer chip and left wall when room exists', () => {
    const riverHalo = { left: 494, top: 260, width: 478, height: 333 };
    const hand = { left: 371, top: 713, width: 698, height: 77 };
    const dealerChip = { left: 430, top: 540, width: 44, height: 44 };
    const leftWallNearEnd = { left: 350, top: 580, width: 120, height: 70 };
    const p = placeCaption({
      viewport: desktop,
      halo: riverHalo,
      cardHeight: 200,
      keepOut: [hand],
      keepOutSoft: [[dealerChip, leftWallNearEnd]],
    });
    const card = placementRect(p, { viewport: desktop, halo: riverHalo, cardHeight: 200 });
    expect(intersectionArea(card, dealerChip)).toBe(0);
    expect(intersectionArea(card, leftWallNearEnd)).toBe(0);
  });
});

describe('placeMeasured: a card that is taller in a narrow column', () => {
  // "Tip: enable the discard hint" on an 844×390 phone, off the live page:
  // 200 px tall across the table, 222 px in the column right of the discards.
  const row = { left: 141.2, top: 272.2, width: 600.1, height: 74.1 };
  const discards = { left: 306.3, top: 105.3, width: 245.1, height: 112.2 };
  const input = {
    viewport: { width: 844, height: 390 },
    halo: null,
    stripHeight: null,
    avoid: [
      { left: 155.4, top: 8, width: 38, height: 38 },
      { left: 377.5, top: 8, width: 89, height: 30.8 },
      { left: 482, top: 4, width: 226, height: 50 },
    ],
    keepOut: [row],
    keepOutSoft: [[discards]],
  };
  const tall = (width: number) => (width < 400 ? 222 : 200);

  /** The widths a card goes through: place, lay out, measure, place again. */
  function widths(remember: boolean): number[] {
    const known = new Map<number, number>();
    let height = 200;
    return Array.from({ length: 8 }, () => {
      const placed = placeMeasured({ ...input, cardHeight: height }, (w) =>
        known.get(Math.round(w)),
      );
      height = tall(placed.width);
      if (remember) known.set(Math.round(placed.width), height);
      return Math.round(placed.width);
    });
  }

  test('settles once it has been measured at both widths', () => {
    // Forgetting what a width measured is what made it jump between the two.
    expect(new Set(widths(false).slice(4)).size).toBe(2);
    expect(new Set(widths(true).slice(2)).size).toBe(1);
  });

  test('is judged by its height now when the new width has not been measured', () => {
    const at = { ...input, cardHeight: 200 };
    expect(placeMeasured(at, () => undefined)).toEqual(placeCaption(at));
  });
});
