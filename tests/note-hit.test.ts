// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { NoteHitIndex, tapRadius } from '../src/notation/note-hit';

const svgNS = 'http://www.w3.org/2000/svg';
const rect = (x: number, y: number, w: number, h: number) => new DOMRect(x, y, w, h);
const viewport = rect(0, 0, 300, 250);
const radius = tapRadius('touch', true);
function layout() {
  const svg = document.createElementNS(svgNS, 'svg');
  document.body.append(svg);
  let bounds = rect(0, 0, 600, 300);
  svg.getBoundingClientRect = () => bounds;
  const elements = new Map<string, Element[]>();
  const parts = new Map<string, string>();
  function add(id: string, x: number, y: number, part?: string) {
    const glyph = document.createElementNS(svgNS, 'g');
    const head = document.createElementNS(svgNS, 'g');
    head.setAttribute('class', 'vf-notehead');
    // The stem extends well beyond the notehead; only the head should
    // influence a near miss.
    glyph.getBoundingClientRect = () => rect(x - 4, y - 35, 8, 39);
    head.getBoundingClientRect = () => rect(x - 4, y - 3, 8, 6);
    svg.append(glyph);
    glyph.append(head);
    elements.set(id, [...elements.get(id) ?? [], glyph]);
    if (part !== undefined) parts.set(id, part);
  }
  return { add, index: () => new NoteHitIndex(elements, parts), svg, move: (r: DOMRect) => { bounds = r; } };
}
afterEach(() => { document.body.replaceChildren(); });

describe('forgiving score note taps', () => {
  it('accepts a finger near a tiny notehead but not remote whitespace or a mouse far away', () => {
    const f = layout();
    f.add('a', 60, 90, 'S');
    const hit = f.index();
    expect(hit.nearest(77, 94, viewport, radius)).toBe('a');
    expect(hit.nearest(60, 107, viewport, radius)).toBe('a');
    expect(hit.nearest(77, 94, viewport, tapRadius('mouse', true))).toBeUndefined();
    expect(hit.nearest(90, 90, viewport, radius)).toBeUndefined();
    expect(hit.nearest(60, 55, viewport, radius)).toBeUndefined();
  });
  it('chooses the nearest head horizontally and vertically without jumping to another voice', () => {
    const f = layout();
    f.add('s1', 60, 80, 'S');
    f.add('s2', 85, 80, 'S');
    f.add('a1', 60, 105, 'A');
    const hit = f.index();
    expect(hit.nearest(77, 81, viewport, radius)).toBe('s2');
    expect(hit.nearest(60, 98, viewport, radius, new Set(['S']))).toBe('a1');
    expect(hit.nearest(60, 87, viewport, radius, new Set(['A']))).toBe('s1');
  });
  it('uses the selected voice only for a geometric tie, not when another note is closer', () => {
    const f = layout();
    f.add('s', 60, 80, 'S');
    f.add('a', 60, 80, 'A');
    const hit = f.index();
    expect(hit.nearest(60, 80, viewport, radius, new Set(['A']))).toBe('a');
  });
  it('follows flow translation, vertical scrolling and zoom without rebuilding', () => {
    const f = layout();
    f.add('a', 200, 100, 'A');
    const hit = f.index();
    f.move(rect(-100, -20, 600, 300));
    expect(hit.nearest(100, 80, viewport, radius)).toBe('a');
    f.move(rect(-100, -20, 1200, 600));
    expect(hit.nearest(300, 180, viewport, radius)).toBe('a');
    expect(hit.nearest(100, 80, viewport, radius)).toBeUndefined();
  });
  it('ignores rests, clipped notes, detached pages and taps outside the sheet', () => {
    const f = layout();
    f.add('rest', 60, 80);
    f.add('offscreen', 305, 100, 'S');
    f.add('visible', 289, 100, 'A');
    const hit = f.index();
    expect(hit.nearest(60, 80, viewport, radius)).toBeUndefined();
    expect(hit.nearest(299, 100, viewport, radius)).toBe('visible');
    expect(hit.nearest(302, 100, viewport, radius)).toBeUndefined();
    f.svg.remove();
    expect(hit.nearest(289, 100, viewport, radius)).toBeUndefined();
  });
  it('keeps multiple heads for the same score event and handles older touch click events', () => {
    const f = layout();
    f.add('chord', 60, 80, 'S');
    f.add('chord', 60, 110, 'S');
    const hit = f.index();
    expect(hit.nearest(74, 110, viewport, tapRadius('', true))).toBe('chord');
    expect(hit.nearest(74, 80, viewport, tapRadius('', false))).toBeUndefined();
  });
});
