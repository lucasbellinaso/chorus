// Three narrow analysis bands around the target's adjacent octaves.
// Each band has a separate YIN detector. Validate candidates against the
// broad microphone signal so a strong harmonic is not mistaken for F0.
import { MAX_HZ, MIN_HZ, MIN_RMS, RELEASE_RMS, PitchDetector, sustainedPitchFrame, type PitchEstimate } from './pitch';

export const OCTAVE_OFFSETS = [-1, 0, 1] as const;
export const BAND_HALF_WIDTH_CENTS = 200;
export const BAND_ACCEPT_CENTS = 300;
export const BAND_SECTIONS = 3;
// Cascade three identical second-order bandpasses; total response is
// approximately -3 dB at ±200 cents (well below Nyquist).
const ratio = 2 ** (BAND_HALF_WIDTH_CENTS / 1200);
export const BAND_Q = Math.sqrt(2 ** (1 / BAND_SECTIONS) - 1) / (ratio - 1 / ratio);
const BAND_OPEN_RMS = 0.006;
const BAND_HOLD_RMS = 0.004;
const MAX_PERIOD_COST = 0.28;
const MIN_OCTAVE_IMPROVEMENT = 0.012;

export function octaveCenters(targetHz: number | undefined, sampleRate: number): Array<number | undefined> {
  if (targetHz === undefined || !Number.isFinite(targetHz) || targetHz <= 0) return [undefined, undefined, undefined];
  const ceiling = Math.min(MAX_HZ, sampleRate * 0.45);
  const acceptRatio = 2 ** (BAND_ACCEPT_CENTS / 1200);
  return OCTAVE_OFFSETS.map(o => {
    const center = targetHz * 2 ** o;
    return center * acceptRatio >= MIN_HZ && center / acceptRatio <= ceiling && center < sampleRate * 0.45 ? center : undefined;
  });
}

/** Approximate normalized periodic difference in the broadband signal at a
 * candidate frequency, with fractional-period interpolation. Unlike the
 * narrow filters, this retains odd harmonics/subharmonic evidence. */
function periodicCost(samples: Float32Array, sampleRate: number, hz: number): number {
  const period = sampleRate / hz;
  const lag = Math.floor(period), fraction = period - lag;
  const end = samples.length - Math.ceil(sampleRate / MIN_HZ) - 2;
  if (end <= 0 || lag < 1) return Infinity;
  let difference = 0, energy = 0;
  const stride = Math.max(1, Math.floor(sampleRate / 12000));
  for (let i = 0; i < end; i += stride) {
    const x = samples[i]!;
    const y = samples[i + lag]! * (1 - fraction) + samples[i + lag + 1]! * fraction;
    difference += (x - y) ** 2;
    energy += x*x + y*y;
  }
  return energy > 0 ? difference / energy : Infinity;
}

function rms(samples: Float32Array): number {
  let sum = 0, squares = 0;
  for (const value of samples) { sum += value; squares += value * value; }
  return Math.sqrt(Math.max(0, squares / samples.length - (sum / samples.length) ** 2));
}

interface Candidate extends PitchEstimate { bandRms: number; cost: number }
export class OctaveBankDetector {
  private detectors = OCTAVE_OFFSETS.map(() => new PitchDetector(BAND_OPEN_RMS, BAND_HOLD_RMS));
  private hasPitch = false;

  estimate(raw: Float32Array, bands: readonly Float32Array[], centers: readonly (number | undefined)[], sampleRate: number): PitchEstimate | null {
    // Retain the original minimum signal level and transient rejection on
    // broadband input, so narrow filters cannot turn faint noise into a note.
    const sustained = sustainedPitchFrame(raw, this.hasPitch ? RELEASE_RMS : MIN_RMS);
    if (!sustained) {
      this.hasPitch = false;
      this.detectors = OCTAVE_OFFSETS.map(() => new PitchDetector(BAND_OPEN_RMS, BAND_HOLD_RMS));
      return null;
    }
    const candidates: Candidate[] = [];
    for (let i = 0; i < 3; i++) {
      const center = centers[i], samples = bands[i];
      if (center === undefined || !samples) continue;
      const estimate = this.detectors[i]!.estimate(samples, sampleRate);
      if (!estimate || Math.abs(1200 * Math.log2(estimate.hz / center)) > BAND_ACCEPT_CENTS) continue;
      const cost = periodicCost(sustained, sampleRate, estimate.hz);
      if (cost <= MAX_PERIOD_COST) candidates.push({ ...estimate, bandRms: rms(samples), cost });
    }
    if (candidates.length === 0) { this.hasPitch = false; return null; }

    // A genuine lower F0 often has a stronger second harmonic. Consider
    // stronger candidates first, but prefer the lower octave only when
    // its complete period explains materially more of the original wave.
    candidates.sort((a, b) => b.bandRms * b.confidence - a.bandRms * a.confidence);
    let best = candidates[0]!;
    for (const candidate of candidates.slice(1)) {
      const interval = 1200 * Math.log2(candidate.hz / best.hz);
      const octaveRelated = Math.abs(interval - 1200 * Math.round(interval / 1200)) <= 60;
      if (octaveRelated) {
        if (candidate.hz < best.hz && best.cost - candidate.cost >= MIN_OCTAVE_IMPROVEMENT) best = candidate;
        else if (candidate.hz > best.hz && candidate.cost <= best.cost + MIN_OCTAVE_IMPROVEMENT
          && candidate.bandRms >= 0.5 * best.bandRms) best = candidate;
      } else if (best.cost - candidate.cost > 0.10 && candidate.bandRms >= 0.35 * best.bandRms) best = candidate;
    }
    // If the broadband waveform supports a lower octave but the
    // corresponding narrow band cannot estimate it confidently, do not
    // report the louder harmonic as a valid pitch.
    const half = best.hz / 2;
    if (half >= MIN_HZ && centers.some(center => center !== undefined
      && Math.abs(1200 * Math.log2(half / center)) <= BAND_ACCEPT_CENTS)
      && best.cost - periodicCost(sustained, sampleRate, half) >= MIN_OCTAVE_IMPROVEMENT) {
      this.hasPitch = false;
      return null;
    }
    this.hasPitch = true;
    return { hz: best.hz, confidence: Math.min(best.confidence, 1 - best.cost) };
  }
}
