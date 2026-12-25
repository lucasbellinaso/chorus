// Flow Mode geometry: the score is drawn on one long horizontal line and
// slides under a fixed playhead. This module turns the playback timeline and
// the x position of every drawn note into a "track" of (time, x) key points,
// and reads the x for any playback time by linear interpolation. Notes then
// reach the playhead exactly when they sound, and the score moves smoothly
// between them. Pure functions, no DOM, so they can be tested in Node.
import type { PlaybackTimeline } from '../timeline/timeline';

export interface FlowTrack {
  /** Playback times in ms (100 % tempo), non-decreasing. */
  times: number[];
  /** Score x at each time, in the drawing's pixels. */
  xs: number[];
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
    if (span) push(instance.endMs, Math.max(span.end, xs.length > firstPoint ? xs[xs.length - 1]! : span.end));
  });
  return { times, xs };
}

/** The score x that should sit under the playhead at this playback time. */
export function flowX(track: FlowTrack, ms: number): number {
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
  return xs[lo]! + ((xs[lo + 1]! - xs[lo]!) * (ms - t0)) / (t1 - t0);
}

/** CSS translation that puts the score x for ms under a playhead at playheadX. */
export function flowOffset(track: FlowTrack, ms: number, playheadX: number): number {
  return playheadX - flowX(track, ms);
}

/**
 * Events whose note has passed the playhead: drawn at x left of the score
 * position under the playhead. sortedX must be sorted by x. Returns how many
 * of them (a prefix of the list) count as played.
 */
export function playedCount(sortedX: ReadonlyArray<{ x: number }>, currentX: number, margin = 2): number {
  let lo = 0;
  let hi = sortedX.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sortedX[mid]!.x < currentX - margin) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
