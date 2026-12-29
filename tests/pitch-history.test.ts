import { describe, expect, it } from 'vitest';
import { appendPitch, frequencyAt, HISTORY_MS, pitchPlot, type PitchPoint } from '../src/tuner/pitch-history';

describe('live pitch history', () => {
  it('centres the selected reference, with a symmetric ±15-cent green band', () => {
    const plot = pitchPlot([], 440, 0, 300, 200);
    expect(plot.y(0)).toBe(100);
    expect(plot.bandTop).toBe(85);
    expect(plot.bandBottom).toBeCloseTo(115);
    expect(frequencyAt(440, 1200)).toBe(880);
  });
  it('preserves the real octave and expands the displayed frequency range', () => {
    const plot = pitchPlot([{ at: 0, hz: 440 }, { at: 50, hz: 880 }], 440, 50, 300, 200);
    expect(plot.extent).toBe(1600);
    expect(plot.path).toBe('M298.50,100.00 L300.00,25.00');
  });
  it('breaks the red trace for silence and delayed samples', () => {
    const points = [{ at: 0, hz: 440 }, { at: 50, hz: null }, { at: 100, hz: 440 }, { at: 500, hz: 440 }];
    expect(pitchPlot(points, 440, 500, 300, 200).path.match(/M/g)).toHaveLength(3);
  });
  it('retains only the rolling window and rejects non-finite pitches', () => {
    const points: PitchPoint[] = [];
    appendPitch(points, 0, 440);
    appendPitch(points, HISTORY_MS + 1, NaN);
    expect(points).toEqual([{ at: HISTORY_MS + 1, hz: null }]);
  });
});
