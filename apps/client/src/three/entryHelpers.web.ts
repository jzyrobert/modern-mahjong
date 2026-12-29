import {
  getCameraMotion,
  getClaimTile,
  getRiverInterior,
  getSoftKeepOuts,
  subscribeCameraMotion,
  subscribeClaimTile,
  subscribeRiverInterior,
  subscribeSoftKeepOuts,
} from './core/sceneRects';
import type { ReplayHudLayout, TutorialSceneRects } from './entry';
import {
  desktopBadgeSlots,
  landscapeBadgeSlots,
  portraitApronFor,
  replayCameraFor,
  replayChromeFor,
} from './replay/layout';
import {
  classifyViewport,
  portraitDiceBandShort as diceBandShort,
  portraitDiceLessonTop as diceLessonTop,
  heldHandTopPx,
  PORTRAIT_STRIP_H,
  PORTRAIT_STRIP_TOP,
} from './table/cameraPresets';

/**
 * Pure, zero-`three` layout and scene-rect helpers for the web 3D HUD,
 * tutorial overlay, and replay chrome. Kept separate from the WebGL
 * components so importing `src/three/entry` on `/` or inside root
 * overlays (`DiceCeremony`, `TutorialOverlay`) never pulls `three` into
 * the initial entry bundle.
 */

/** Glass replay chrome maths (see `entry.tsx`). */
export const replayHudLayout: ReplayHudLayout | null = {
  chrome: replayChromeFor,
  badgeSlots: (width, height, insets, opts) => {
    const chrome = replayChromeFor(width, height, insets);
    if (chrome.cls === 'desktop')
      return desktopBadgeSlots(
        replayCameraFor(width, height, insets.top),
        width,
        height,
        chrome,
        opts ?? {},
      );
    if (chrome.cls === 'phone-landscape') return landscapeBadgeSlots(width, chrome, insets);
    return null;
  },
  apron: (width, height, insets) => portraitApronFor(width, height, insets.top),
};

/** Scene bounds the tutorial overlay clips its targets to (`core/sceneRects`). */
export const tutorialSceneRects: TutorialSceneRects | null = {
  subscribe: subscribeRiverInterior,
  getRiverInterior,
  subscribeSoftKeepOuts,
  getSoftKeepOuts,
  subscribeClaimTile,
  getClaimTile,
  subscribeCamera: subscribeCameraMotion,
  getCameraMotion,
};

/** Top of the held hand on phone portrait (see `entry.tsx`). */
export const portraitHeldHandTop: ((width: number, height: number) => number | null) | null = (
  width,
  height,
) => (classifyViewport(width, height) === 'phone-portrait' ? heldHandTopPx(width, height) : null);

/** Short dice band on portrait (see `entry.tsx`). */
export const portraitDiceBandShort:
  | ((width: number, height: number, topInset?: number) => boolean | null)
  | null = (width, height, topInset = 0) =>
  classifyViewport(width, height) === 'phone-portrait'
    ? diceBandShort(width, height, topInset)
    : null;

/** Dice card top while a lesson spotlights it on a short portrait phone (see `entry.tsx`). */
export const portraitDiceLessonTop:
  | ((width: number, height: number, topInset: number, diceCardH: number | null) => number | null)
  | null = (width, height, topInset, diceCardH) =>
  classifyViewport(width, height) === 'phone-portrait'
    ? diceLessonTop(width, height, topInset, diceCardH)
    : null;

/** Bottom of the portrait seat strip (see `entry.tsx`). */
export const portraitStripBottom: ((width: number, height: number) => number | null) | null = (
  width,
  height,
) =>
  classifyViewport(width, height) === 'phone-portrait'
    ? PORTRAIT_STRIP_TOP + PORTRAIT_STRIP_H
    : null;
