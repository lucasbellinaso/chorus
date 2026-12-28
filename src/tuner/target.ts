// The target uses the *sounding* MIDI pitch from the heard playback
// timeline, including repeats, ties, key transposition and tempo changes.
import type { PlaybackTimeline } from '../timeline/timeline';
import type { Score } from '../model/score';
import { writtenNoteName } from '../notation/note-names';
import type { Locale } from '../i18n';

export type TunerTarget =
  | { kind: 'chooseVoice' | 'rest' | 'ambiguous' }
  | { kind: 'note'; midi: number; partId: string; startMs: number; endMs: number; eventId: string };

export function targetAt(timeline: PlaybackTimeline | undefined, ms: number, voiceIds: readonly string[], selected: readonly string[]): TunerTarget {
  const chosen = selected.filter((id) => voiceIds.includes(id));
  const partId = chosen.length === 1 ? chosen[0] : chosen.length === 0 && voiceIds.length === 1 ? voiceIds[0] : undefined;
  if (partId === undefined) return { kind: 'chooseVoice' };
  if (!timeline || !Number.isFinite(ms)) return { kind: 'rest' };
  let target: Extract<TunerTarget, { kind: 'note' }> | undefined;
  for (const note of timeline.notes) {
    if (note.startMs > ms) break; // timeline is sorted by onset
    if (note.partId !== partId || ms >= note.endMs) continue;
    if (target && target.midi !== note.midi) return { kind: 'ambiguous' };
    if (!target) target = { kind: 'note', midi: note.midi, partId, startMs: note.startMs, endMs: note.endMs, eventId: note.eventId };
    else {
      target.startMs = Math.min(target.startMs, note.startMs);
      target.endMs = Math.max(target.endMs, note.endMs);
    }
  }
  return target ?? { kind: 'rest' };
}

/** A tapped notated event selects its sounding pitch even if no voice is
 * selected. Use the first played instance, as the existing score seek does.
 * Tied continuation notes resolve through eventIds; chords remain ambiguous. */
export function targetForEvent(timeline: PlaybackTimeline, eventId: string): TunerTarget {
  const event = timeline.events.find(item => item.eventId === eventId);
  if (!event || event.kind === 'rest') return { kind: 'rest' };
  const notes = timeline.notes.filter(note => note.partId === event.partId
    && note.eventIds.includes(eventId) && note.startMs <= event.startMs && event.startMs < note.endMs);
  if (!notes.length) return { kind: 'rest' };
  const midi = notes[0]!.midi;
  if (notes.some(note => note.midi !== midi)) return { kind: 'ambiguous' };
  return { kind: 'note', eventId, partId: event.partId, midi, startMs: event.startMs, endMs: event.endMs };
}

const CHROMATIC = ['C', 'C', 'D', 'D', 'E', 'F', 'F', 'G', 'G', 'A', 'A', 'B'] as const;
const ALTER = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0] as const;
const NATURAL: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Prefer the written spelling when it represents the same sounding pitch
 * class, but show the sounding octave (a tenor clef can sound an octave down). */
export function targetName(target: Extract<TunerTarget, { kind: 'note' }>, score: Score | undefined, locale: Locale): string {
  const midi = target.midi;
  const written = score?.events.find((event) => event.id === target.eventId)?.pitches.find((p) => p.midi === midi);
  if (written) {
    const natural = NATURAL[written.step];
    if (natural !== undefined) {
      const octave = (midi - natural - written.alter) / 12 - 1;
      if (Number.isInteger(octave)) return writtenNoteName(written.step, written.alter, locale) + octave;
    }
  }
  const index = ((midi % 12) + 12) % 12;
  return writtenNoteName(CHROMATIC[index]!, ALTER[index]!, locale) + (Math.floor(midi / 12) - 1);
}
