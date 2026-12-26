// Flow Mode geometry: the score is drawn on one long horizontal line and
// slides under a fixed playhead. This module turns the playback timeline and
// the x position of every drawn note into a "track" of (time, x) key points,
// and reads the x for any playback time by linear interpolation. Notes then
// reach the playhead exactly when they sound. Between key points the motion
// is a monotone cubic (Fritsch–Carlson / PCHIP): it passes through every
// point at its time, never moves backwards, and its speed changes gradually
// from one note to the next instead of jumping at each note as straight
// lines would. Pure functions, no DOM, so they can be tested in Node.
import type { PlaybackTimeline } from '../timeline/timeline';

export interface FlowTrack {
  /** Playback times in ms (100 % tempo), non-decreasing. */
  times: number[];
  /** Score x at each time, in the drawing's pixels. */
  xs: number[];
  /** Speed (px per ms) at each point, for the cubic between points. */
  slopes: number[];
}

export interface MeasureSpan {
  start: number;
  end: number;
}

/**
 * Builds the track. eventX gives the x of each drawn event (its notehead);
 * measureSpans gives where each notated measure starts and ends. Each played
 * measure (repeats expanded) contributes its start, the onset of every drawn
 * event in it and its end, so after a repeat the score jumps back.
 */
export function buildFlowTrack(timeline: PlaybackTimeline, eventX: ReadonlyMap<string, number>, measureSpans: ReadonlyMap<number, MeasureSpan>): FlowTrack {
  const byInstance = new Map<number, Array<{ ms: number; x: number }>>();
  for (const event of timeline.events) {
    const x = eventX.get(event.eventId);
    if (x === undefined) continue;
    const list = byInstance.get(event.instance);
    if (list) list.push({ ms: event.startMs, x });
    else byInstance.set(event.instance, [{ ms: event.startMs, x }]);
  }
  const times: number[] = [];
  const xs: number[] = [];
  const push = (ms: number, x: number) => {
    const last = times.length - 1;
    // Same moment and same place: nothing new. Same moment, new place: keep
    // both, which makes a jump (repeat) instead of a slide.
    if (last >= 0 && Math.abs(times[last]! - ms) < 1e-6 && Math.abs(xs[last]! - x) < 1e-6) return;
    times.push(ms);
    xs.push(x);
  };
  timeline.measures.forEach((instance, i) => {
    const span = measureSpans.get(instance.measureIndex);
    const onsets = (byInstance.get(i) ?? []).sort((a, b) => a.ms - b.ms || a.x - b.x);
    // The measure start matters only when no note begins with it (a rest or
    // a tie into the bar); otherwise start right on the first note, so the
    // score does not slide in from the barline before the music begins.
    const startsWithNote = onsets.some((o) => Math.abs(o.ms - instance.startMs) < 1e-6);
    const firstPoint = times.length;
    if (span && !startsWithNote) push(instance.startMs, span.start);
    let lastMs = -Infinity;
    for (const { ms, x } of onsets) {
      if (ms <= lastMs) continue; // chords and other voices at the same moment: leftmost notehead
      // Keep the track moving forward inside a measure even if a renderer
      // places a later onset slightly left of an earlier one.
      const prevX = xs.length > firstPoint ? xs[xs.length - 1]! : -Infinity;
      push(ms, Math.max(x, prevX));
      lastMs = ms;
    }
    // At a barline into the next notated measure, aim straight at that
    // measure's first point; adding the barline here too would put two
    // points at one moment and make the score jump. Keep the barline only
    // where playback leaves the notation order (repeats) or the score ends.
    const next = timeline.measures[i + 1];
    const flowsOn = next && next.measureIndex === instance.measureIndex + 1 && Math.abs(next.startMs - instance.endMs) < 1e-6 && measureSpans.has(next.measureIndex);
    if (span && !flowsOn) push(instance.endMs, Math.max(span.end, xs.length > firstPoint ? xs[xs.length - 1]! : span.end));
  });
  return { times, xs, slopes: monotoneSlopes(times, xs) };
}

/**
 * Fritsch–Carlson slopes. Two points at the same time mark a jump (repeat):
 * the curve is split there and each side ends on its own secant.
 */
export function monotoneSlopes(times: number[], xs: number[]): number[] {
  const n = times.length;
  const slopes = new Array<number>(n).fill(0);
  const secant = (k: number) => {
    const h = times[k + 1]! - times[k]!;
    return h > 0 ? (xs[k + 1]! - xs[k]!) / h : Number.NaN; // NaN: jump
  };
  for (let k = 0; k < n; k++) {
    const left = k > 0 ? secant(k - 1) : Number.NaN;
    const right = k < n - 1 ? secant(k) : Number.NaN;
    if (Number.isNaN(left) && Number.isNaN(right)) slopes[k] = 0;
    else if (Number.isNaN(left)) slopes[k] = right;
    else if (Number.isNaN(right)) slopes[k] = left;
    else if (left * right <= 0) slopes[k] = 0;
    else {
      const h0 = times[k]! - times[k - 1]!;
      const h1 = times[k + 1]! - times[k]!;
      const w1 = 2 * h1 + h0;
      const w2 = h1 + 2 * h0;
      slopes[k] = (w1 + w2) / (w1 / left + w2 / right);
    }
  }
  return slopes;
}

/** The score x that should sit under the playhead at this playback time. */
export function flowX(track: Pick<FlowTrack, 'times' | 'xs'> & { slopes?: number[] }, ms: number): number {
  const { times, xs } = track;
  const n = times.length;
  if (n === 0) return 0;
  if (ms <= times[0]!) return xs[0]!;
  if (ms >= times[n - 1]!) return xs[n - 1]!;
  // Last key point at or before ms.
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (times[mid]! <= ms) lo = mid;
    else hi = mid - 1;
  }
  const t0 = times[lo]!;
  const t1 = times[lo + 1]!;
  if (t1 <= t0) return xs[lo + 1]!;
  // Cubic Hermite between the two points with the precomputed slopes.
  const h = t1 - t0;
  const u = (ms - t0) / h;
  const u2 = u * u;
  const u3 = u2 * u;
  const slopes = track.slopes;
  const m0 = slopes?.[lo] ?? (xs[lo + 1]! - xs[lo]!) / h;
  const m1 = slopes?.[lo + 1] ?? (xs[lo + 1]! - xs[lo]!) / h;
  return (2 * u3 - 3 * u2 + 1) * xs[lo]! + (u3 - 2 * u2 + u) * h * m0 + (-2 * u3 + 3 * u2) * xs[lo + 1]! + (u3 - u2) * h * m1;
}

/**
 * The playback time whose score x is x: flowX the other way round, for a
 * finger that drags the score under the playhead. Clamped to the track.
 */
export function flowTimeAt(track: Parameters<typeof flowX>[0], x: number): number {
  const { times, xs } = track;
  const n = times.length;
  if (n === 0) return 0;
  if (x <= xs[0]!) return times[0]!;
  if (x >= xs[n - 1]!) return times[n - 1]!;
  // xs never decreases with time: bisect on time.
  let lo = times[0]!;
  let hi = times[n - 1]!;
  for (let i = 0; i < 40 && hi - lo > 0.5; i++) {
    const mid = (lo + hi) / 2;
    if (flowX(track, mid) < x) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** CSS translation that puts the score x for ms under a playhead at playheadX. */
export function flowOffset(track: Parameters<typeof flowX>[0], ms: number, playheadX: number): number {
  return playheadX - flowX(track, ms);
}


/** Speed of the reference motion at ms, in px per score millisecond. */
export function flowSpeed(track: Parameters<typeof flowX>[0], ms: number): number {
  const { times, xs } = track;
  const n = times.length;
  if (n < 2 || ms <= times[0]! || ms >= times[n - 1]!) return 0;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (times[mid]! <= ms) lo = mid;
    else hi = mid - 1;
  }
  const t0 = times[lo]!;
  const t1 = times[lo + 1]!;
  if (t1 <= t0) return 0;
  const h = t1 - t0;
  const u = (ms - t0) / h;
  const secant = (xs[lo + 1]! - xs[lo]!) / h;
  const m0 = track.slopes?.[lo] ?? secant;
  const m1 = track.slopes?.[lo + 1] ?? secant;
  // Derivative of the cubic Hermite basis, divided by h.
  return ((6 * u * u - 6 * u) * xs[lo]!) / h + (3 * u * u - 4 * u + 1) * m0 + ((-6 * u * u + 6 * u) * xs[lo + 1]!) / h + (3 * u * u - 2 * u) * m1;
}

export interface FollowerSettings {
  /** Natural frequency of the closed loop, rad/s (higher: tighter, less smoothing). */
  omega: number;
  /** Damping ratio; 1 is critical (fastest without overshoot), above 1 slower. */
  zeta: number;
  /** Acceleration limit, px/s². */
  maxAccel: number;
  /** Error beyond which the follower jumps instead of chasing (seek, loop), px. */
  snapPx: number;
}

/**
 * Default loop: ω = 5 rad/s (time constant 0.2 s; the maintainer asked for a
 * slower, calmer controller than the first 14 rad/s), ζ = 1, acceleration up
 * to 1500 px/s². Adjustable from the address: ?wn=…&zeta=…&amax=….
 */
export const DEFAULT_FOLLOWER: FollowerSettings = { omega: 5, zeta: 1, maxAccel: 1500, snapPx: 120 };

/** Reads follower settings from the address (wn, zeta, amax), within safe ranges. */
export function followerFromQuery(search: string): FollowerSettings {
  const params = new URLSearchParams(search);
  const read = (key: string, min: number, max: number, fallback: number) => {
    const value = Number(params.get(key));
    return params.has(key) && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
  };
  return {
    omega: read('wn', 1, 40, DEFAULT_FOLLOWER.omega),
    zeta: read('zeta', 1, 3, DEFAULT_FOLLOWER.zeta), // never below 1: no overshoot
    maxAccel: read('amax', 200, 20000, DEFAULT_FOLLOWER.maxAccel),
    snapPx: DEFAULT_FOLLOWER.snapPx,
  };
}

/**
 * Closed-loop follower for the moving score. The drawing's position is a
 * double integrator (x'' = a). Each frame, the reference (where the score
 * should be for the heard audio time) and its speed from the track give the
 * command a = kp·(xr − x) + kd·(vr − v), with kp = ω², kd = 2ζω and ζ = 1
 * (critical damping: no overshoot) and the reference speed fed forward,
 * saturated at maxAccel. Saturation alone could still overshoot (speed built
 * up while saturated), so the speed is also capped at what can be braked
 * within the remaining distance, √(2·maxAccel·error) above the reference
 * speed, and never goes negative: the score never runs past the reference
 * and never moves backwards while playing. The speed therefore never jumps: it changes through bounded
 * acceleration, while the feedback pulls the score onto the reference, so
 * notes still reach the playhead on time. The audio clock on phones advances
 * in coarse, uneven steps; the loop filters those steps out. Integration
 * uses each frame's real duration, in small sub-steps, so dropped frames do
 * not destabilise it; long gaps, seeks and loop jumps reset it.
 */
export class FlowFollower {
  x = 0;
  v = 0;
  private started = false;

  constructor(public settings: FollowerSettings = { ...DEFAULT_FOLLOWER }) {}

  /** Puts the follower exactly on the reference (after a jump or a pause). */
  reset(x: number, v = 0): void {
    this.x = x;
    this.v = v;
    this.started = true;
  }

  /**
   * Advances by dtSec towards reference xr moving at vr (px/s); returns x.
   */
  step(xr: number, vr: number, dtSec: number): number {
    const { omega, zeta, maxAccel, snapPx } = this.settings;
    if (!this.started || !(dtSec > 0) || dtSec > 0.25 || Math.abs(xr - this.x) > snapPx) {
      this.reset(xr, vr);
      return this.x;
    }
    const kp = omega * omega;
    const kd = 2 * zeta * omega;
    // The reference moves on during the frame; follow it inside the sub-steps.
    const steps = Math.max(1, Math.ceil(dtSec / 0.004));
    const h = dtSec / steps;
    let ref = xr - vr * dtSec;
    for (let i = 0; i < steps; i++) {
      ref += vr * h;
      let a = kp * (ref - this.x) + kd * (vr - this.v);
      a = Math.max(-maxAccel, Math.min(maxAccel, a));
      this.v += a * h; // semi-implicit Euler: stable for these gains and steps
      const ahead = ref - this.x; // distance still to cover (≥ 0 when behind)
      const brake = ahead > 0 ? Math.sqrt(2 * maxAccel * ahead) : 0;
      this.v = Math.max(0, Math.min(this.v, Math.max(0, vr) + brake));
      // Never step past the reference while closing in from behind.
      this.x = ahead >= 0 ? Math.min(this.x + this.v * h, ref) : this.x + this.v * h;
    }
    return this.x;
  }
}

// ---- Fling: the stopped score thrown with a finger keeps sliding ----------

/** Time constant of the fling's friction (s): the speed halves every 0.23 s. */
export const FLING_TAU_SEC = 0.33;
/** Slowest release (px/s) that throws the score; slower, it stays where let go. */
export const FLING_MIN_SPEED = 300;
/** Finger positions this recent (ms) give the release speed. */
const RELEASE_WINDOW_MS = 100;

/**
 * Finger speed at release (px/s), from its recent positions: the average over
 * the last 100 ms, or 0 when the finger had stopped before letting go.
 */
export function releaseSpeed(samples: ReadonlyArray<{ t: number; x: number }>, now: number): number {
  const recent = samples.filter((s) => s.t >= now - RELEASE_WINDOW_MS);
  if (recent.length < 2) return 0;
  const first = recent[0]!;
  const last = recent[recent.length - 1]!;
  const dt = (last.t - first.t) / 1000;
  return dt > 0 ? (last.x - first.x) / dt : 0;
}

/** Distance a fling thrown at v px/s slides under the friction: v·τ. */
export function flingDistance(v: number, tau = FLING_TAU_SEC): number {
  return v * tau;
}

/**
 * How far a fling heading for total px has gone after t seconds: exponential
 * damping, fast at first and slowing to a stop, with no overshoot.
 */
export function flingTravel(total: number, tSec: number, tau = FLING_TAU_SEC): number {
  return total * (1 - Math.exp(-Math.max(0, tSec) / tau));
}

/** Whether the fling heading for total px is close enough to stop (< 0.5 px left). */
export function flingDone(total: number, tSec: number, tau = FLING_TAU_SEC): boolean {
  return Math.abs(total) * Math.exp(-Math.max(0, tSec) / tau) < 0.5;
}

/**
 * Playback time tSec after letting go of the score while the music plays,
 * like a record let go: its speed (ms of score per second) eases from the
 * release speed back to the normal one, with the fling's time constant.
 */
export function spinUpAt(fromMs: number, releaseSpeed: number, normalSpeed: number, tSec: number, tau = FLING_TAU_SEC): number {
  const t = Math.max(0, tSec);
  return fromMs + normalSpeed * t + (releaseSpeed - normalSpeed) * tau * (1 - Math.exp(-t / tau));
}

/** Whether the record let go is back at its normal speed (< 15 ms of score still to make up). */
export function spinUpDone(releaseSpeed: number, normalSpeed: number, tSec: number, tau = FLING_TAU_SEC): boolean {
  return Math.abs(releaseSpeed - normalSpeed) * tau * Math.exp(-Math.max(0, tSec) / tau) < 15;
}
