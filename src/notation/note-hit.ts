// Touch targets are geometry, not painted overlays: exact glyph hits retain
// precedence, and near misses resolve to the nearest visible notehead.
// Coordinates are normalized to the owning SVG so flow translation, page
// scrolling and CSS scaling don't require reindexing during animation.
export interface NoteHit {
  id: string;
  partId: string;
  x: number;
  y: number;
}
type Box = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom' | 'width' | 'height'>;
interface PageHits {
  svg: Element;
  notes: NoteHit[];
}

export const TOUCH_RADIUS_X = 22;
export const TOUCH_RADIUS_Y = 18;
export const MOUSE_RADIUS = 5;

export function tapRadius(pointerType: string, coarse: boolean): { x: number; y: number } {
  return pointerType === 'touch' || pointerType === 'pen' || (!pointerType && coarse)
    ? { x: TOUCH_RADIUS_X, y: TOUCH_RADIUS_Y }
    : { x: MOUSE_RADIUS, y: MOUSE_RADIUS };
}

export function noteHead(element: Element): Element {
  return element.matches('.vf-notehead') ? element : element.querySelector('.vf-notehead') ?? element;
}

function hasArea(box: Box): boolean {
  return box.width > 0 && box.height > 0 && Number.isFinite(box.left) && Number.isFinite(box.top);
}

function lowerBound(notes: readonly NoteHit[], x: number): number {
  let lo = 0, hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (notes[mid]!.x < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export class NoteHitIndex {
  private pages: PageHits[] = [];

  constructor(elements: ReadonlyMap<string, Element[]>, pitchedParts: ReadonlyMap<string, string>) {
    const pages = new Map<Element, { rect: Box; notes: NoteHit[] }>();
    for (const [id, glyphs] of elements) {
      const partId = pitchedParts.get(id);
      if (partId === undefined) continue; // rests are still selectable by exact tap
      for (const glyph of glyphs) {
        const head = noteHead(glyph);
        const svg = head.closest('svg');
        if (!svg) continue;
        let page = pages.get(svg);
        if (!page) {
          const rect = svg.getBoundingClientRect();
          if (!hasArea(rect)) continue;
          pages.set(svg, page = { rect, notes: [] });
        }
        const r = head.getBoundingClientRect();
        if (!hasArea(r)) continue;
        page.notes.push({ id, partId, x: (r.left + r.width / 2 - page.rect.left) / page.rect.width,
          y: (r.top + r.height / 2 - page.rect.top) / page.rect.height });
      }
    }
    this.pages = [...pages].map(([svg, page]) => ({ svg, notes: page.notes.sort((a, b) => a.x - b.x) }));
  }

  nearest(x: number, y: number, viewport: Box, radius: { x: number; y: number },
    preferred: ReadonlySet<string> | null = null): string | undefined {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !hasArea(viewport)
      || x < viewport.left || x > viewport.right || y < viewport.top || y > viewport.bottom
      || radius.x <= 0 || radius.y <= 0) return undefined;
    let best: NoteHit | undefined;
    let bestDistance = 1; // elliptical hit area in CSS pixels
    for (const page of this.pages) {
      if (!page.svg.isConnected) continue;
      const rect = page.svg.getBoundingClientRect();
      if (!hasArea(rect) || x < rect.left - radius.x || x > rect.right + radius.x
        || y < rect.top - radius.y || y > rect.bottom + radius.y) continue;
      const from = (x - radius.x - rect.left) / rect.width;
      const to = (x + radius.x - rect.left) / rect.width;
      for (let i = lowerBound(page.notes, from); i < page.notes.length; i++) {
        const note = page.notes[i]!;
        if (note.x > to) break;
        const cx = rect.left + note.x * rect.width;
        const cy = rect.top + note.y * rect.height;
        // A clipped/offscreen note cannot steal a nearby visible touch.
        if (cx < viewport.left || cx > viewport.right || cy < viewport.top || cy > viewport.bottom) continue;
        const distance = ((cx - x) / radius.x) ** 2 + ((cy - y) / radius.y) ** 2;
        const preferredTie = best && Math.abs(distance - bestDistance) <= 1e-9
          && preferred?.has(note.partId) && !preferred.has(best.partId);
        if (distance <= 1 && (!best || distance < bestDistance - 1e-9 || preferredTie)) {
          best = note;
          bestDistance = distance;
        }
      }
    }
    return best?.id;
  }
}
