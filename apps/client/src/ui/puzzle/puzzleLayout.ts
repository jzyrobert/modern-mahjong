/** Size from the actual inner tray width, including the two-pixel focus ring. */
export function rackLayout(width: number, picker = false) {
  const columns = picker ? 9 : width >= 14 * 42 ? 14 : 7;
  const gap = picker ? 1 : 3;
  const tileWidth = Math.max(
    1,
    Math.min(picker ? 42 : 54, Math.floor((width + gap) / columns) - gap - 4),
  );
  return { tileWidth, tileHeight: Math.round((tileWidth * 50) / 36), columns, gap };
}

/** Put the challenge and its selector alongside one another on short screens. */
export function puzzleLayout(width: number, height: number) {
  const side = width >= 568 && width > height && height < 520;
  const compact = width < 840 || side;
  const padding = side ? 8 : compact ? 12 : 28;
  const gap = side ? 12 : compact ? 12 : 20;
  const rail = side ? Math.max(240, Math.min(292, Math.floor(width * 0.34))) : 0;
  const inner = Math.min(1000, width) - padding * 2;
  return { side, compact, padding, gap, rail, tableWidth: inner - (side ? rail + gap : 0) };
}
