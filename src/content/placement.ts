/**
 * Where the action goes on the duration's line, worked out from boxes alone, so it can be tested
 * without a browser. On real WhatsApp the timestamp sits on the duration's line at the bubble's
 * bottom right, so the action goes right after the duration text ("0:10  轉文字") and must not
 * touch the timestamp; when the line has no room, it gets its own line below the audio row.
 */

export type Box = { left: number; top: number; right: number; bottom: number };

/** Space between the duration and the action, and kept around the timestamp. */
export const GAP = 10;

export function intersects(a: Box, b: Box, margin = 0): boolean {
  return (
    a.left < b.right + margin &&
    a.right > b.left - margin &&
    a.top < b.bottom + margin &&
    a.bottom > b.top - margin
  );
}

/**
 * The action's box on the duration's line (viewport coordinates), or null when it does not fit:
 * it would cross the timestamp, or run past the right edge of `bounds` (the bubble).
 */
export function actionSpot(
  duration: Box,
  size: { width: number; height: number },
  meta: Box | null,
  bounds: Box,
): Box | null {
  const left = duration.right + GAP;
  const spot = {
    left,
    top: duration.top,
    right: left + size.width,
    bottom: duration.top + size.height,
  };
  if (spot.right > bounds.right - 2) return null;
  if (meta && intersects(spot, meta, GAP / 2)) return null;
  return spot;
}
