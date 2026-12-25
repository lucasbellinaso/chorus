import { describe, expect, it } from 'vitest';
import { SecondOrderEase } from '../src/audio/ease';

describe('second-order easing of the loudness level', () => {
  it('rises from rest with zero slope, never overshoots and arrives', () => {
    const ease = new SecondOrderEase(0.6);
    const curve = ease.moveTo(1.15, 10, 0.2);
    expect(curve[0]).toEqual({ time: 10, value: 0.6 });
    expect(ease.slopeAt(10)).toBeCloseTo(0, 10);
    for (let i = 1; i < curve.length; i++) {
      expect(curve[i]!.value).toBeGreaterThanOrEqual(curve[i - 1]!.value);
      expect(curve[i]!.value).toBeLessThanOrEqual(1.15);
    }
    expect(curve[curve.length - 1]!.value).toBeCloseTo(1.15, 2);
    // Matches the formula y0 + Δ·[1 − (1 + t/τ)·e^(−t/τ)] at one time constant.
    expect(ease.valueAt(10.2)).toBeCloseTo(0.6 + 0.55 * (1 - 2 * Math.exp(-1)), 10);
  });

  it('falls the same way', () => {
    const ease = new SecondOrderEase(1.3);
    const curve = ease.moveTo(0.45, 0, 0.1);
    for (let i = 1; i < curve.length; i++) expect(curve[i]!.value).toBeLessThanOrEqual(curve[i - 1]!.value);
    expect(Math.min(...curve.map((p) => p.value))).toBeGreaterThanOrEqual(0.45);
  });

  it('turns to a new mark mid-way without a jump in value or slope', () => {
    const ease = new SecondOrderEase(0.6);
    ease.moveTo(1.3, 0, 0.2);
    const value = ease.valueAt(0.15);
    const slope = ease.slopeAt(0.15);
    const curve = ease.moveTo(0.8, 0.15, 0.2);
    expect(curve[0]!.value).toBeCloseTo(value, 12);
    expect(ease.slopeAt(0.15)).toBeCloseTo(slope, 9);
  });

  it('jumps at once when asked', () => {
    const ease = new SecondOrderEase(1);
    ease.moveTo(0.45, 0, 0.3);
    ease.jumpTo(1.15, 0.1);
    expect(ease.valueAt(0.1)).toBe(1.15);
    expect(ease.valueAt(5)).toBe(1.15);
  });
});
