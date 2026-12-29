import { describe, expect, it } from 'vitest';
import { FeedforwardEcho } from '../src/audio/echo-dsp';

const rate = 48000;
const BLK = 128;
const rms = (signal: Float32Array) => Math.sqrt(signal.reduce((a, b) => a + b*b, 0) / signal.length);
const db = (before: Float32Array, after: Float32Array) => 20*Math.log10(rms(before)/Math.max(1e-12,rms(after)));

function simulate(reference: (t: number) => number, voice: (t: number) => number, delay: number, calibrationMs = 800) {
  const dsp = new FeedforwardEcho(rate);
  dsp.calibrate(calibrationMs);
  const x = new Float32Array(BLK), mic = new Float32Array(BLK), out = new Float32Array(BLK);
  const raw: number[] = [], error: number[] = [], residual: number[] = [], vocal: number[] = [];
  const refAt = (t: number) => t < 0 ? 0 : reference(t);
  for (let i = 0; i < rate * 2; i += BLK) {
    for (let n = 0; n < BLK; n++) {
      const t = (i+n)/rate;
      x[n] = refAt(t);
      mic[n] = .65*refAt(t-delay) + .18*refAt(t-delay-.0025) + voice(t);
    }
    dsp.process(mic,x,out);
    if (i/rate >= 1) for (let n = 0; n < BLK; n++) {
      const v = voice((i+n)/rate);
      vocal.push(v); residual.push(out[n]!); error.push(out[n]! - v); raw.push(mic[n]! - v);
    }
  }
  return { raw: new Float32Array(raw), error: new Float32Array(error), residual: new Float32Array(residual), vocal: new Float32Array(vocal) };
}

describe('feedforward echo reduction', () => {
  it('attenuates a sustained 440 Hz speaker signal with a 110 ms input/output delay', () => {
    const r = simulate(t => .15*Math.sin(2*Math.PI*440*t), () => 0, .110);
    expect(db(r.raw,r.error)).toBeGreaterThan(15);
  });
  it('preserves a voice singing exactly the same frequency after the model is frozen', () => {
    const r = simulate(t => .15*Math.sin(2*Math.PI*440*t), t => t >= .95 ? .16*Math.sin(2*Math.PI*440*t+.9) : 0, .052);
    expect(db(r.raw,r.error)).toBeGreaterThan(12);
    expect(rms(r.residual)/rms(r.vocal)).toBeCloseTo(1,1);
  });
  it('reduces a harmonic-rich reference with delay and a different sung pitch', () => {
    const r = simulate(t => .13*Math.sin(2*Math.PI*220*t)+.05*Math.sin(2*Math.PI*440*t+.4)+.03*Math.sin(2*Math.PI*660*t), t => t > .95 ? .17*Math.sin(2*Math.PI*224*t) : 0, .16);
    expect(db(r.raw,r.error)).toBeGreaterThan(10);
    expect(rms(r.residual)/rms(r.vocal)).toBeCloseTo(1,1);
  });
  it('does not learn or subtract when no listening interval was requested', () => {
    const dsp = new FeedforwardEcho(rate);
    const mic = Float32Array.from({length:BLK},(_,i)=>.1*Math.sin(i*.05));
    const out = new Float32Array(BLK);
    dsp.process(mic,mic,out);
    expect(out).toEqual(mic);
  });
  it('leaves a quiet mic quiet even when a previously calibrated speaker signal no longer reaches it', () => {
    const dsp = new FeedforwardEcho(rate);
    dsp.calibrate(650);
    const x = new Float32Array(BLK), mic = new Float32Array(BLK), out = new Float32Array(BLK);
    for(let i=0;i<rate;i+=BLK) {
      for(let n=0;n<BLK;n++) {
        x[n]=.2*Math.sin(2*Math.PI*440*(i+n)/rate);
        mic[n]=.1*Math.sin(2*Math.PI*440*(i+n)/rate);
      }
      dsp.process(mic,x,out);
    }
    mic.fill(0);
    dsp.process(mic,x,out);
    expect(rms(out)).toBe(0);
  });
});
