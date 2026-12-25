// Pure geometry for following the score while it plays. Kept apart from the
// OSMD adapter so it can be tested without a browser.

export interface Box {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/**
 * The part of the scroller the singer can actually see: the scroller's box
 * clipped to the window, minus the fixed transport bar at the bottom.
 */
export function visibleArea(scroller: Box, windowHeight: number, bottomInset: number): Box {
  return {
    top: Math.max(scroller.top, 0),
    bottom: Math.min(scroller.bottom, windowHeight - bottomInset),
    left: scroller.left,
    right: scroller.right,
  };
}

/**
 * New scroll offsets that bring the active notes into the visible area.
 * `active` covers every sounding glyph (all highlighted voices), so the whole
 * system moves into view, top first, instead of only its first note.
 */
export function revealOffsets(active: Box, visible: Box, scroll: { top: number; left: number }, margin = 24): { top: number; left: number } {
  let { top, left } = scroll;
  const height = visible.bottom - visible.top;
  if (height > 0 && (active.top < visible.top + margin || active.bottom > visible.bottom - margin)) {
    top += active.top - visible.top - margin;
  }
  const width = visible.right - visible.left;
  if (width > 0 && (active.left < visible.left + margin || active.right > visible.right - margin)) {
    left += active.left - visible.left - width / 3;
  }
  return { top: Math.max(0, top), left: Math.max(0, left) };
}

/** Smallest box containing all the given boxes, or undefined for none. */
export function unionBox(boxes: Iterable<Box>): Box | undefined {
  let out: Box | undefined;
  for (const b of boxes) {
    out = out
      ? { top: Math.min(out.top, b.top), bottom: Math.max(out.bottom, b.bottom), left: Math.min(out.left, b.left), right: Math.max(out.right, b.right) }
      : { top: b.top, bottom: b.bottom, left: b.left, right: b.right };
  }
  return out;
}
