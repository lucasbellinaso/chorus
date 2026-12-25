// Transposition of a MusicXML score by a number of semitones, done on the
// MusicXML text itself so that everything made from it follows: the drawn
// score, the sound, the PDF, the MusicXML download and the link for singers
// (which then carries the transposed piece, as if it were the original).
//
// The interval is spelled from the key: the new key signature is the one
// with the fewest accidentals for the shift (never past six sharps or
// flats), and every note, key, chord symbol and accidental moves by that
// same written interval, so the spelling stays consistent with the key.
// OpenSheetMusicDisplay's own transposition plugin is not used because it
// changes only the drawing, not the file that is shared and played.

const STEPS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const;
const STEP_SEMITONES = [0, 2, 4, 5, 7, 9, 11];
type Step = (typeof STEPS)[number];

export const TRANSPOSE_LIMIT = 12;

export interface Interval {
  /** Chromatic size in semitones (−12 to 12). */
  semitones: number;
  /** Written size in letter names (C to D is 1), same sign as semitones. */
  steps: number;
  /** Change of the key signature, in fifths (sharps positive). */
  fifths: number;
}

const mod = (n: number, m: number) => ((n % m) + m) % m;

/**
 * The written interval for a shift of `semitones`, chosen so that a piece
 * in `keyFifths` lands on the key with the fewest accidentals.
 */
export function intervalFor(semitones: number, keyFifths = 0): Interval {
  const base = mod(7 * semitones, 12); // 7 is its own inverse modulo 12
  const candidates = [base, base - 12];
  let fifths = candidates[0]!;
  for (const d of candidates) {
    const better = Math.abs(keyFifths + d) < Math.abs(keyFifths + fifths) || (Math.abs(keyFifths + d) === Math.abs(keyFifths + fifths) && Math.abs(d) < Math.abs(fifths));
    if (better) fifths = d;
  }
  let steps = mod(4 * fifths, 7) + 7 * Math.floor(semitones / 12);
  // Keep the written size on the same side as the sound (C up to C is 0 or 7).
  if (semitones > 0 && steps <= 0) steps += 7;
  if (semitones < 0 && steps >= 0) steps -= 7;
  if (semitones === 0) steps = 0;
  return { semitones, steps, fifths: semitones === 0 ? 0 : fifths };
}

/** Moves one written pitch by the interval; returns step, alter and octave. */
export function transposePitch(step: Step, alter: number, octave: number, interval: Interval): { step: Step; alter: number; octave: number } {
  const index = STEPS.indexOf(step);
  const midi = 12 * octave + STEP_SEMITONES[index]! + alter + interval.semitones;
  const diatonic = 7 * octave + index + interval.steps;
  const newIndex = mod(diatonic, 7);
  const newOctave = Math.floor(diatonic / 7);
  const newAlter = midi - (12 * newOctave + STEP_SEMITONES[newIndex]!);
  return { step: STEPS[newIndex]!, alter: newAlter, octave: newOctave };
}

const ACCIDENTALS: Record<string, string> = { '-2': 'flat-flat', '-1': 'flat', '0': 'natural', '1': 'sharp', '2': 'double-sharp' };

function child(el: Element, name: string): Element | null {
  for (const c of Array.from(el.children)) if (c.localName === name) return c;
  return null;
}

function setChildNumber(doc: Document, parent: Element, name: string, value: number, before?: string): void {
  let el = child(parent, name);
  if (value === 0 && name.endsWith('alter')) {
    el?.remove();
    return;
  }
  if (!el) {
    el = doc.createElement(name);
    const ref = before ? child(parent, before) : null;
    parent.insertBefore(el, ref);
  }
  el.textContent = String(value);
}

/** First key signature of the score, in fifths (0 when none). */
export function firstKeyFifths(xml: string): { fifths: number; mode: string } {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const key = doc.getElementsByTagName('key')[0];
  const fifths = Number.parseInt(key ? (child(key, 'fifths')?.textContent ?? '0') : '0', 10);
  return { fifths: Number.isFinite(fifths) ? fifths : 0, mode: (key && child(key, 'mode')?.textContent?.trim()) || 'major' };
}

/**
 * Transposes a MusicXML document by `semitones` (−12 to 12). Returns the
 * text unchanged for 0. Unpitched and rest notes, lyrics and everything
 * else are left as they are.
 */
export function transposeMusicXml(xml: string, semitones: number): string {
  const shift = Math.max(-TRANSPOSE_LIMIT, Math.min(TRANSPOSE_LIMIT, Math.round(semitones)));
  if (shift === 0) return xml;
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const interval = intervalFor(shift, firstKeyFifths(xml).fifths);

  for (const pitch of Array.from(doc.getElementsByTagName('pitch'))) {
    const step = child(pitch, 'step')?.textContent?.trim() as Step | undefined;
    if (!step || !STEPS.includes(step)) continue;
    const alter = Number.parseFloat(child(pitch, 'alter')?.textContent ?? '0') || 0;
    const octave = Number.parseInt(child(pitch, 'octave')?.textContent ?? '4', 10);
    const micro = alter - Math.round(alter); // quarter tones keep their offset
    const moved = transposePitch(step, Math.round(alter), octave, interval);
    child(pitch, 'step')!.textContent = moved.step;
    setChildNumber(doc, pitch, 'alter', moved.alter + micro, 'octave');
    child(pitch, 'octave')!.textContent = String(moved.octave);
    // A printed accidental follows the new spelling.
    const note = pitch.parentElement;
    const accidental = note ? child(note, 'accidental') : null;
    if (accidental && ACCIDENTALS[String(moved.alter)]) accidental.textContent = ACCIDENTALS[String(moved.alter)]!;
  }

  for (const key of Array.from(doc.getElementsByTagName('key'))) {
    const fifthsEl = child(key, 'fifths');
    if (!fifthsEl) continue;
    const fifths = Number.parseInt(fifthsEl.textContent ?? '0', 10) || 0;
    fifthsEl.textContent = String(fifths + interval.fifths);
  }

  // Chord symbols: root and bass notes.
  for (const [holder, stepName, alterName] of [
    ['root', 'root-step', 'root-alter'],
    ['bass', 'bass-step', 'bass-alter'],
  ] as const) {
    for (const el of Array.from(doc.getElementsByTagName(holder))) {
      const stepEl = child(el, stepName);
      const step = stepEl?.textContent?.trim() as Step | undefined;
      if (!stepEl || !step || !STEPS.includes(step)) continue;
      const alter = Number.parseInt(child(el, alterName)?.textContent ?? '0', 10) || 0;
      const moved = transposePitch(step, alter, 4, interval);
      stepEl.textContent = moved.step;
      setChildNumber(doc, el, alterName, moved.alter);
    }
  }

  const declaration = xml.match(/^\s*<\?xml[^>]*\?>/)?.[0] ?? '';
  const doctype = xml.match(/<!DOCTYPE[^>]*>/)?.[0] ?? '';
  const body = new XMLSerializer().serializeToString(doc.documentElement);
  return [declaration.trim(), doctype, body].filter(Boolean).join('\n');
}

const MAJOR = ['Cb', 'Gb', 'Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#'];
const MINOR = ['Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#', 'G#', 'D#', 'A#'];

/** Letter name of the key (e.g. "G", "F#", "Bb") and whether it is minor. */
export function keyName(fifths: number, mode: string): { tonic: string; minor: boolean } {
  const minor = mode.toLowerCase() === 'minor';
  const index = Math.max(0, Math.min(14, fifths + 7));
  return { tonic: (minor ? MINOR : MAJOR)[index]!, minor };
}
