import type { FeltSkin, TileBackSkin } from '../../state/game';

/**
 * Felt + tile-back skin presets — hex stops for the gradient ends.
 * The original Vite-era presets used `oklch()`, but RN inline
 * `backgroundColor` rejects oklch on Android, so the table commits
 * to hex everywhere (matches the visual-polish commit 697a7cb's
 * "oklch → hex everywhere" pivot).
 */

export const FELT_SKINS: Record<FeltSkin, { top: string; bottom: string }> = {
  sage: {
    top: '#506a51',
    bottom: '#3e574c',
  },
  jade: {
    top: '#17483A',
    bottom: '#10382F',
  },
  ocean: {
    top: '#4a6f8a',
    bottom: '#2c4a63',
  },
  rose: {
    top: '#9c5a4a',
    bottom: '#683425',
  },
};

export const TILE_BACK_SKINS: Record<TileBackSkin, { top: string; bottom: string }> = {
  cream: {
    top: '#ece4d3',
    bottom: '#c5b89f',
  },
  blue: {
    top: '#7fa9c1',
    bottom: '#5a8cb0',
  },
  plum: {
    top: '#b87fb6',
    bottom: '#9a5598',
  },
  mint: {
    top: '#84cdb4',
    bottom: '#5cae93',
  },
};
