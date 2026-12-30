/**
 * Our own drawing of the characters on the tiles, for systems with no
 * Chinese font. Each is the centre line of its strokes in a square of
 * `INK_BOX` units, to be stroked `width` wide with round caps and joins.
 * Absolute `M L H V Q Z` commands only, so an SVG `<Path>` and a canvas
 * `Path2D` both read them.
 */
export interface TileInk {
  d: string;
  width: number;
}

export const INK_BOX = 100;

export const TILE_INK: Readonly<Record<string, TileInk>> = {
  一: { width: 9, d: 'M10 50H90' },
  二: { width: 9, d: 'M22 26H78 M10 76H90' },
  三: { width: 9, d: 'M18 19H82 M25 49H75 M10 81H90' },
  四: { width: 8, d: 'M14 20H86V84H14Z M39 20V42Q39 56 26 64 M60 20V50Q60 60 70 60H84' },
  五: { width: 8.5, d: 'M16 16H84 M48 16L38 84 M20 48H72L68 84 M8 84H92' },
  六: { width: 9, d: 'M50 9V24 M10 38H90 M36 54Q28 74 12 89 M62 54Q76 70 88 89' },
  七: { width: 9, d: 'M10 51L90 36 M44 11V74Q44 87 57 87H86V72' },
  八: { width: 9, d: 'M37 24Q34 62 10 87 M57 15Q64 62 91 87' },
  九: { width: 9, d: 'M14 35H67V74Q67 87 78 87H91V71 M40 10V36Q40 68 10 89' },
  萬: {
    width: 7,
    d: 'M8 14H92 M32 5V24 M68 5V24 M24 33H76V59H24Z M24 46H76 M50 33V84 M12 95V70H88V87Q88 95 78 95 M30 85L66 82 M60 77L70 90',
  },
  東: {
    width: 9.5,
    d: 'M10 17H90 M50 6V94 M24 33H76V65H24Z M24 49H76 M46 65Q34 81 10 90 M54 65Q66 81 90 90',
  },
  南: {
    width: 9,
    d: 'M12 19H88 M50 6V35 M14 94V35H86V85Q86 94 75 94 M36 47L41 56 M64 47L59 56 M29 60H71 M29 76H71 M50 60V92',
  },
  西: {
    width: 9.5,
    d: 'M10 15H90 M14 37H86V88H14Z M38 15V44Q38 58 28 67 M62 15V56Q62 65 71 65H84',
  },
  北: {
    width: 10.5,
    d: 'M38 10V91 M12 36H38 M8 79L38 67 M62 10V76Q62 88 74 88H92V73 M62 47L88 32',
  },
  中: { width: 9, d: 'M16 28H84V64H16Z M50 6V94' },
  發: {
    width: 6.5,
    d: 'M14 13H40Q33 35 8 47 M15 25L27 35 M58 7Q68 34 92 46 M80 9L68 21 M91 21L77 32 M12 54H42V67H14V80H42V88Q42 95 30 95 M58 53V60Q58 68 50 72 M58 53H80V62Q80 67 92 67 M53 77H84Q74 91 50 96 M60 80Q72 92 92 96',
  },
};
