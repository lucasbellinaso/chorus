// Local monophonic pitch estimation using the YIN cumulative mean normalized
// difference. The detector has no target-frequency bias; register is classified separately.
export const IN_TUNE_CENTS = 15;
export const METER_CENTS = 50;
export const MIN_HZ = 60;
export const MAX_HZ = 2400;
const THRESHOLD = 0.15;
// RMS after the microphone band-pass, in normalized full-scale units.
// Open at about -36.5 dBFS, hold down to -40 dBFS to avoid flicker.
export const MIN_RMS = 0.015;
export const RELEASE_RMS = 0.010;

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

/** ~170–185 ms at common device rates for robust sustained vocal pitch. */
export function frameSize(sampleRate: number): number {
  return Math.max(1024, Math.min(32768, 2 ** Math.ceil(Math.log2(sampleRate * 0.15))));
}

export class PitchDetector {
  private signal = new Float32Array(0);
  private difference = new Float32Array(0);
  private hasPitch = false;

  constructor(private readonly openRms = MIN_RMS, private readonly holdRms = RELEASE_RMS) {}

  estimate(samples: Float32Array, sampleRate: number): PitchEstimate | null {
    const threshold = this.hasPitch ? this.holdRms : this.openRms;
    const sustained = sustainedPitchFrame(samples, threshold);
    const result = sustained ? this.estimateFrame(sustained, sampleRate, threshold) : null;
    // Silence, noise or an invalid frame closes the gate immediately.
    this.hasPitch = result !== null;
    return result;
  }

  private estimateFrame(samples: Float32Array, sampleRate: number, rmsThreshold: number): PitchEstimate | null {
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
    if (Math.sqrt(Math.max(0, meanSquare / n - (mean / n) ** 2)) < rmsThreshold) return null;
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
    // Refine the decimated estimate near its period using normalized
    // squared difference at up to the original 48 kHz resolution. Energy
    // normalization reduces sensitivity to amplitude changes between periods.
    const coarseHz = rate / (lag + shift);
    const stride = Math.max(1, Math.floor(sampleRate / 48000));
    const fineRate = sampleRate / stride;
    const radius = Math.max(2, Math.ceil(decimation / stride));
    const maxPeriod = Math.ceil(fineRate / MIN_HZ);
    const length = Math.floor(samples.length / stride) - maxPeriod - radius - 2;
    if (length < maxPeriod) return null;
    const distance = (period: number) => {
      let diff = 0, energy = 0;
      for (let i = 0; i < length; i++) {
        const x = samples[i * stride]!, y = samples[(i + period) * stride]!;
        const delta = x - y;
        diff += delta * delta;
        energy += x * x + y * y;
      }
      return energy > 0 ? diff / energy : 1;
    };
    const refine = (period: number) => {
      const center = Math.round(period);
      let best = center, bestCost = distance(center);
      for (let k = Math.max(2, center - radius); k <= Math.min(maxPeriod, center + radius); k++) {
        const cost = distance(k);
        if (cost < bestCost) { best = k; bestCost = cost; }
      }
      const before = distance(best - 1), after = distance(best + 1);
      const curvature = before - 2 * bestCost + after;
      const fractional = curvature > 1e-12 ? Math.max(-0.5, Math.min(0.5, 0.5 * (before - after) / curvature)) : 0;
      const cost = Math.max(0, bestCost + 0.5 * (after - before) * fractional + 0.5 * curvature * fractional ** 2);
      return { period: best + fractional, cost };
    };
    const first = refine(fineRate / coarseHz);
    let best = first;
    // Review integer multiples only at fine resolution: comparing integer
    // coarse lags can prefer a subharmonic solely because it lands near an
    // integer sample. Require a substantial improvement over the shortest
    // credible period, never a particular target note.
    if (first.cost > 0.015) {
      for (const multiple of [2, 3, 4]) {
        if (first.period * multiple > maxPeriod) break;
        const alternative = refine(first.period * multiple);
        if (alternative.cost < first.cost * 0.55 && first.cost - alternative.cost > 0.015
            && alternative.cost < best.cost - 0.005) best = alternative;
      }
    }
    const hz = fineRate / best.period;
    if (hz < MIN_HZ || hz > MAX_HZ) return null;
    return { hz, confidence: Math.max(0, Math.min(1, 1 - b)) };
  }
}

/** Reject isolated clicks even when their peak is highly periodic. Compare
 * energy in four consecutive subwindows; at least three must carry a
 * sustained signal. For a short loud transient over a voice, analyze the
 * quietest contiguous half instead of allowing the click to dominate YIN. */
export function sustainedPitchFrame(samples: Float32Array, threshold: number): Float32Array | null {
  if (samples.length < 32) return null;
  const rms: number[] = [];
  const edges = Array.from({ length: 5 }, (_, i) => Math.floor(i * samples.length / 4));
  for (let block = 0; block < 4; block++) {
    let sum = 0, squares = 0;
    for (let i = edges[block]!; i < edges[block + 1]!; i++) {
      const value = samples[i]!;
      if (!Number.isFinite(value)) return null;
      sum += value;
      squares += value * value;
    }
    const n = edges[block + 1]! - edges[block]!;
    rms.push(Math.sqrt(Math.max(0, squares / n - (sum / n) ** 2)));
  }
  const peak = Math.max(...rms);
  const floor = Math.max(threshold, 0.15 * peak);
  if (rms.filter(value => value >= floor).length < 3) return null;
  const sorted = [...rms].sort((a, b) => a - b);
  const median = (sorted[1]! + sorted[2]!) / 2;
  if (peak <= 1.5 * median) return samples;
  const quietest = Math.min(...rms.filter(value => value >= floor));
  const ceiling = 1.5 * quietest;
  let best = -1, energy = Infinity;
  for (let i = 0; i < 3; i++) {
    if (rms[i]! < floor || rms[i + 1]! < floor || rms[i]! > ceiling || rms[i + 1]! > ceiling) continue;
    const pair = rms[i]! ** 2 + rms[i + 1]! ** 2;
    if (pair < energy) { best = i; energy = pair; }
  }
  return best < 0 ? null : samples.subarray(edges[best]!, edges[best + 2]!);
}
