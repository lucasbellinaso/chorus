import { describe, expect, it } from 'vitest';
import { revealOffsets, unionBox, visibleArea } from '../src/notation/reveal';

const box = (top: number, bottom: number, left = 0, right = 100) => ({ top, bottom, left, right });

describe('following the score while it plays', () => {
  it('counts only the part of the score box above the transport bar as visible', () => {
    // Phone, 780 px tall, score box starting low on the page, 120 px bar.
    expect(visibleArea(box(562, 1030), 780, 120)).toEqual(box(562, 660));
    expect(visibleArea(box(-50, 600), 780, 120)).toEqual(box(0, 600));
  });

  it('scrolls when the notes are hidden under the transport bar, even if inside the box', () => {
    const visible = visibleArea(box(562, 1030), 780, 120);
    const next = revealOffsets(box(700, 760, 10, 40), visible, { top: 0, left: 0 });
    expect(next.top).toBe(700 - 562 - 24);
    expect(next.left).toBe(0);
  });

  it('brings the top of the whole system into view, not only its first note', () => {
    const active = unionBox([box(300, 320), box(420, 440), box(560, 580), box(690, 710)])!;
    expect(active).toEqual(box(300, 710));
    const next = revealOffsets(active, box(100, 640), { top: 500, left: 0 });
    expect(next.top).toBe(500 + 300 - 100 - 24);
  });

  it('leaves the scroll alone when the notes are already in view', () => {
    expect(revealOffsets(box(200, 260, 20, 60), box(100, 640), { top: 80, left: 0 })).toEqual({ top: 80, left: 0 });
  });

  it('never scrolls to a negative offset', () => {
    expect(revealOffsets(box(90, 120, 20, 60), box(100, 640), { top: 5, left: 0 }).top).toBe(0);
    expect(unionBox([])).toBeUndefined();
  });
});
