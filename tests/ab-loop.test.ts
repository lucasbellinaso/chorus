import { describe, expect, it } from 'vitest';
import { nextAb } from '../src/ui/ab-loop';

describe('A-B repeat button', () => {
  it('marks the start, then the end and repeats, then switches off', () => {
    const a = nextAb({ stage: 'off', from: 0, to: 0 }, 4);
    expect(a).toEqual({ stage: 'a', from: 4, to: 4 });
    const on = nextAb(a, 7);
    expect(on).toEqual({ stage: 'on', from: 4, to: 7 });
    expect(nextAb(on, 9)).toEqual({ stage: 'off', from: 4, to: 7 });
  });

  it('swaps an end chosen before the start, and allows a single bar', () => {
    expect(nextAb({ stage: 'a', from: 6, to: 6 }, 2)).toEqual({ stage: 'on', from: 2, to: 6 });
    expect(nextAb({ stage: 'a', from: 3, to: 3 }, 3)).toEqual({ stage: 'on', from: 3, to: 3 });
  });
});
