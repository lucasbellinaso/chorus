// Tells singing parts from instrumental ones (piano, organ, strings…), from
// what a file usually carries: the part name, its General MIDI program, how
// many staves it uses and whether it has lyrics. Pure; tested alone.
import type { InstrumentFamily, Part, PartKind, ScoreEvent } from './score';

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

const FAMILY_WORDS: Array<[InstrumentFamily, RegExp]> = [
  ['piano', /\b(piano|pianoforte|pf|pno|klavier|keyboard|teclado|cravo|harpsichord|cembalo|clavecin)\b/],
  ['organ', /\b(organ|orgao|organo|orgel|orgue|harmonium)\b/],
  ['strings', /\b(violin|violino|violon|viola|cello|violoncel+o|contrabaixo|contrabajo|double bass|bass guitar|strings|cordas|cuerdas|vln|vla|vc|cb)\b/],
  ['other', /\b(guitar|violao|guitarra|flute|flauta|clarinet|clarinete|oboe|fagot+e?|bassoon|sax|trumpet|trompete|horn|trompa|trombone|tuba|harp|harpa|arpa|percussion|percussao|drums|bateria|timpani|accomp|acomp|acompanhamento|instrument)\b/],
];

const VOICE_PROGRAMS = new Set([53, 54, 55]); // Choir Aahs, Voice Oohs, Synth Voice

/** Instrument family from the name, then from the General MIDI program. */
export function instrumentFamily(name: string, abbreviation: string, program?: number): InstrumentFamily {
  const text = `${norm(name)} ${norm(abbreviation).replace(/\./g, '')}`;
  for (const [family, words] of FAMILY_WORDS) if (words.test(text)) return family;
  if (program !== undefined) {
    if (program <= 8) return 'piano';
    if (program >= 17 && program <= 24) return 'organ';
    if (program >= 41 && program <= 52) return 'strings';
  }
  return 'other';
}

/**
 * Voice or instrument. A part named like a voice (Soprano, Contralto…) is a
 * voice unless its name also names an instrument; a part named like an
 * instrument, written on two or more staves, or without any lyrics and with
 * a non-voice MIDI program, is an instrument.
 */
export function classifyPart(part: Part, events: readonly ScoreEvent[]): { kind: PartKind; family?: InstrumentFamily } {
  const own = events.filter((e) => e.partId === part.id);
  const staves = new Set(own.map((e) => e.staff)).size;
  const hasLyrics = own.some((e) => e.lyrics.length > 0);
  const text = `${norm(part.name)} ${norm(part.abbreviation).replace(/\./g, '')}`;
  const namedInstrument = FAMILY_WORDS.some(([, words]) => words.test(text));
  const instrument = () => ({ kind: 'instrument' as const, family: instrumentFamily(part.name, part.abbreviation, part.midiProgram) });
  if (namedInstrument) return instrument();
  if (part.voiceRole !== 'other') return { kind: 'voice' };
  if (staves >= 2) return instrument();
  if (hasLyrics) return { kind: 'voice' };
  if (part.midiProgram !== undefined && !VOICE_PROGRAMS.has(part.midiProgram)) return instrument();
  return { kind: 'voice' };
}

/** Sets kind and family on every part of a freshly imported score. */
export function classifyParts(parts: Part[], events: readonly ScoreEvent[]): void {
  for (const part of parts) {
    const { kind, family } = classifyPart(part, events);
    part.kind = kind;
    if (family) part.family = family;
  }
}
