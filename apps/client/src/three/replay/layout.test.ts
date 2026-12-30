import { describe, expect, test } from 'vitest';
import {
  cameraFor,
  matchRowFor,
  ownRowGap,
  PORTRAIT_BAND_TOP,
  PORTRAIT_CHROME_TOP,
  PORTRAIT_STRIP_TOP,
  portraitMetrics,
  projectPreset,
  rowOverhangFeltFor,
  sideSeamFeltFor,
} from '../table/cameraPresets';
import {
  HAND_Z,
  OWN_HAND_Z,
  rowTuningFor,
  SIDE_MELD_GAP_BEHIND,
  SIDE_WALL_IN_LOW,
} from '../table/layout';
import { TILE_D, TILE_H } from '../tiles/geometry';
import {
  desktopBadgeSlots,
  landscapeBadgeSlots,
  portraitApronFor,
  REPLAY_BADGE_H,
  replayCameraFor,
  replayChromeFor,
  replayHeldFrameFor,
  replaySyncTuning,
  SIDE_KEY_Z,
  sideOuterExtent,
} from './layout';

const NO_INSETS = { top: 0, bottom: 0, left: 0, right: 0 };

describe('replayChromeFor', () => {
  test('portrait: the dock under the held hand is the match footer + tray', () => {
    for (const [w, h] of [
      [412, 700],
      [360, 640],
      [412, 915],
    ] as const) {
      const c = replayChromeFor(w, h, NO_INSETS);
      const m = portraitMetrics(h);
      expect(c.cls).toBe('phone-portrait');
      expect(c.pad).toBe(12);
      expect(c.chromeTop).toBe(PORTRAIT_CHROME_TOP);
      expect(c.stripTop).toBe(PORTRAIT_STRIP_TOP);
      expect(c.stripTop + c.stripH).toBeLessThan(PORTRAIT_BAND_TOP);
      // The hand's baseline (`heldBottom` above the bottom) sits one
      // tray gap above the dock's top edge.
      expect(c.dockBottom + c.dockH + m.trayGap).toBe(m.heldBottom);
      expect(c.fullscreenReserve).toBe(0);
    }
  });
  test('landscape: 8 px chrome pad, dense footer, fullscreen reserve', () => {
    const c = replayChromeFor(915, 412, NO_INSETS);
    expect(c.cls).toBe('phone-landscape');
    expect(c.chromeTop).toBe(8);
    expect(c.chromeH).toBe(38);
    expect(c.footerH).toBe(40);
    expect(c.footerBottom).toBe(5);
    expect(c.fullscreenReserve).toBeGreaterThan(124);
  });
  test('desktop: 24 px pad and the footer panel clears the hand row', () => {
    const w = 1440;
    const h = 900;
    const c = replayChromeFor(w, h, NO_INSETS);
    expect(c.cls).toBe('desktop');
    expect(c.pad).toBe(24);
    const handBottom = projectPreset(cameraFor(w, h), w, h, [0, 0, OWN_HAND_Z + TILE_D / 2]).y;
    expect(h - c.footerBottom - c.footerH).toBeGreaterThan(handBottom + 8);
  });
  test('tablets and low windows: the footer stays under the hand', () => {
    for (const [w, h] of [
      [768, 600],
      [768, 900],
      [768, 1024],
      [820, 1180],
      [1000, 900],
      [1024, 600],
      [1024, 768],
      [1280, 739],
      [1280, 800],
    ] as const) {
      const c = replayChromeFor(w, h, NO_INSETS);
      const handBottom = projectPreset(cameraFor(w, h), w, h, [0, 0, OWN_HAND_Z + TILE_D / 2]).y;
      expect(h - c.footerBottom - c.footerH, `${w}x${h}`).toBeGreaterThan(handBottom + 8);
      expect(c.footerTwoRows, `${w}x${h}`).toBe(w < 1000 && h >= 900);
    }
  });
  test('device insets push the chrome and the dock inward', () => {
    const c = replayChromeFor(412, 700, { top: 30, bottom: 20, left: 0, right: 0 });
    expect(c.chromeTop).toBe(PORTRAIT_CHROME_TOP + 30);
    expect(c.stripTop).toBe(PORTRAIT_STRIP_TOP + 30);
    expect(c.dockBottom).toBe(32);
  });
});

describe('camera + held hand', () => {
  test('the replay camera is the match camera; only portrait holds the hand', () => {
    expect(replayCameraFor(1440, 900, 0)).toEqual(cameraFor(1440, 900, 0));
    expect(replayCameraFor(915, 412, 0)).toEqual(cameraFor(915, 412, 0));
    expect(replayHeldFrameFor(1440, 900, 0)).toBeNull();
    expect(replayHeldFrameFor(915, 412, 0)).toBeNull();
    const held = replayHeldFrameFor(412, 700, 0);
    expect(held).not.toBeNull();
    expect(held!.pxPerUnit).toBeGreaterThanOrEqual(44);
  });
  test('sync tuning mirrors the match per viewport class', () => {
    expect(replaySyncTuning('phone-portrait', true)).toMatchObject({
      riverScale: 1.36,
      nearWallDim: 1,
      // Portrait side rows step out for the yawed walls (`SIDE_SEAT_OUT_PORTRAIT`).
      sideSeatOut: 0.25,
      farSeatOut: 0.3,
      farMeldsOnRail: false,
      ownMeldsStanding: true,
    });
    expect(replaySyncTuning('phone-landscape', false)).toMatchObject({
      riverScale: 1,
      nearWallDim: 0.85,
      farMeldsOnRail: true,
      leftMeldGap: SIDE_MELD_GAP_BEHIND,
      sideWallIn: 0,
      rows: undefined,
      sideSeamCamera: undefined,
      sideSeamFelt: undefined,
    });
    expect(replaySyncTuning('desktop', false).sideSeatOut).toBeGreaterThan(0);
  });
  test('sync tuning forwards match-table phone wall/meld seam fields when given the active camera view', () => {
    // Phone portrait: side seam projection tuning + camera-sized row overhang tuning.
    const portraitPreset = replayCameraFor(412, 700, 0);
    const portraitTuning = replaySyncTuning('phone-portrait', true, {
      preset: portraitPreset,
      width: 412,
      height: 700,
    });
    expect(portraitTuning).toMatchObject({
      sideWallIn: 0,
      leftMeldGap: undefined,
      sideSeamCamera: portraitPreset.position,
      sideSeamFelt: sideSeamFeltFor(portraitPreset, 412, 700),
      rows: {
        ...rowTuningFor(portraitPreset.position, rowOverhangFeltFor(portraitPreset, 412, 700), 0),
        ownOverhangGap: ownRowGap('phone-portrait'),
      },
    });

    // Phone landscape: inward side walls, wider left-meld gap, and landscape row tuning.
    const landscapePreset = replayCameraFor(915, 412, 0, matchRowFor('phone-landscape', []));
    const landscapeTuning = replaySyncTuning('phone-landscape', false, {
      preset: landscapePreset,
      width: 915,
      height: 412,
    });
    expect(landscapeTuning).toMatchObject({
      sideWallIn: SIDE_WALL_IN_LOW,
      leftMeldGap: SIDE_MELD_GAP_BEHIND,
      sideSeamCamera: undefined,
      sideSeamFelt: undefined,
      rows: {
        ...rowTuningFor(
          landscapePreset.position,
          rowOverhangFeltFor(landscapePreset, 915, 412),
          SIDE_WALL_IN_LOW,
        ),
        ownOverhangGap: ownRowGap('phone-landscape'),
      },
    });

    // Desktop: camera-sized row tuning, no phone wall step or portrait seam camera.
    const desktopPreset = replayCameraFor(1440, 900, 0, matchRowFor('desktop', []));
    const desktopTuning = replaySyncTuning('desktop', false, {
      preset: desktopPreset,
      width: 1440,
      height: 900,
    });
    expect(desktopTuning).toMatchObject({
      sideWallIn: 0,
      leftMeldGap: undefined,
      sideSeamCamera: undefined,
      sideSeamFelt: undefined,
      rows: {
        ...rowTuningFor(desktopPreset.position, rowOverhangFeltFor(desktopPreset, 1440, 900), 0),
        ownOverhangGap: ownRowGap('desktop'),
      },
    });
  });
});

describe('badge slots', () => {
  test('desktop: far badge above the far rail, side badges outboard of the racks', () => {
    const w = 1440;
    const h = 900;
    const chrome = replayChromeFor(w, h, NO_INSETS);
    const preset = cameraFor(w, h);
    const slots = desktopBadgeSlots(preset, w, h, chrome);
    expect(slots.top.centerX).toBe(w / 2);
    expect(slots.top.top!).toBeGreaterThanOrEqual(chrome.chromeTop + chrome.chromeH + 8);
    const farRail = projectPreset(preset, w, h, [0, 0.55, -13]).y;
    expect(slots.top.top! + REPLAY_BADGE_H).toBeLessThan(farRail);
    const leftFace = projectPreset(preset, w, h, [-HAND_Z - TILE_D / 2, TILE_H, 0]).x;
    const rightFace = projectPreset(preset, w, h, [HAND_Z + TILE_D / 2, TILE_H, 0]).x;
    expect(w - slots.left.right!).toBeLessThan(leftFace);
    expect(slots.right.left!).toBeGreaterThan(rightFace);
    expect(slots.left.top).toBe(slots.right.top);
  });
  test('desktop: ≥ 12 px between a side badge and the widest tile the seat can show', () => {
    const w = 1440;
    const h = 900;
    const chrome = replayChromeFor(w, h, NO_INSETS);
    const preset = cameraFor(w, h);
    const outer = sideOuterExtent();
    for (const revealed of [false, true]) {
      const slots = desktopBadgeSlots(preset, w, h, chrome, { sideRevealed: revealed });
      // The seat's tiles level with the badge's height band: a revealed
      // rack lies flat (melds too), a concealed one stands.
      for (const y of revealed ? [0, TILE_D] : [0, TILE_D, TILE_H]) {
        for (const z of [0, 1.5, SIDE_KEY_Z]) {
          const left = projectPreset(preset, w, h, [-outer, y, z]).x;
          const right = projectPreset(preset, w, h, [outer, y, z]).x;
          expect(left - (w - slots.left.right!)).toBeGreaterThanOrEqual(12);
          expect(slots.right.left! - right).toBeGreaterThanOrEqual(12);
        }
      }
    }
  });
  test('tablets: side badges with no room beside the table sit in the corners', () => {
    const slotsFor = (w: number, h: number, sideRevealed: boolean) =>
      desktopBadgeSlots(cameraFor(w, h), w, h, replayChromeFor(w, h, NO_INSETS), { sideRevealed });
    for (const [w, h] of [
      [768, 1024],
      [820, 1180],
      [1024, 768],
    ] as const)
      for (const revealed of [false, true]) {
        const { left, right } = slotsFor(w, h, revealed);
        expect(left).toEqual({ left: 24, top: 76 });
        expect(right).toEqual({ right: 24, top: 76 });
      }
    for (const [w, h] of [
      [1024, 600],
      [1280, 800],
    ] as const)
      expect(slotsFor(w, h, true).left.left).toBeUndefined();
  });
  test('landscape: the far badge rides in the chrome row', () => {
    const chrome = replayChromeFor(915, 412, NO_INSETS);
    const slots = landscapeBadgeSlots(915, chrome, NO_INSETS);
    expect(slots.top.centerX).toBe(Math.round(915 / 2));
    expect(slots.top.top!).toBeLessThan(chrome.chromeTop + chrome.chromeH);
    expect(slots.left.top!).toBeGreaterThan(chrome.chromeTop + chrome.chromeH);
    expect(slots.right.top!).toBeGreaterThan(slots.left.top!);
  });
  test.each([844, 800, 780, 740, 667, 640, 568])(
    'landscape %i wide: the far badge fits between the status pill and the buttons',
    (width) => {
      const chrome = replayChromeFor(width, 360, NO_INSETS);
      const { centerX, maxWidth } = landscapeBadgeSlots(width, chrome, NO_INSETS).top;
      const buttons = width - chrome.pad - chrome.fullscreenReserve - 3 * chrome.chromeH - 2 * 8;
      expect(centerX! + maxWidth! / 2).toBeLessThanOrEqual(buttons - 8);
      expect(chrome.showCounter).toBe(width >= 640);
      expect(centerX! - maxWidth! / 2).toBeGreaterThanOrEqual(
        chrome.pad + chrome.chromeH + 8 + (width >= 640 ? 178 : 102),
      );
      expect(maxWidth).toBeGreaterThanOrEqual(100);
    },
  );
});

describe('portraitApronFor', () => {
  test('portrait: the band runs from the near rail to the held hand, above the dock', () => {
    for (const [w, h] of [
      [412, 700],
      [360, 640],
      [412, 915],
    ] as const) {
      const apron = portraitApronFor(w, h, 0)!;
      expect(apron).not.toBeNull();
      const chrome = replayChromeFor(w, h, NO_INSETS);
      const railBottom = projectPreset(cameraFor(w, h), w, h, [0, 0, 13]).y;
      expect(apron.top).toBe(Math.round(railBottom));
      expect(apron.height).toBeGreaterThanOrEqual(24);
      // The apron ends at the hand's top, which sits above the dock.
      expect(apron.top + apron.height).toBeLessThan(h - chrome.dockBottom - chrome.dockH);
    }
  });
  test('null off portrait', () => {
    expect(portraitApronFor(915, 412, 0)).toBeNull();
    expect(portraitApronFor(1440, 900, 0)).toBeNull();
  });
});
