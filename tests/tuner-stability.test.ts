import { describe, expect, it } from 'vitest';
import { PitchDetector, centsFromTarget, frameSize } from '../src/tuner/pitch';
import { PitchStability, octaveReading } from '../src/tuner/stability';

describe('octave-aware stable indicator', () => {
  it('reports octave offset separately from pitch error', () => {
    expect(octaveReading(-1200)).toEqual({ octaves: -1, cents: 0 });
    expect(octaveReading(1200)).toEqual({ octaves: 1, cents: 0 });
    expect(octaveReading(1230)).toEqual({ octaves: 1, cents: 30 });
    expect(octaveReading(-1220)).toEqual({ octaves: -1, cents: -20 });
    expect(octaveReading(700)).toEqual({ octaves: 0, cents: 700 });
    expect(new PitchStability().push(-1200, 0)).toMatchObject({ status: 'inTune', octaves: -1 });
    expect(new PitchStability().push(1200, 0)).toMatchObject({ status: 'inTune', octaves: 1 });
    expect(new PitchStability().push(1230, 0)).toMatchObject({ status: 'sharp', octaves: 1 });
  });
  it.each([-1, 1])('applies the wider symmetric tolerance and hysteresis (%s)', (sign) => {
    const filter = new PitchStability();
    let time = 0;
    const settle = (cents: number) => {
      let result;
      for (let i = 0; i < 40; i++) {
        result = filter.push(sign * cents, time);
        time += 50;
      }
      return result;
    };
    const outside = sign > 0 ? 'sharp' : 'flat';
    expect(settle(18)?.status).toBe(outside);
    expect(settle(14)?.status).toBe('inTune');
    expect(settle(18)?.status).toBe('inTune');
    expect(settle(21)?.status).toBe(outside);
    expect(settle(18)?.status).toBe(outside);
    expect(settle(14)?.status).toBe('inTune');
  });
  it('requires a second consistent estimate for a major jump', () => {
    const filter = new PitchStability();
    expect(filter.push(0, 0)?.status).toBe('inTune');
    expect(filter.push(1200, 50)).toBeNull();
    expect(filter.push(2, 100)?.octaves).toBe(0);
    expect(filter.push(-1200, 150)).toBeNull();
    expect(filter.push(-1202, 200)).toMatchObject({ status: 'inTune', octaves: -1 });
    filter.reset();
    expect(filter.push(30, 250)).toMatchObject({ status: 'sharp', octaves: 0 });
  });
  it('smooths small fluctuations without hiding a sustained error', () => {
    const filter = new PitchStability();
    for (let i = 0; i < 50; i++) filter.push(35 * Math.sin(2 * Math.PI * 5.5 * i * 0.05), i * 50);
    let result;
    for (let i = 50; i < 75; i++) result = filter.push(30, i * 50);
    expect(result!.cents).toBeGreaterThan(28);
    expect(result!.status).toBe('sharp');
  });
  it('stabilizes noisy harmonic vibrato with a realistic amplitude envelope', () => {
    const rate = 48000, seconds = 3, data = new Float32Array(rate * seconds);
    let phase = 0, seed = 71;
    for (let i = 0; i < data.length; i++) {
      const t = i / rate;
      const hz = 220 * 2 ** (35 * Math.sin(2 * Math.PI * 5.5 * t) / 1200);
      phase += 2 * Math.PI * hz / rate;
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const envelope = 0.15 + 0.07 * Math.sin(2 * Math.PI * 2.1 * t);
      data[i] = envelope * (0.6 * Math.sin(phase) + 0.85 * Math.sin(2 * phase + 0.5) + 0.25 * Math.sin(3 * phase)) + 0.025 * (seed / 2 ** 32 - 0.5);
    }
    const detector = new PitchDetector(), filter = new PitchStability();
    const stable: number[] = [], raw: number[] = [];
    const frame = frameSize(rate);
    for (let offset = 0; offset + frame <= data.length; offset += rate / 20) {
      const result = detector.estimate(data.subarray(offset, offset + frame), rate);
      expect(result).not.toBeNull();
      const cents = centsFromTarget(result!.hz, 57);
      expect(Math.abs(cents)).toBeLessThan(80);
      const reading = filter.push(cents, offset / rate * 1000);
      if (offset >= rate && reading) { raw.push(cents); stable.push(reading.cents); }
    }
    const rms = (values: number[]) => Math.sqrt(values.reduce((sum, v) => sum + v * v, 0) / values.length);
    expect(stable.length).toBeGreaterThan(25);
    expect(rms(stable)).toBeLessThan(10);
    expect(rms(stable)).toBeLessThan(rms(raw));
  });
  it('estimates the fundamental with a dominant second harmonic', () => {
    const rate = 48000, hz = 196, samples = new Float32Array(frameSize(rate));
    for (let i = 0; i < samples.length; i++) {
      const phase = 2 * Math.PI * hz * i / rate;
      samples[i] = 0.035 * Math.sin(phase) + 0.30 * Math.sin(2 * phase);
    }
    const result = new PitchDetector().estimate(samples, rate);
    expect(result).not.toBeNull();
    expect(Math.abs(1200 * Math.log2(result!.hz / hz))).toBeLessThan(5);
  });
});
