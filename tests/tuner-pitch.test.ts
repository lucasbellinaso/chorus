import { describe, expect, it } from 'vitest';
import { PitchDetector, centsFromTarget, frameSize, midiHz, tuningStatus } from '../src/tuner/pitch';

function signal(hz: number, rate: number, harmonics = false, amplitude = 0.25): Float32Array {
  const data = new Float32Array(frameSize(rate));
  for (let i = 0; i < data.length; i++) {
    const phase = 2 * Math.PI * hz * i / rate;
    data[i] = amplitude * (harmonics
      ? 0.35 * Math.sin(phase) + 0.7 * Math.sin(2 * phase + 0.3) + 0.25 * Math.sin(3 * phase)
      : Math.sin(phase));
  }
  return data;
}

describe('local YIN pitch detector', () => {
  const detector = new PitchDetector();
  for (const rate of [22050, 44100, 48000, 96000, 192000]) {
    for (const hz of [65.406, 98, 130.813, 220, 440, 880, 1046.5]) {
      it(`estimates ${hz} Hz at ${rate} samples/sec within 5 cents`, () => {
        const measured = detector.estimate(signal(hz, rate, true), rate);
        expect(measured).not.toBeNull();
        expect(Math.abs(1200 * Math.log2(measured!.hz / hz))).toBeLessThan(5);
      });
    }
  }

  it('does not report silence, DC, low-level signals or white noise as pitch', () => {
    const rate = 48000;
    expect(detector.estimate(new Float32Array(4096), rate)).toBeNull();
    expect(detector.estimate(new Float32Array(4096).fill(0.3), rate)).toBeNull();
    expect(detector.estimate(signal(220, rate, false, 0.001), rate)).toBeNull();
    let seed = 1234;
    const noise = new Float32Array(4096).map(() => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return (seed / 2 ** 32 - 0.5) * 0.4;
    });
    expect(detector.estimate(noise, rate)).toBeNull();
  });

  it('rejects quiet periodic background and opens only above the RMS floor', () => {
    const rate = 48000;
    const pitch = new PitchDetector();
    // A weak, perfectly periodic tone must not pass merely because YIN is confident.
    expect(pitch.estimate(signal(220, rate, false, 0.008), rate)).toBeNull();
    expect(pitch.estimate(signal(440, rate, false, 0.020), rate)).toBeNull(); // RMS ~0.014
    const audible = pitch.estimate(signal(220, rate, false, 0.024), rate);
    expect(audible?.hz).toBeCloseTo(220, 0);
  });

  it('holds through small amplitude dips but closes on silence or noise', () => {
    const rate = 48000;
    const pitch = new PitchDetector();
    const borderline = signal(220, rate, false, 0.018); // RMS ~0.0127
    expect(pitch.estimate(borderline, rate)).toBeNull();
    expect(pitch.estimate(signal(220, rate, false, 0.04), rate)).not.toBeNull();
    expect(pitch.estimate(borderline, rate)).not.toBeNull();
    expect(pitch.estimate(signal(220, rate, false, 0.010), rate)).toBeNull();
    expect(pitch.estimate(borderline, rate)).toBeNull();
    expect(pitch.estimate(signal(220, rate, false, 0.04), rate)).not.toBeNull();
    let seed = 1234;
    const noise = new Float32Array(frameSize(rate)).map(() => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return (seed / 2 ** 32 - 0.5) * 0.4;
    });
    expect(pitch.estimate(noise, rate)).toBeNull();
    expect(pitch.estimate(borderline, rate)).toBeNull();
  });

  it('compares to the exact sounding octave, not the nearest pitch class', () => {
    expect(midiHz(69)).toBe(440);
    expect(centsFromTarget(880, 69)).toBe(1200);
    expect(centsFromTarget(220, 69)).toBe(-1200);
    expect(tuningStatus(centsFromTarget(440 * 2 ** (25 / 1200), 69))).toBe('sharp');
    expect(tuningStatus(centsFromTarget(440 * 2 ** (-25 / 1200), 69))).toBe('flat');
    expect(tuningStatus(15)).toBe('inTune');
    expect(tuningStatus(-15)).toBe('inTune');
    expect(tuningStatus(16)).toBe('sharp');
    expect(tuningStatus(-16)).toBe('flat');
  });
});
