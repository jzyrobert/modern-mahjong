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
