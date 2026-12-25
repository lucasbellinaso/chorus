// Loudness marks of a score (p, f, crescendo, accents) turned into two
// numbers per note, relative to mezzo-forte (1): the level of the passage
// (p, f, crescendo), which the player eases into over about a third of a
// second, and the note's own accent (accent, sf, fp), which it plays at once.
// The part's own volume, the modes and the mixer still apply on top.
import { compare, toNumber, type Rational } from '../model/rational';
import type { ScoreEvent } from '../model/score';

/** A mark read from MusicXML, at an absolute position in whole notes. */
export type DynamicMark =
  /** A level; sudden ("subito") jumps there at once instead of easing. */
  | { partId: string; at: Rational; kind: 'level'; gain: number; sudden?: boolean }
  /** sf, sfz, fz…: the next notes louder, the level unchanged. */
  | { partId: string; at: Rational; kind: 'boost'; gain: number }
  /** fp, sfp: the next notes loud, then a soft level. */
  | { partId: string; at: Rational; kind: 'attack'; gain: number; after: number }
  | { partId: string; at: Rational; kind: 'wedge'; type: 'crescendo' | 'diminuendo' | 'stop'; number: string };

/** Per-note extras read from the note itself. */
export interface NoteDynamics {
  /** accent 1.15, strong accent 1.25. */
  accent?: number;
  /** The note's own dynamics attribute, as a gain; replaces the marked level. */
  override?: number;
}

/** MuseScore's default velocity for each mark, and the gain we play it at. */
const LEVELS: Record<string, { velocity: number; gain: number }> = {
  pppp: { velocity: 8, gain: 0.3 },
  ppp: { velocity: 16, gain: 0.38 },
  pp: { velocity: 33, gain: 0.45 },
  p: { velocity: 49, gain: 0.6 },
  mp: { velocity: 64, gain: 0.8 },
  mf: { velocity: 80, gain: 1 },
  f: { velocity: 96, gain: 1.15 },
  ff: { velocity: 112, gain: 1.3 },
  fff: { velocity: 126, gain: 1.4 },
  ffff: { velocity: 127, gain: 1.45 },
};
const CURVE = Object.values(LEVELS).map(({ velocity, gain }) => [velocity, gain] as const);
const MIN_GAIN = 0.3;
const MAX_GAIN = 1.5;
/** A crescendo or diminuendo with no mark at its end moves about one level. */
const WEDGE_STEP = 1.25;
/** How far after a wedge's end its target mark may stand (a quarter note). */
const WEDGE_TARGET_REACH = 0.25;

const clamp = (gain: number) => Math.min(MAX_GAIN, Math.max(MIN_GAIN, gain));

/** Gain of a written mark (p, mf, ff…), or undefined for one we don't know. */
export function levelGain(name: string): number | undefined {
  return LEVELS[name]?.gain;
}

/**
 * Gain for a MusicXML dynamics value: a percentage of forte's velocity of
 * 90, as in <sound dynamics="…"> and <note dynamics="…">.
 */
export function percentGain(percent: number): number {
  const velocity = (percent * 90) / 100;
  if (velocity <= CURVE[0]![0]) return CURVE[0]![1];
  for (let i = 1; i < CURVE.length; i++) {
    const [v1, g1] = CURVE[i]!;
    const [v0, g0] = CURVE[i - 1]!;
    if (velocity <= v1) return g0 + ((g1 - g0) * (velocity - v0)) / (v1 - v0);
  }
  return CURVE[CURVE.length - 1]![1];
}

interface Wedge {
  start: number;
  end: number;
  from: number;
  to: number;
}

/**
 * Sets each event's dynamics: the level of the last mark at or before it in
 * its part (mezzo-forte before any), followed along crescendos and
 * diminuendos, times its accent and any sf boost. Events stay unchanged
 * where their gain is 1.
 */
export function applyDynamics(events: ScoreEvent[], marks: DynamicMark[], notes: ReadonlyMap<string, NoteDynamics>): void {
  const byPart = new Map<string, DynamicMark[]>();
  for (const mark of marks) {
    const list = byPart.get(mark.partId) ?? [];
    list.push(mark);
    byPart.set(mark.partId, list);
  }
  const eventsByPart = new Map<string, ScoreEvent[]>();
  for (const event of events) {
    const list = eventsByPart.get(event.partId) ?? [];
    list.push(event);
    eventsByPart.set(event.partId, list);
  }

  for (const [partId, partEvents] of eventsByPart) {
    const partMarks = (byPart.get(partId) ?? []).slice().sort((a, b) => compare(a.at, b.at));
    const sounding = partEvents.filter((e) => e.kind !== 'rest').sort((a, b) => compare(a.start, b.start));
    const starts = sounding.map((e) => toNumber(e.start));
    /** First note start at or after a time, where boosts and attacks land. */
    const firstStartFrom = (t: number) => starts.find((s) => s >= t - 1e-9);

    // Levels in time order; attacks become a level after their first notes.
    const levels: Array<{ at: number; gain: number; sudden?: boolean }> = [];
    const boosts = new Map<number, number>(); // note start -> multiplier
    const attacks = new Map<number, number>(); // note start -> level of the attack
    for (const mark of partMarks) {
      const at = toNumber(mark.at);
      if (mark.kind === 'level') levels.push({ at, gain: mark.gain, ...(mark.sudden ? { sudden: true } : {}) });
      else if (mark.kind === 'boost' || mark.kind === 'attack') {
        const target = firstStartFrom(at);
        if (target !== undefined) (mark.kind === 'attack' ? attacks : boosts).set(target, mark.gain);
        // fp: the passage drops to p at once, on the loud note itself.
        if (mark.kind === 'attack') levels.push({ at: target ?? at, gain: mark.after, sudden: true });
      }
    }
    const levelAt = (t: number, list: Array<{ at: number; gain: number }>) => {
      let gain = 1;
      for (const level of list) {
        if (level.at <= t + 1e-9) gain = level.gain;
        else break;
      }
      return gain;
    };

    // Wedges: from the level at their start to the next mark at their end,
    // or one step up or down; after them that level holds.
    const wedges: Wedge[] = [];
    const open = new Map<string, { start: number; type: 'crescendo' | 'diminuendo' }>();
    for (const mark of partMarks) {
      if (mark.kind !== 'wedge') continue;
      const at = toNumber(mark.at);
      if (mark.type !== 'stop') {
        open.set(mark.number, { start: at, type: mark.type });
        continue;
      }
      const begun = open.get(mark.number);
      open.delete(mark.number);
      if (!begun || at <= begun.start) continue;
      const from = levelAt(begun.start, levels);
      const next = levels.find((l) => l.at >= at - 1e-9 && l.at <= at + WEDGE_TARGET_REACH);
      const up = begun.type === 'crescendo';
      const fits = next && (up ? next.gain > from : next.gain < from);
      const to = fits ? next.gain : clamp(up ? from * WEDGE_STEP : from / WEDGE_STEP);
      wedges.push({ start: begun.start, end: at, from, to });
    }
    const allLevels = [...levels, ...wedges.filter((w) => !levels.some((l) => l.at >= w.end - 1e-9 && l.at <= w.end + WEDGE_TARGET_REACH)).map((w) => ({ at: w.end, gain: w.to }))].sort((a, b) => a.at - b.at);

    // Sudden levels land on the first note at or after their mark.
    const suddenStarts = new Set(levels.filter((l) => l.sudden).map((l) => firstStartFrom(l.at)).filter((s): s is number => s !== undefined));
    const round = (value: number) => Math.round(value * 1000) / 1000;

    for (const event of sounding) {
      const t = toNumber(event.start);
      const extra = notes.get(event.id);
      let level = levelAt(t, allLevels);
      const wedge = wedges.find((w) => t >= w.start - 1e-9 && t < w.end - 1e-9);
      if (wedge) level = wedge.from + ((wedge.to - wedge.from) * (t - wedge.start)) / (wedge.end - wedge.start);
      if (extra?.override !== undefined) level = extra.override;
      level = clamp(level);
      // The note's own push over the level: an fp's loud attack, sf, accents.
      let accent = (attacks.get(t) ?? level) / level;
      accent *= boosts.get(t) ?? 1;
      if (extra?.accent) accent *= extra.accent;
      accent = clamp(level * accent) / level;
      if (Math.abs(level - 1) > 1e-6) event.dynamics = round(level);
      if (Math.abs(accent - 1) > 1e-6) event.accent = round(accent);
      if (suddenStarts.has(t)) event.dynamicsSudden = true;
    }
  }
}
