import { describe, expect, it } from 'vitest';
import { PitchDetector, frameSize } from '../src/tuner/pitch';

const rate = 48000;
function input(clickHz: number, offsetMs: number, voice: number, click = 0.6): Float32Array {
  const data = new Float32Array(frameSize(rate));
  for (let i = 0; i < data.length; i++) {
    const t = i / rate, elapsed = t - offsetMs / 1000;
    // Approximate the audible metronome: 30 ms bright square-wave attack
    // with a 10 ms release. Include an exponentially decaying acoustic tail.
    const envelope = elapsed < 0 ? 0 : elapsed < 0.001 ? elapsed / 0.001
      : elapsed < 0.03 ? Math.exp(-(elapsed - 0.001) / 0.020)
      : Math.exp(-0.029 / 0.020) * Math.exp(-(elapsed - 0.03) / 0.012);
    data[i] = voice * Math.sin(2 * Math.PI * 220 * t)
      + click * envelope * (Math.sin(2 * Math.PI * clickHz * elapsed) + 0.25 * Math.sin(2 * Math.PI * 3 * clickHz * elapsed));
  }
  return data;
}
describe('metronome-like transients', () => {
  it.each([1175, 1760])('does not estimate an isolated %s Hz click at any frame offset', (hz) => {
    for (const offset of [-20, 0, 30, 70, 110, 140]) {
      const reading = new PitchDetector().estimate(input(hz, offset, 0), rate);
      expect(reading, `offset ${offset}`).toBeNull();
    }
  });
  it.each([1175, 1760])('never substitutes a %s Hz click for a singing voice', (hz) => {
    let valid = 0;
    for (const offset of [-20, 0, 30, 70, 110, 140]) {
      const result = new PitchDetector().estimate(input(hz, offset, 0.09), rate);
      if (result) {
        valid++;
        expect(Math.abs(1200 * Math.log2(result.hz / 220)), `offset ${offset}`).toBeLessThan(15);
      }
    }
    expect(valid).toBeGreaterThanOrEqual(4);
  });
});
