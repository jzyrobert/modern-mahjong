/**
 * Physical tile dimensions in world units (1 unit ≈ 26 mm, a Hong Kong
 * tile's width). Face is +Z in object space; the back is −Z.
 *
 * Kept in a zero-`three` module so layout / camera-preset / replay-HUD
 * math modules can read these constants without statically pulling
 * `three` (or `RoundedBoxGeometry`) into the initial web bundle.
 */
export const TILE_W = 1.0;
export const TILE_H = 1.36;
export const TILE_D = 0.62;
export const TILE_RADIUS = 0.08;

/**
 * Corner segments. 2 → a 5×5 grid per face = 300 triangles per tile,
 * 40.8k for the full 136-tile pool (the previous 3 → 588 / 80k blew
 * most of the 150k in-game triangle budget on tiles alone). The edge
 * radius still reads as a soft bevel at phone size.
 */
export const TILE_SEGMENTS = 2;
