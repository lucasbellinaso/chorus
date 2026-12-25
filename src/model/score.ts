// Canonical score model. Plain, JSON-serializable data that does not depend
// on any renderer or audio library. Importers produce it; the playback
// timeline, audio and notation read it.
import type { ChordSymbol } from './chords';
import type { Rational } from './rational';

export type VoiceRole = 'S' | 'A' | 'T' | 'B' | 'other';
/** Singing part or instrumental accompaniment. */
export type PartKind = 'voice' | 'instrument';
/** Sound family used to play an instrumental part. */
export type InstrumentFamily = 'piano' | 'organ' | 'strings' | 'other';

export interface Score {
  title: string;
  composer: string;
  rights: string;
  parts: Part[];
  measures: Measure[];
  events: ScoreEvent[];
  /** Tempo changes in score order (before repeats are expanded). */
  tempoMap: TempoChange[];
  /** Things the importer skipped or simplified, for display and debugging. */
  warnings: ImportWarning[];
  /** Chord symbols (C7, Am…) in score order, from the first part that has them. */
  chords?: Array<{ at: Rational; measureIndex: number; symbol: ChordSymbol }>;
}

export interface Part {
  id: string;
  name: string;
  abbreviation: string;
  voiceRole: VoiceRole;
  /** General MIDI program, 1–128, when the file names one. */
  midiProgram?: number;
  /** Voice or instrument (see model/parts.ts); voice when unknown. */
  kind?: PartKind;
  /** For instruments: which sound plays them. */
  family?: InstrumentFamily;
  /** Made by Chorus, not in the file: 'chords' plays the chord symbols. */
  generated?: 'chords';
}

export interface TimeSignature {
  beats: number;
  beatType: number;
}

export interface Measure {
  index: number;
  /** As printed in the file; may be empty or non-numeric ("X1", "12a"). */
  number: string;
  start: Rational;
  duration: Rational;
  timeSignature?: TimeSignature;
  /** Fifths in the circle of fifths, negative for flats. */
  keyFifths?: number;
  repeatStart: boolean;
  /** Present when the measure ends with a backward repeat. */
  repeatEnd?: { times: number };
  /** Volta bracket that covers this measure, if any. */
  ending?: Ending;
}

export interface Ending {
  numbers: number[];
  /** "start" on the first measure of the bracket, "stop"/"discontinue" on the last; both may apply. */
  start: boolean;
  stop: boolean;
}

export interface Pitch {
  /** Written pitch as in the file. */
  step: 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B';
  alter: number;
  octave: number;
  /** Sounding MIDI note number (transposition applied), rounded for microtones. */
  midi: number;
  tieStart: boolean;
  tieStop: boolean;
}

export interface Lyric {
  verse: string;
  text: string;
  syllabic: 'single' | 'begin' | 'middle' | 'end';
  extend: boolean;
}

export interface ScoreEvent {
  /** Stable: "<partId>-m<measureIndex>-v<voice>-e<n>", n counted per part, measure and voice. */
  id: string;
  partId: string;
  staff: number;
  voice: string;
  measureIndex: number;
  /** Absolute position in whole notes from the start of the score, before repeats. */
  start: Rational;
  /** Notated duration in whole notes. */
  duration: Rational;
  kind: 'note' | 'chord' | 'rest';
  pitches: Pitch[];
  lyrics: Lyric[];
  /**
   * Level of the passage from the score's marks (p, f, crescendo) as a gain
   * relative to mezzo-forte; absent means 1. The player eases into it.
   */
  dynamics?: number;
  /** The note's own push over that level (accent, sf, fp's attack); absent means 1. */
  accent?: number;
  /** The level changes at once here (subito, fp) instead of easing. */
  dynamicsSudden?: boolean;
}

export interface TempoChange {
  at: Rational;
  /** Quarter notes per minute, as MusicXML's sound/@tempo defines it. */
  bpm: number;
}

export interface ImportWarning {
  code: ImportWarningCode;
  detail?: string;
}

export type ImportWarningCode =
  | 'grace-notes-skipped'
  | 'cue-notes-skipped'
  | 'jumps-ignored'
  | 'no-tempo'
  | 'unpitched-as-rest'
  | 'measure-count-mismatch';
