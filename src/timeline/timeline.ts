// Playback timeline: expands simple repeats and voltas, applies the tempo
// map and merges tied notes, giving millisecond times at 100 % tempo. The
// audio transport scales these times for slower or faster rehearsal, and
// notation reads the same timeline, so sound and highlighting share one clock.
import { add, compare, mul, rat, sub, toNumber, type Rational } from '../model/rational';
import type { Measure, Score, ScoreEvent, TempoChange, TimeSignature } from '../model/score';

export interface MeasureInstance {
  measureIndex: number;
  /** Counts how many times this measure has already been played (0 = first). */
  pass: number;
  startMs: number;
  endMs: number;
}

export interface TimelineNote {
  /** Event where the sounding note begins. */
  eventId: string;
  /** All events it covers when ties merge several notated notes. */
  eventIds: string[];
  partId: string;
  voice: string;
  midi: number;
  startMs: number;
  endMs: number;
  /** Level of the passage from the score's marks, relative to mezzo-forte (1). */
  level: number;
  /** The note's own accent over that level (1 = none). */
  accent: number;
  /** The level jumps here (subito, fp) instead of easing. */
  sudden: boolean;
}

export interface TimelineEvent {
  eventId: string;
  partId: string;
  kind: ScoreEvent['kind'];
  measureIndex: number;
  instance: number;
  startMs: number;
  endMs: number;
}

export interface TimelineSyllable {
  eventId: string;
  partId: string;
  text: string;
  startMs: number;
  endMs: number;
}

/** A metronome beat: first beat of each full measure is accented. */
export interface TimelineBeat {
  startMs: number;
  accent: boolean;
  /** Index into PlaybackTimeline.measures. */
  instance: number;
}

export interface PlaybackTimeline {
  /** Measures in playing order, repeats expanded. */
  measures: MeasureInstance[];
  /** Sounding notes for audio, ties merged. */
  notes: TimelineNote[];
  /** Every notated note, chord and rest as played, for highlighting. */
  events: TimelineEvent[];
  /** First-verse syllables. */
  syllables: TimelineSyllable[];
  /** Metronome beats, following time signatures, tempo changes and repeats. */
  beats: TimelineBeat[];
  durationMs: number;
}

const MAX_PLAYED_MEASURES = 20000; // guards against malformed repeat structures

/** Returns measure indices in playing order, following repeats and voltas. */
export function expandRepeats(measures: Measure[]): Array<{ index: number; pass: number }> {
  const order: Array<{ index: number; pass: number }> = [];
  const played = new Map<number, number>();
  let i = 0;
  let sectionStart = 0;
  let pass = 1;
  while (i < measures.length && order.length < MAX_PLAYED_MEASURES) {
    const m = measures[i]!;
    if (m.repeatStart && i !== sectionStart) {
      // Reaching a forward repeat in normal flow starts a new section.
      sectionStart = i;
      pass = 1;
    }
    if (m.ending?.start && m.ending.numbers.length > 0 && !m.ending.numbers.includes(pass)) {
      // Skip this volta: jump past the measure that closes it.
      let j = i;
      while (j < measures.length - 1 && !measures[j]!.ending?.stop) j++;
      i = j + 1;
      continue;
    }
    const count = played.get(i) ?? 0;
    played.set(i, count + 1);
    order.push({ index: i, pass: count });
    if (m.repeatEnd && pass < m.repeatEnd.times) {
      pass++;
      i = sectionStart;
      continue;
    }
    if (m.repeatEnd || (m.ending?.stop && !m.repeatEnd)) {
      // Section finished (last pass, or the final volta closed).
      sectionStart = i + 1;
      pass = 1;
    }
    i++;
  }
  return order;
}

function tempoAt(tempoMap: TempoChange[], at: Rational): number {
  let bpm = tempoMap[0]?.bpm ?? 120;
  for (const change of tempoMap) {
    if (compare(change.at, at) <= 0) bpm = change.bpm;
    else break;
  }
  return bpm;
}

/**
 * The beat a metronome clicks in a time signature, in whole notes, and how
 * many there are in a full measure. Compound meters (6/8, 9/8, 12/8, 6/4…)
 * click the dotted beat; everything else clicks the lower number.
 */
export function beatOf(time: TimeSignature): { beat: Rational; count: number } {
  if (time.beats > 3 && time.beats % 3 === 0 && time.beatType >= 4) return { beat: rat(3, time.beatType), count: time.beats / 3 };
  return { beat: rat(1, time.beatType), count: time.beats };
}

/** Milliseconds for a span of whole notes at a tempo in quarter notes per minute. */
function spanMs(whole: number, bpm: number): number {
  return (whole * 4 * 60000) / bpm;
}

export function buildTimeline(score: Score): PlaybackTimeline {
  const order = expandRepeats(score.measures);
  const eventsByMeasure = new Map<number, ScoreEvent[]>();
  for (const event of score.events) {
    const list = eventsByMeasure.get(event.measureIndex);
    if (list) list.push(event);
    else eventsByMeasure.set(event.measureIndex, [event]);
  }

  const measures: MeasureInstance[] = [];
  const events: TimelineEvent[] = [];
  const notes: TimelineNote[] = [];
  const syllables: TimelineSyllable[] = [];
  const beats: TimelineBeat[] = [];
  // Time signature in force in each measure (files declare it only on change).
  const times: TimeSignature[] = [];
  let time: TimeSignature = { beats: 4, beatType: 4 };
  for (const m of score.measures) {
    if (m.timeSignature) time = m.timeSignature;
    times[m.index] = time;
  }
  // Open ties keyed by part, voice and sounding pitch.
  const openTies = new Map<string, TimelineNote>();
  let clockMs = 0;

  order.forEach(({ index, pass }, instance) => {
    const measure = score.measures[index]!;
    const measureStart = measure.start;
    const measureEnd = add(measure.start, measure.duration);

    // Tempo segments inside this measure: the tempo in force at its start,
    // then each change that falls inside it.
    const breakpoints: Array<{ at: Rational; bpm: number }> = [{ at: measureStart, bpm: tempoAt(score.tempoMap, measureStart) }];
    for (const change of score.tempoMap) {
      if (compare(change.at, measureStart) > 0 && compare(change.at, measureEnd) < 0) breakpoints.push(change);
    }
    const startMs = clockMs;
    const toMs = (at: Rational): number => {
      let ms = startMs;
      for (let k = 0; k < breakpoints.length && compare(breakpoints[k]!.at, at) < 0; k++) {
        const segStart = breakpoints[k]!.at;
        const segEnd = breakpoints[k + 1]?.at;
        const until = segEnd && compare(segEnd, at) < 0 ? segEnd : at;
        ms += spanMs(toNumber(sub(until, segStart)), breakpoints[k]!.bpm);
      }
      return ms;
    };
    // Notes may end after the measure (bad files); extrapolate with the last tempo.
    const endToMs = (at: Rational): number => {
      if (compare(at, measureEnd) <= 0) return toMs(at);
      const last = breakpoints[breakpoints.length - 1]!;
      return toMs(measureEnd) + spanMs(toNumber(sub(at, measureEnd)), last.bpm);
    };

    clockMs = toMs(measureEnd);
    measures.push({ measureIndex: index, pass, startMs, endMs: clockMs });

    // Metronome: beats from the barline in a full measure; in a short one
    // (pickup or a split bar) beats line up with the measure's end instead,
    // and none is accented.
    const meter = times[index] ?? { beats: 4, beatType: 4 };
    const { beat } = beatOf(meter);
    const full = compare(measure.duration, rat(meter.beats, meter.beatType)) >= 0;
    const firstAt = full ? rat(0) : sub(measure.duration, mul(beat, rat(Math.floor(toNumber(measure.duration) / toNumber(beat) + 1e-9))));
    for (let pos = firstAt; compare(pos, measure.duration) < 0; pos = add(pos, beat)) {
      beats.push({ startMs: toMs(add(measureStart, pos)), accent: full && toNumber(pos) === 0, instance });
    }

    for (const event of eventsByMeasure.get(index) ?? []) {
      const evStart = toMs(event.start);
      const evEnd = endToMs(add(event.start, event.duration));
      events.push({ eventId: event.id, partId: event.partId, kind: event.kind, measureIndex: index, instance, startMs: evStart, endMs: evEnd });

      const verse = event.lyrics.find((l) => l.verse === '1') ?? event.lyrics[0];
      if (verse) syllables.push({ eventId: event.id, partId: event.partId, text: verse.text, startMs: evStart, endMs: evEnd });

      for (const pitch of event.pitches) {
        const key = `${event.partId}|${event.voice}|${pitch.midi}`;
        const open = openTies.get(key);
        if (pitch.tieStop && open && Math.abs(open.endMs - evStart) < 0.5) {
          open.endMs = evEnd;
          open.eventIds.push(event.id);
          if (!pitch.tieStart) openTies.delete(key);
          continue;
        }
        const note: TimelineNote = {
          eventId: event.id,
          eventIds: [event.id],
          partId: event.partId,
          voice: event.voice,
          midi: pitch.midi,
          startMs: evStart,
          endMs: evEnd,
          level: event.dynamics ?? 1,
          accent: event.accent ?? 1,
          sudden: event.dynamicsSudden ?? false,
        };
        notes.push(note);
        if (pitch.tieStart) openTies.set(key, note);
        else openTies.delete(key);
      }
    }
  });

  const byTime = (a: { startMs: number }, b: { startMs: number }) => a.startMs - b.startMs;
  notes.sort(byTime);
  events.sort(byTime);
  syllables.sort(byTime);
  const lastEnd = Math.max(clockMs, ...notes.map((n) => n.endMs));
  return { measures, notes, events, syllables, beats, durationMs: lastEnd };
}

/** Notes sounding at time ms (start inclusive, end exclusive). */
export function notesAt(timeline: PlaybackTimeline, ms: number): TimelineNote[] {
  return timeline.notes.filter((n) => n.startMs <= ms && ms < n.endMs);
}

/** Notated events (including rests) active at time ms. */
export function eventsAt(timeline: PlaybackTimeline, ms: number): TimelineEvent[] {
  return timeline.events.filter((e) => e.startMs <= ms && ms < e.endMs);
}

/** Index into timeline.measures of the measure instance playing at ms. */
export function measureInstanceAt(timeline: PlaybackTimeline, ms: number): number {
  const list = timeline.measures;
  let lo = 0;
  let hi = list.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (list[mid]!.startMs <= ms) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * Time range covering score measures fromIndex..toIndex (inclusive) as first
 * played: from the first time fromIndex is played until toIndex next ends.
 * Returns null if the range is empty or never played in that order.
 */
export function loopRangeForMeasures(timeline: PlaybackTimeline, fromIndex: number, toIndex: number): { startMs: number; endMs: number } | null {
  const list = timeline.measures;
  const start = list.findIndex((m) => m.measureIndex === fromIndex);
  if (start < 0) return null;
  for (let i = start; i < list.length; i++) {
    if (list[i]!.measureIndex === toIndex) {
      const range = { startMs: list[start]!.startMs, endMs: list[i]!.endMs };
      return range.endMs > range.startMs ? range : null;
    }
  }
  return null;
}

/** Start time of the first played instance of an event, if it is played. */
export function eventStartMs(timeline: PlaybackTimeline, eventId: string): number | undefined {
  return timeline.events.find((e) => e.eventId === eventId)?.startMs;
}

/**
 * Where the previous/next measure buttons go from time ms. Back goes to the
 * start of the current measure, or to the previous one when already within
 * graceMs of the start (like a music player's back button); forward goes to
 * the start of the next measure, staying put at the last one.
 */
/** How close before a measure's start a position counts as that measure. */
const STEP_TOLERANCE_MS = 5;

export function stepMeasure(timeline: PlaybackTimeline, ms: number, direction: -1 | 1, graceMs = 400): number {
  const list = timeline.measures;
  if (list.length === 0) return 0;
  // A position a hair before a measure's start (clock rounding) counts as
  // that measure, so "next" never returns where playback already is.
  const i = measureInstanceAt(timeline, ms + STEP_TOLERANCE_MS);
  const current = list[i]!;
  if (direction > 0) return list[Math.min(i + 1, list.length - 1)]!.startMs;
  if (ms - current.startMs > graceMs) return current.startMs;
  return list[Math.max(0, i - 1)]!.startMs;
}

/**
 * Events active at ms and until when that set stays the same, so callers
 * running every animation frame can skip the search until then.
 */
export function activeEventsUntil(timeline: PlaybackTimeline, ms: number): { events: TimelineEvent[]; fromMs: number; untilMs: number } {
  const list = timeline.events; // sorted by startMs
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid]!.startMs <= ms) lo = mid + 1;
    else hi = mid;
  }
  // lo: first event starting after ms.
  let untilMs = lo < list.length ? list[lo]!.startMs : Number.POSITIVE_INFINITY;
  let fromMs = Number.NEGATIVE_INFINITY;
  const events: TimelineEvent[] = [];
  for (let i = 0; i < lo; i++) {
    const e = list[i]!;
    if (e.endMs > ms) {
      events.push(e);
      untilMs = Math.min(untilMs, e.endMs);
      fromMs = Math.max(fromMs, e.startMs);
    } else fromMs = Math.max(fromMs, e.endMs);
  }
  return { events, fromMs, untilMs };
}

/**
 * Written tempo (quarter notes per minute) heard at timeline time ms: the
 * score's last tempo mark before that point, a mark inside the measure
 * counting once playback reaches it.
 */
export function tempoHeardAt(score: Pick<Score, 'measures' | 'tempoMap'>, timeline: PlaybackTimeline, ms: number): number {
  const tempos = score.tempoMap;
  if (tempos.length === 0) return 120;
  const instance = timeline.measures[measureInstanceAt(timeline, ms)];
  const measure = instance ? score.measures[instance.measureIndex] : undefined;
  if (!instance || !measure) return tempos[0]!.bpm;
  const start = toNumber(measure.start);
  const end = start + toNumber(measure.duration);
  let bpm = tempos[0]!.bpm;
  for (const change of tempos) if (toNumber(change.at) <= start + 1e-9) bpm = change.bpm;
  // Marks inside the measure, in order: each takes over once its time comes.
  let clock = instance.startMs;
  let at = start;
  for (const change of tempos) {
    const pos = toNumber(change.at);
    if (pos <= start + 1e-9 || pos >= end - 1e-9) continue;
    clock += ((pos - at) * 4 * 60000) / bpm;
    if (ms + 1e-6 < clock) break;
    bpm = change.bpm;
    at = pos;
  }
  return bpm;
}
