// Independent octave classification and robust display smoothing.
// Keep raw measured pitch distinct from display error: no target-centred
// frequency bias, no correction and no fabricated green indicator.
import { IN_TUNE_CENTS, tuningStatus } from './pitch';

export interface OctaveReading { cents: number; octaves: number }
export function octaveReading(rawCents: number): OctaveReading {
  const nearest = Math.round(rawCents / 1200);
  const residual = rawCents - nearest * 1200;
  // Indicate a different register only when reasonably near the same pitch
  // class. A fifth or tritone is still a wrong note, not an octave match.
  if (nearest !== 0 && Math.abs(residual) <= 200) return { cents: residual, octaves: nearest };
  return { cents: rawCents, octaves: 0 };
}

const TIME_CONSTANT_MS = 180;
const MAX_STEP_CENTS = 150;
const CONFIRM_RANGE_CENTS = 60;
const RELEASE_CENTS = IN_TUNE_CENTS + 5;

export class PitchStability {
  private history: number[] = [];
  private filtered: number | undefined;
  private previousAt = 0;
  private pending: number | undefined;
  private wasInTune = false;
  private lastOctaves = 0;

  reset(): void {
    this.history = [];
    this.filtered = this.pending = undefined;
    this.previousAt = 0;
    this.wasInTune = false;
    this.lastOctaves = 0;
  }

  /** Median of five, then continuous first-order low-pass in log pitch.
   * Large steps require two mutually consistent frames; never average
   * across octave changes or display an old pitch as a new measurement. */
  push(raw: number, now: number): (OctaveReading & { status: 'inTune' | 'flat' | 'sharp' }) | null {
    if (!Number.isFinite(raw) || !Number.isFinite(now)) { this.reset(); return null; }
    if (this.filtered !== undefined && Math.abs(raw - this.filtered) > MAX_STEP_CENTS) {
      if (this.pending === undefined || Math.abs(raw - this.pending) > CONFIRM_RANGE_CENTS) {
        this.pending = raw;
        return null;
      }
      this.reset();
    }
    this.pending = undefined;
    this.history.push(raw);
    if (this.history.length > 5) this.history.shift();
    const sorted = [...this.history].sort((a, b) => a - b);
    const i = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 ? sorted[i]! : (sorted[i - 1]! + sorted[i]!) / 2;
    if (this.filtered === undefined) this.filtered = median;
    else {
      const dt = Math.max(0, Math.min(300, now - this.previousAt));
      this.filtered += (1 - Math.exp(-dt / TIME_CONSTANT_MS)) * (median - this.filtered);
    }
    this.previousAt = now;
    const reading = octaveReading(this.filtered);
    if (reading.octaves !== this.lastOctaves) this.wasInTune = false;
    this.lastOctaves = reading.octaves;
    this.wasInTune = Math.abs(reading.cents) <= (this.wasInTune ? RELEASE_CENTS : IN_TUNE_CENTS);
    return { ...reading, status: this.wasInTune ? 'inTune' : tuningStatus(reading.cents) };
  }
}
