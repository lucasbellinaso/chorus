import { describe, expect, it } from 'vitest';
import { minFlowZoom } from '../src/notation/osmd-view';

describe('minFlowZoom', () => {
  it('keeps the score readable on each screen, scrolling below it', () => {
    expect(minFlowZoom({ desktop: true, height: 540 })).toBe(0.85);
    expect(minFlowZoom({ desktop: false, height: 400 })).toBe(0.6);
    expect(minFlowZoom({ desktop: false, height: 300 })).toBe(0.44);
  });
});
