// Chord symbols (C7, Am, F/A) and the notes Chorus plays for them when a
// score has no piano or organ: a bass note and the chord close together in
// the middle register, for a soft strings sound under the voices.

/** Id of the part Chorus adds to play a score's chord symbols. */
export const CHORD_PART_ID = 'chorus-chords';

export interface ChordSymbol {
  /** Root step and alteration, as written. */
  root: { step: string; alter: number };
  /** MusicXML kind value: major, minor, dominant, major-seventh… or none (N.C.). */
  kind: string;
  /** Bass note of an inversion or slash chord (F/A). */
  bass?: { step: string; alter: number };
  /** Notes added, altered or left out (C7(b9), Csus4(add9)…). */
  degrees: Array<{ value: number; alter: number; type: 'add' | 'alter' | 'subtract' }>;
}

const STEP_SEMITONES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Semitones above the root for each MusicXML chord kind. */
const KIND_INTERVALS: Record<string, number[]> = {
  major: [0, 4, 7],
  minor: [0, 3, 7],
  augmented: [0, 4, 8],
  diminished: [0, 3, 6],
  dominant: [0, 4, 7, 10],
  'major-seventh': [0, 4, 7, 11],
  'minor-seventh': [0, 3, 7, 10],
  'diminished-seventh': [0, 3, 6, 9],
  'augmented-seventh': [0, 4, 8, 10],
  'half-diminished': [0, 3, 6, 10],
  'major-minor': [0, 3, 7, 11],
  'major-sixth': [0, 4, 7, 9],
  'minor-sixth': [0, 3, 7, 9],
  'dominant-ninth': [0, 4, 7, 10, 14],
  'major-ninth': [0, 4, 7, 11, 14],
  'minor-ninth': [0, 3, 7, 10, 14],
  'dominant-11th': [0, 7, 10, 14, 17],
  'major-11th': [0, 4, 7, 11, 14, 17],
  'minor-11th': [0, 3, 7, 10, 14, 17],
  'dominant-13th': [0, 4, 7, 10, 14, 21],
  'major-13th': [0, 4, 7, 11, 14, 21],
  'minor-13th': [0, 3, 7, 10, 14, 21],
  'suspended-second': [0, 2, 7],
  'suspended-fourth': [0, 5, 7],
  Neapolitan: [0, 4, 7],
  Italian: [0, 4, 10],
  French: [0, 4, 6, 10],
  German: [0, 4, 7, 10],
  pedal: [0],
  power: [0, 7],
  Tristan: [0, 3, 6, 10],
  other: [0, 4, 7],
};

/** Degree numbers as steps of the major scale above the root (MusicXML <degree>). */
const DEGREE_SEMITONES: Record<number, number> = { 1: 0, 2: 2, 3: 4, 4: 5, 5: 7, 6: 9, 7: 11, 9: 14, 11: 17, 13: 21 };

const pitchClass = (note: { step: string; alter: number }) => (((STEP_SEMITONES[note.step] ?? 0) + note.alter) % 12 + 12) % 12;

/** Lowest bass note (E2) and lowest chord note (E3). */
const BASS_FROM = 40;
const CHORD_FROM = 52;

/**
 * MIDI notes for a chord symbol: the bass (the slash note or the root)
 * between E2 and D#3, then each chord note once between E3 and D#4.
 * None (N.C.) gives no notes.
 */
export function chordNotes(symbol: ChordSymbol): number[] {
  if (symbol.kind === 'none') return [];
  const intervals = [...(KIND_INTERVALS[symbol.kind] ?? KIND_INTERVALS.major!)];
  for (const degree of symbol.degrees) {
    const base = DEGREE_SEMITONES[degree.value];
    if (base === undefined) continue;
    if (degree.type === 'add') intervals.push(base + degree.alter);
    else {
      // The chord's own note for this degree, natural or already altered
      // (a dominant's seventh is a half step under the major seventh).
      const found = [0, -1, 1, -2]
        .map((d) => intervals.findIndex((i) => i % 12 === (((base + d) % 12) + 12) % 12))
        .find((i) => i >= 0);
      if (degree.type === 'subtract') {
        if (found !== undefined) intervals.splice(found, 1);
      } else if (found !== undefined) intervals[found] = base + degree.alter;
      else intervals.push(base + degree.alter);
    }
  }
  const bassPc = pitchClass(symbol.bass ?? symbol.root);
  const bass = BASS_FROM + ((bassPc - (BASS_FROM % 12) + 12) % 12);
  // Each chord note once, in the octave from E3 to D#4: a close voicing
  // just above the bass and under the sopranos and altos.
  const rootPc = pitchClass(symbol.root);
  const chord = [...new Set(intervals.map((i) => (rootPc + i) % 12))]
    .map((pc) => CHORD_FROM + ((pc - (CHORD_FROM % 12) + 12) % 12))
    .sort((a, b) => a - b);
  return [bass, ...chord];
}

/** "C", "F#m7", "Bb/D": a short name for tests and messages. */
export function chordName(symbol: ChordSymbol): string {
  const note = (n: { step: string; alter: number }) => n.step + (n.alter > 0 ? '#'.repeat(n.alter) : 'b'.repeat(-n.alter));
  if (symbol.kind === 'none') return 'N.C.';
  return `${note(symbol.root)}${symbol.kind === 'major' ? '' : `:${symbol.kind}`}${symbol.bass ? `/${note(symbol.bass)}` : ''}`;
}
