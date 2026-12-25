// Second-order easing of the loudness level: two equal first-order low-pass
// stages in series (critically damped), so a change from the score starts
// gently and arrives gently, without overshoot. Web Audio's setTargetAtTime
// is only first order, so the response is computed here and scheduled as a
// curve of short linear ramps.
//
// For a target u held from time t0, with stage states x1 and x2 and time
// constant τ:
//   x1(t) = u + (x1₀ − u)·e^(−s)
//   x2(t) = u + [(x2₀ − u) + (x1₀ − u)·s]·e^(−s),   s = (t − t0)/τ
// A new target restarts from the state at that moment, so neither the value
// nor its slope jumps.

export interface EasePoint {
  time: number;
  value: number;
}

/** How long a curve runs, in time constants: then within 1 % of the target. */
const CURVE_SPAN = 8;
/** Points in a curve: short linear ramps follow the shape closely. */
const CURVE_POINTS = 24;

export class SecondOrderEase {
  private x1: number;
  private x2: number;
  private target: number;
  private from = 0;
  private tau = 0.1;

  constructor(value: number) {
    this.x1 = value;
    this.x2 = value;
    this.target = value;
  }

  /** The eased value (output of the second stage) at a time. */
  valueAt(time: number): number {
    return this.stateAt(time)[1];
  }

  /** Slope of the eased value at a time, per second. */
  slopeAt(time: number): number {
    const s = Math.max(0, time - this.from) / this.tau;
    const a = this.x1 - this.target;
    const b = this.x2 - this.target;
    return ((a - b - a * s) * Math.exp(-s)) / this.tau;
  }

  get goal(): number {
    return this.target;
  }

  /**
   * Heads for a new level from `time` with time constant `tau` per stage, and
   * returns the curve to schedule (first point is the value at `time`).
   */
  moveTo(target: number, time: number, tau: number): EasePoint[] {
    const [x1, x2] = this.stateAt(time);
    this.x1 = x1;
    this.x2 = x2;
    this.target = target;
    this.from = time;
    this.tau = Math.max(1e-3, tau);
    const points: EasePoint[] = [];
    for (let i = 0; i <= CURVE_POINTS; i++) {
      // Denser near the start, where the curve bends most.
      const s = CURVE_SPAN * (i / CURVE_POINTS) ** 1.5;
      points.push({ time: time + s * this.tau, value: this.valueAt(time + s * this.tau) });
    }
    return points;
  }

  /** Jumps to a level at once (subito, fp, starting to play). */
  jumpTo(value: number, time: number): void {
    this.x1 = value;
    this.x2 = value;
    this.target = value;
    this.from = time;
  }

  private stateAt(time: number): [number, number] {
    const s = Math.max(0, time - this.from) / this.tau;
    const e = Math.exp(-s);
    const a = this.x1 - this.target;
    const b = this.x2 - this.target;
    return [this.target + a * e, this.target + (b + a * s) * e];
  }
}
