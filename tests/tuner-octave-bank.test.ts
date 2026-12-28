import { describe, expect, it } from 'vitest';
import { BAND_Q, BAND_SECTIONS, octaveCenters, OctaveBankDetector } from '../src/tuner/octave-bank';
import { frameSize } from '../src/tuner/pitch';

const rate = 48000;
const frame = frameSize(rate);
const preRoll = frame;
// RBJ/Web Audio bandpass biquad (constant peak gain), three cascade stages.
function filter(input: Float32Array, center: number): Float32Array {
  const w = 2 * Math.PI * center / rate;
  const alpha = Math.sin(w) / (2 * BAND_Q);
  const b0 = alpha / (1 + alpha), b2 = -b0;
  const a1 = -2 * Math.cos(w) / (1 + alpha), a2 = (1 - alpha) / (1 + alpha);
  let data = input;
  for (let stage = 0; stage < BAND_SECTIONS; stage++) {
    const out = new Float32Array(data.length);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < data.length; i++) {
      const x = data[i]!;
      const y = b0 * x + b2 * x2 - a1 * y1 - a2 * y2;
      out[i] = y; x2 = x1; x1 = x; y2 = y1; y1 = y;
    }
    data = out;
  }
  return data;
}
function signal(tones: readonly [number, number][], noise = 0): Float32Array {
  let seed = 12345;
  return new Float32Array(preRoll + frame).map((_, i) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return tones.reduce((sum, [hz, amplitude]) => sum + amplitude * Math.sin(2 * Math.PI * hz * i / rate), 0)
      + noise * (seed / 2 ** 32 - 0.5);
  });
}
function analyze(input: Float32Array, target: number, detector = new OctaveBankDetector()) {
  const centers = octaveCenters(target, rate);
  const bands = centers.map(center => center === undefined ? new Float32Array(frame) : filter(input, center).subarray(preRoll));
  return detector.estimate(input.subarray(preRoll), bands, centers, rate);
}
function expectFrequency(result: ReturnType<typeof analyze>, hz: number, tolerance = 8) {
  expect(result).not.toBeNull();
  expect(Math.abs(1200 * Math.log2(result!.hz / hz))).toBeLessThan(tolerance);
}

describe('adaptive three-octave filter bank', () => {
  it('attenuates adjacent octave components by over 25 dB while preserving its center', () => {
    const level = (hz: number) => {
      const out = filter(signal([[hz, 0.2]]), 440).subarray(preRoll);
      return Math.sqrt(out.reduce((sum, x) => sum + x*x, 0) / out.length);
    };
    const center = level(440);
    expect(center).toBeCloseTo(0.2 / Math.sqrt(2), 2);
    for (const hz of [220, 880]) expect(20 * Math.log10(level(hz) / center)).toBeLessThan(-25);
    for (const cents of [-200, 200]) expect(20 * Math.log10(level(440 * 2 ** (cents / 1200)) / center)).toBeCloseTo(-3, 0);
  });
  it.each([-1, 0, 1])('detects actual register %s without snapping to the target', octave => {
    for (const cents of [-140, -23, 0, 37, 140]) {
      const hz = 440 * 2 ** (octave + cents / 1200);
      expectFrequency(analyze(signal([[hz, 0.18]], 0.008), 440), hz);
    }
  });
  it('uses broadband period evidence when the second harmonic is much louder', () => {
    expectFrequency(analyze(signal([[220, 0.035], [440, 0.3], [880, 0.12]], 0.006), 440), 220);
    expectFrequency(analyze(signal([[440, 0.035], [880, 0.3], [1320, 0.05]], 0.006), 440), 440);
  });
  it('rejects an upper harmonic when the lower band cannot estimate its fundamental', () => {
    const input = signal([[440, 0.003], [880, 0.3], [1320, 0.08]]);
    const centers = octaveCenters(440, rate);
    const bands = centers.map(center => filter(input, center!).subarray(preRoll));
    bands[1]!.fill(0); // no confident fundamental estimate in this branch
    expect(new OctaveBankDetector().estimate(input.subarray(preRoll), bands, centers, rate)).toBeNull();
  });
  it('does not mistake a genuine high octave for a lower octave', () => {
    expectFrequency(analyze(signal([[880, 0.15], [1760, 0.08]]), 440), 880);
    expectFrequency(analyze(signal([[1760, 0.2]]), 880), 1760);
  });
  it('rejects weak signals, broadband noise and out-of-bank notes', () => {
    expect(analyze(signal([[440, 0.012]]), 440)).toBeNull();
    expect(analyze(signal([], 0.2), 440)).toBeNull();
    expect(analyze(signal([[1175, 0.3]]), 440)).toBeNull();
    expect(analyze(signal([[1760, 0.3]]), 440)).toBeNull();
  });
  it('rejects an isolated metronome-like beep even inside a candidate band', () => {
    const data = new Float32Array(preRoll + frame);
    for (let i = preRoll + 1000; i < preRoll + 2600; i++) {
      const t = (i - preRoll - 1000) / rate;
      data[i] = 0.5 * Math.exp(-t / 0.012) * Math.sin(2 * Math.PI * 1175 * t);
    }
    expect(analyze(data, 587.5)).toBeNull();
  });
});
