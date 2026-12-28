// Local monophonic pitch estimation using the YIN cumulative mean normalized
// difference. No target-frequency bias: an octave error must stay an error.
export const IN_TUNE_CENTS = 10;
export const METER_CENTS = 50;
export const MIN_HZ = 60;
export const MAX_HZ = 1200;
const THRESHOLD = 0.15;
const MIN_RMS = 0.004;

export interface PitchEstimate { hz: number; confidence: number }

export function midiHz(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

export function centsFromTarget(hz: number, midi: number): number {
  return 1200 * Math.log2(hz / midiHz(midi));
}

export function tuningStatus(cents: number): 'inTune' | 'flat' | 'sharp' {
  return Math.abs(cents) <= IN_TUNE_CENTS ? 'inTune' : cents < 0 ? 'flat' : 'sharp';
}

/** ~85–100 ms of samples at common device rates, enough for low voices. */
export function frameSize(sampleRate: number): number {
  return Math.max(1024, Math.min(32768, 2 ** Math.ceil(Math.log2(sampleRate * 0.075))));
}

export class PitchDetector {
  private signal = new Float32Array(0);
  private difference = new Float32Array(0);

  estimate(samples: Float32Array, sampleRate: number): PitchEstimate | null {
    if (!Number.isFinite(sampleRate) || sampleRate < 2 * MAX_HZ || samples.length < 32) return null;
    // Average before decimation; bound the cost of the lag search on phones.
    const decimation = Math.max(1, Math.floor(sampleRate / 12000));
    const rate = sampleRate / decimation;
    const n = Math.floor(samples.length / decimation);
    const lowLag = Math.max(2, Math.floor(rate / MAX_HZ));
    const highLag = Math.ceil(rate / MIN_HZ);
    const window = n - highLag - 1;
    if (window < highLag * 2) return null;
    if (this.signal.length !== n) this.signal = new Float32Array(n);
    if (this.difference.length !== highLag + 2) this.difference = new Float32Array(highLag + 2);
    const x = this.signal;
    const d = this.difference;
    let mean = 0;
    let meanSquare = 0;
    for (let i = 0; i < n; i++) {
      let value = 0;
      for (let k = 0; k < decimation; k++) value += samples[i * decimation + k]!;
      value /= decimation;
      if (!Number.isFinite(value)) return null;
      x[i] = value;
      mean += value;
      meanSquare += value * value;
    }
    if (Math.sqrt(Math.max(0, meanSquare / n - (mean / n) ** 2)) < MIN_RMS) return null;
    // Same comparison window at every lag, avoiding a long-lag bias.
    d[0] = 1;
    let cumulative = 0;
    for (let lag = 1; lag <= highLag + 1; lag++) {
      let sum = 0;
      for (let i = 0; i < window; i++) {
        const delta = x[i]! - x[i + lag]!;
        sum += delta * delta;
      }
      cumulative += sum;
      d[lag] = cumulative > 0 ? sum * lag / cumulative : 1;
    }
    // First sufficiently periodic minimum; reject noise/uncertain mixtures.
    let lag = lowLag;
    while (lag <= highLag && d[lag]! > THRESHOLD) lag++;
    if (lag > highLag) return null;
    while (lag < highLag && d[lag + 1]! < d[lag]!) lag++;
    const a = d[lag - 1]!, b = d[lag]!, c = d[lag + 1]!;
    if (b > THRESHOLD || (lag === lowLag && a < b) || (lag === highLag && c < b)) return null;
    const denom = a - 2 * b + c;
    const shift = Math.abs(denom) > 1e-12 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / denom)) : 0;
    const hz = rate / (lag + shift);
    if (hz < MIN_HZ || hz > MAX_HZ) return null;
    return { hz, confidence: Math.max(0, Math.min(1, 1 - b)) };
  }
}
