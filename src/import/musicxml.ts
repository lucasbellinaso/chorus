// MusicXML (score-partwise) importer for the subset Chorus supports in
// Stage 1: parts, measures, divisions, time and key signatures, notes,
// rests, chords, multiple voices and staves (backup/forward), ties, lyrics,
// tempo from <sound tempo>, transposing parts, simple repeats and voltas.
// Grace and cue notes are skipped; D.C./D.S./coda jumps are reported, not
// followed. Uses the browser's DOMParser (jsdom in tests).
import { ZERO, add, compare, max, rat, sub, type Rational } from '../model/rational';
import { classifyParts } from '../model/parts';
import { CHORD_PART_ID, chordNotes, type ChordSymbol } from '../model/chords';
import { applyDynamics, levelGain, percentGain, type DynamicMark, type NoteDynamics } from './dynamics';
import type {
  Ending,
  ImportWarning,
  ImportWarningCode,
  Lyric,
  Measure,
  Part,
  Pitch,
  Score,
  ScoreEvent,
  TempoChange,
  TimeSignature,
  VoiceRole,
} from '../model/score';

export class ImportError extends Error {
  constructor(
    readonly code: ImportErrorCode,
    detail?: string,
  ) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'ImportError';
  }
}

export type ImportErrorCode =
  | 'not-xml'
  | 'not-musicxml'
  | 'timewise-unsupported'
  | 'no-parts'
  | 'zip-invalid'
  | 'link-cut'
  | 'link-old'
  | 'zip-unsupported'
  | 'mxl-no-score'
  | 'mscz-incomplete'
  | 'mscz-converter-unavailable'
  | 'unknown-format';

const STEP_SEMITONES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 } as const;
type Step = keyof typeof STEP_SEMITONES;

const DEFAULT_TEMPO = 120; // MusicXML's default when no tempo is given

function children(el: Element, name?: string): Element[] {
  const out: Element[] = [];
  for (const child of Array.from(el.children)) if (!name || child.localName === name) out.push(child);
  return out;
}

function child(el: Element, name: string): Element | undefined {
  return children(el, name)[0];
}

function text(el: Element | undefined, name?: string): string {
  const target = name && el ? child(el, name) : el;
  return target?.textContent?.trim() ?? '';
}

function num(el: Element | undefined, name: string, fallback: number): number {
  const value = Number.parseFloat(text(el, name));
  return Number.isFinite(value) ? value : fallback;
}

/** Guesses S/A/T/B from part names in Portuguese, English, Spanish, Italian, German and Latin. */
export function inferVoiceRole(name: string, abbreviation = ''): VoiceRole {
  for (const raw of [name, abbreviation]) {
    const s = raw
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
    if (!s) continue;
    if (/^(sop|tiple|cantus|superius|discant)/.test(s) || /^s\.?(\s*\d+)?$/.test(s)) return 'S';
    if (/^(alt|contralt|mezzo|ctr|altus|countertenor|contratenor)/.test(s) || /^a\.?(\s*\d+)?$/.test(s)) return 'A';
    if (/^(ten|tenor)/.test(s) || /^t\.?(\s*\d+)?$/.test(s)) return 'T';
    if (/^(bas|baix|bajo|bariton|bassus)/.test(s) || /^b\.?(\s*\d+)?$/.test(s)) return 'B';
  }
  return 'other';
}

interface PendingEvent {
  event: Omit<ScoreEvent, 'start'>;
  offset: Rational;
  /** Accent and the note's own dynamics attribute, applied after import. */
  dynamics?: NoteDynamics;
}

/** A loudness mark at a position inside its measure, in whole notes. */
type PendingMark = DistributiveOmit<DynamicMark, 'partId' | 'at'> & { offset: Rational };
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** sf, sfz and the like: a louder attack on the next note. */
const BOOSTS: Record<string, number> = { sf: 1.3, sfz: 1.3, sffz: 1.4, fz: 1.3, rf: 1.2, rfz: 1.2, sfzp: 1.3 };

/** Loudness marks inside a <dynamics> element (p, ff, sfz, fp…). */
function readDynamics(el: Element, offset: Rational): PendingMark[] {
  const marks: PendingMark[] = [];
  for (const mark of Array.from(el.children)) {
    const name = mark.localName;
    const level = levelGain(name);
    if (level !== undefined) marks.push({ offset, kind: 'level', gain: level });
    else if (name === 'fp') marks.push({ offset, kind: 'attack', gain: levelGain('f')!, after: levelGain('p')! });
    else if (name === 'sfp' || name === 'sfpp') marks.push({ offset, kind: 'attack', gain: levelGain('f')! * 1.2, after: levelGain(name === 'sfp' ? 'p' : 'pp')! });
    else if (BOOSTS[name]) marks.push({ offset, kind: 'boost', gain: BOOSTS[name]! });
  }
  return marks;
}

interface PartMeasure {
  number: string;
  length: Rational;
  timeSignature?: TimeSignature;
  keyFifths?: number;
  repeatStart: boolean;
  repeatEnd?: { times: number };
  ending?: Ending;
  tempos: Array<{ offset: Rational; bpm: number }>;
  marks: PendingMark[];
  events: PendingEvent[];
  hasNotes: boolean;
  chords: Array<{ offset: Rational; symbol: ChordSymbol }>;
}

class WarningSet {
  private readonly seen = new Map<ImportWarningCode, ImportWarning>();
  add(code: ImportWarningCode, detail?: string): void {
    if (!this.seen.has(code)) this.seen.set(code, detail === undefined ? { code } : { code, detail });
  }
  list(): ImportWarning[] {
    return [...this.seen.values()];
  }
}

function parseEndingNumbers(value: string | null): number[] {
  if (!value) return [];
  return value
    .split(/[\s,]+/)
    .map((s) => Number.parseInt(s, 10))
    .filter((n) => Number.isInteger(n) && n > 0);
}

function parsePart(partEl: Element, partId: string, warnings: WarningSet): PartMeasure[] {
  let divisions = 1;
  let chromatic = 0;
  let octaveChange = 0;
  const measures: PartMeasure[] = [];

  children(partEl, 'measure').forEach((measureEl, measureIndex) => {
    const pm: PartMeasure = {
      number: measureEl.getAttribute('number') ?? String(measureIndex + 1),
      length: ZERO,
      repeatStart: false,
      tempos: [],
      marks: [],
      events: [],
      hasNotes: false,
      chords: [],
    };
    // Positions inside the measure are counted in divisions of a quarter note,
    // then converted to whole notes with toWhole().
    let cursor = 0;
    let furthest = 0;
    let lastStart = 0;
    let lastEvent: PendingEvent | undefined;
    const counters = new Map<string, number>();
    const toWhole = (divs: number): Rational => {
      // divisions and durations are integers in valid files; round defensively.
      return rat(Math.round(divs * 1000), Math.round(divisions * 4 * 1000));
    };

    const addTempo = (soundEl: Element | undefined, offsetDivs: number) => {
      if (!soundEl) return;
      const tempo = Number.parseFloat(soundEl.getAttribute('tempo') ?? '');
      if (Number.isFinite(tempo) && tempo > 0) pm.tempos.push({ offset: toWhole(Math.max(0, offsetDivs)), bpm: tempo });
      for (const jump of ['dacapo', 'dalsegno', 'tocoda', 'fine', 'segno', 'coda']) {
        if (soundEl.hasAttribute(jump)) warnings.add('jumps-ignored', jump);
      }
    };

    for (const el of Array.from(measureEl.children)) {
      switch (el.localName) {
        case 'attributes': {
          divisions = num(el, 'divisions', divisions) || divisions;
          const time = child(el, 'time');
          if (time && child(time, 'beats')) {
            const beats = Number.parseInt(text(time, 'beats'), 10);
            const beatType = Number.parseInt(text(time, 'beat-type'), 10);
            if (beats > 0 && beatType > 0) pm.timeSignature = { beats, beatType };
          }
          const key = child(el, 'key');
          if (key && child(key, 'fifths')) pm.keyFifths = num(key, 'fifths', 0);
          const transpose = child(el, 'transpose');
          if (transpose) {
            chromatic = num(transpose, 'chromatic', 0);
            octaveChange = num(transpose, 'octave-change', 0);
          }
          break;
        }
        case 'direction': {
          const offset = num(el, 'offset', 0);
          const sound = child(el, 'sound');
          addTempo(sound, cursor + offset);
          const at = toWhole(Math.max(0, cursor + offset));
          const before = pm.marks.length;
          for (const type of children(el, 'direction-type')) {
            const dynamics = child(type, 'dynamics');
            if (dynamics) pm.marks.push(...readDynamics(dynamics, at));
            for (const wedge of children(type, 'wedge')) {
              const kind = wedge.getAttribute('type');
              if (kind === 'crescendo' || kind === 'diminuendo' || kind === 'stop') {
                pm.marks.push({ offset: at, kind: 'wedge', type: kind, number: wedge.getAttribute('number') ?? '1' });
              }
            }
          }
          // "subito p", "sub. f": the level jumps instead of easing.
          const words = children(el, 'direction-type').flatMap((type) => children(type, 'words')).map((w) => w.textContent ?? '').join(' ');
          if (/\bsub(ito|\.)/i.test(words)) {
            for (const mark of pm.marks.slice(before)) if (mark.kind === 'level') mark.sudden = true;
          }
          // A playback level with no written mark, as <sound dynamics="…">.
          const percent = Number.parseFloat(sound?.getAttribute('dynamics') ?? '');
          if (Number.isFinite(percent) && percent >= 0 && !pm.marks.slice(before).some((m) => m.kind === 'level' || m.kind === 'attack')) {
            pm.marks.push({ offset: at, kind: 'level', gain: percentGain(percent) });
          }
          break;
        }
        case 'sound': {
          addTempo(el, cursor);
          const percent = Number.parseFloat(el.getAttribute('dynamics') ?? '');
          if (Number.isFinite(percent) && percent >= 0) pm.marks.push({ offset: toWhole(cursor), kind: 'level', gain: percentGain(percent) });
          break;
        }
        case 'harmony': {
          const symbol = readHarmony(el);
          if (symbol) pm.chords.push({ offset: toWhole(Math.max(0, cursor + num(el, 'offset', 0))), symbol });
          break;
        }
        case 'backup':
          cursor = Math.max(0, cursor - num(el, 'duration', 0));
          break;
        case 'forward':
          cursor += num(el, 'duration', 0);
          furthest = Math.max(furthest, cursor);
          break;
        case 'barline': {
          const repeat = child(el, 'repeat');
          const direction = repeat?.getAttribute('direction');
          if (direction === 'forward') pm.repeatStart = true;
          if (direction === 'backward') {
            const times = Number.parseInt(repeat?.getAttribute('times') ?? '', 10);
            pm.repeatEnd = { times: Number.isInteger(times) && times >= 2 ? times : 2 };
          }
          const ending = child(el, 'ending');
          if (ending) {
            const type = ending.getAttribute('type');
            const numbers = parseEndingNumbers(ending.getAttribute('number'));
            const current = pm.ending ?? { numbers, start: false, stop: false };
            if (numbers.length) current.numbers = numbers;
            if (type === 'start') current.start = true;
            if (type === 'stop' || type === 'discontinue') current.stop = true;
            pm.ending = current;
          }
          addTempo(child(el, 'sound'), cursor);
          break;
        }
        case 'note': {
          if (child(el, 'grace')) {
            warnings.add('grace-notes-skipped');
            break;
          }
          const isChord = !!child(el, 'chord');
          const durationDivs = num(el, 'duration', 0);
          if (child(el, 'cue')) {
            warnings.add('cue-notes-skipped');
            if (!isChord) cursor += durationDivs;
            break;
          }
          const start = isChord ? lastStart : cursor;
          if (!isChord) {
            lastStart = cursor;
            cursor += durationDivs;
          }
          furthest = Math.max(furthest, start + durationDivs, cursor);
          pm.hasNotes = true;

          const voice = text(el, 'voice') || '1';
          const staff = Number.parseInt(text(el, 'staff'), 10) || 1;
          const pitchEl = child(el, 'pitch');
          if (!pitchEl && child(el, 'unpitched')) warnings.add('unpitched-as-rest');

          let pitch: Pitch | undefined;
          if (pitchEl) {
            const step = text(pitchEl, 'step').toUpperCase() as Step;
            if (step in STEP_SEMITONES) {
              const alter = num(pitchEl, 'alter', 0);
              const octave = num(pitchEl, 'octave', 4);
              const ties = children(el, 'tie').map((t) => t.getAttribute('type'));
              pitch = {
                step,
                alter,
                octave,
                midi: Math.round((octave + 1) * 12 + STEP_SEMITONES[step] + alter + chromatic + 12 * octaveChange),
                tieStart: ties.includes('start'),
                tieStop: ties.includes('stop'),
              };
            }
          }

          // Loudness written on the note: <notations><dynamics>, accents and
          // the note's own dynamics attribute.
          let accent: number | undefined;
          for (const notations of children(el, 'notations')) {
            const dynamics = child(notations, 'dynamics');
            if (dynamics) pm.marks.push(...readDynamics(dynamics, toWhole(start)));
            for (const articulations of children(notations, 'articulations')) {
              if (child(articulations, 'strong-accent')) accent = Math.max(accent ?? 0, 1.25);
              else if (child(articulations, 'accent')) accent = Math.max(accent ?? 0, 1.15);
            }
          }
          const notePercent = Number.parseFloat(el.getAttribute('dynamics') ?? '');
          const noteDynamics: NoteDynamics | undefined =
            accent !== undefined || Number.isFinite(notePercent)
              ? { ...(accent !== undefined ? { accent } : {}), ...(Number.isFinite(notePercent) ? { override: percentGain(notePercent) } : {}) }
              : undefined;

          if (isChord && lastEvent && pitch && lastEvent.event.voice === voice) {
            if (noteDynamics) lastEvent.dynamics = { ...noteDynamics, ...lastEvent.dynamics };
            lastEvent.event.pitches.push(pitch);
            lastEvent.event.kind = 'chord';
            break;
          }

          const counterKey = voice;
          const n = (counters.get(counterKey) ?? 0) + 1;
          counters.set(counterKey, n);
          const lyrics: Lyric[] = children(el, 'lyric')
            .map((lyricEl) => {
              const parts = children(lyricEl, 'text').map((t) => t.textContent ?? '');
              const syllabic = text(lyricEl, 'syllabic');
              return {
                verse: lyricEl.getAttribute('number') ?? '1',
                text: parts.join('‿'),
                syllabic: (['single', 'begin', 'middle', 'end'].includes(syllabic) ? syllabic : 'single') as Lyric['syllabic'],
                extend: !!child(lyricEl, 'extend'),
              };
            })
            .filter((l) => l.text !== '');

          const pending: PendingEvent = {
            ...(noteDynamics ? { dynamics: noteDynamics } : {}),
            offset: toWhole(start),
            event: {
              id: `${partId}-m${measureIndex}-v${voice}-e${n}`,
              partId,
              staff,
              voice,
              measureIndex,
              duration: toWhole(durationDivs),
              kind: pitch ? 'note' : 'rest',
              pitches: pitch ? [pitch] : [],
              lyrics,
            },
          };
          pm.events.push(pending);
          lastEvent = pending;
          break;
        }
        default:
          break;
      }
    }
    pm.length = toWhole(furthest);
    measures.push(pm);
  });
  return measures;
}

/** A chord symbol: <harmony> with its root, kind, bass and degrees. */
function readHarmony(el: Element): ChordSymbol | undefined {
  const root = child(el, 'root');
  const step = text(root, 'root-step').toUpperCase();
  const kind = text(el, 'kind') || 'major';
  if (!(step in STEP_SEMITONES) && kind !== 'none') return undefined;
  const symbol: ChordSymbol = { root: { step: step || 'C', alter: num(root, 'root-alter', 0) }, kind, degrees: [] };
  const bass = child(el, 'bass');
  const bassStep = text(bass, 'bass-step').toUpperCase();
  if (bassStep in STEP_SEMITONES) symbol.bass = { step: bassStep, alter: num(bass, 'bass-alter', 0) };
  for (const degree of children(el, 'degree')) {
    const value = Number.parseInt(text(degree, 'degree-value'), 10);
    const type = text(degree, 'degree-type');
    if (Number.isInteger(value) && (type === 'add' || type === 'alter' || type === 'subtract')) symbol.degrees.push({ value, alter: num(degree, 'degree-alter', 0), type });
  }
  return symbol;
}

/**
 * A score with chord symbols and no piano or organ gets a part that plays
 * them in a strings sound: each chord from its symbol until the next one or
 * the end of its measure.
 */
/**
 * Adds the part that plays the chord symbols when no keyboard is there to
 * play them. Each chord holds until the next symbol, across barlines, cut
 * into one event per measure so repeats and jumps still find it. Notes that
 * stay from one event to the next (the same chord over the barline, or the
 * notes two chords share) are tied, so the strings hold them instead of
 * playing them again. Measures where nobody else sounds a note (a general
 * rest, the bars after the music ends) stay silent.
 */
function addChordPart(parts: Part[], events: ScoreEvent[], measures: Measure[], chords: NonNullable<Score['chords']>): void {
  if (chords.length === 0 || parts.some((p) => p.family === 'piano' || p.family === 'organ')) return;
  const sounding = new Set(events.filter((e) => e.pitches.length > 0).map((e) => e.measureIndex));
  parts.push({ id: CHORD_PART_ID, name: 'Cifras', abbreviation: '', voiceRole: 'other', kind: 'instrument', family: 'strings', generated: 'chords' });
  const pieces: Array<{ measureIndex: number; start: Rational; end: Rational; notes: number[] }> = [];
  chords.forEach((chord, i) => {
    const notes = chordNotes(chord.symbol);
    if (notes.length === 0) return;
    const until = chords[i + 1]?.at;
    for (let m = chord.measureIndex; m < measures.length; m++) {
      const measure = measures[m]!;
      if (until && compare(measure.start, until) >= 0) break;
      const measureEnd = add(measure.start, measure.duration);
      const start = m === chord.measureIndex ? chord.at : measure.start;
      const end = until && compare(until, measureEnd) < 0 ? until : measureEnd;
      if (sounding.has(m) && compare(end, start) > 0) pieces.push({ measureIndex: m, start, end, notes });
    }
  });
  const perMeasure = new Map<number, number>();
  pieces.forEach((piece, i) => {
    const before = pieces[i - 1];
    const after = pieces[i + 1];
    const held = (other: typeof piece | undefined, midi: number, joined: boolean) => !!other && joined && other.notes.includes(midi);
    const n = (perMeasure.get(piece.measureIndex) ?? 0) + 1;
    perMeasure.set(piece.measureIndex, n);
    events.push({
      id: `${CHORD_PART_ID}-m${piece.measureIndex}-v1-e${n}`,
      partId: CHORD_PART_ID,
      staff: 1,
      voice: '1',
      measureIndex: piece.measureIndex,
      start: piece.start,
      duration: sub(piece.end, piece.start),
      kind: 'chord',
      pitches: piece.notes.map((midi) => ({
        step: 'C',
        alter: 0,
        octave: Math.floor(midi / 12) - 1,
        midi,
        tieStart: held(after, midi, !!after && compare(after.start, piece.end) === 0),
        tieStop: held(before, midi, !!before && compare(before.end, piece.start) === 0),
      })),
      lyrics: [],
    });
  });
}

/** Parses MusicXML text into the canonical score. Throws ImportError. */
export function parseMusicXml(xml: string): Score {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0 || !doc.documentElement) {
    throw new ImportError('not-xml');
  }
  const root = doc.documentElement;
  if (root.localName === 'score-timewise') throw new ImportError('timewise-unsupported');
  if (root.localName !== 'score-partwise') throw new ImportError('not-musicxml', root.localName);

  const warnings = new WarningSet();
  const partList = child(root, 'part-list');
  const scoreParts = partList ? children(partList, 'score-part') : [];
  const partEls = children(root, 'part');
  if (partEls.length === 0) throw new ImportError('no-parts');

  const parts: Part[] = [];
  const parsed: PartMeasure[][] = [];
  for (const partEl of partEls) {
    const id = partEl.getAttribute('id') ?? `P${parts.length + 1}`;
    const info = scoreParts.find((sp) => sp.getAttribute('id') === id);
    const name = text(info, 'part-name') || id;
    const abbreviation = text(info, 'part-abbreviation');
    const midiInstrument = info ? child(info, 'midi-instrument') : undefined;
    const program = Number.parseInt(text(midiInstrument, 'midi-program'), 10);
    const part: Part = { id, name, abbreviation, voiceRole: inferVoiceRole(name, abbreviation) };
    if (program >= 1 && program <= 128) part.midiProgram = program;
    parts.push(part);
    parsed.push(parsePart(partEl, id, warnings));
  }

  const measureCount = Math.max(...parsed.map((p) => p.length));
  if (parsed.some((p) => p.length !== measureCount)) warnings.add('measure-count-mismatch');

  const measures: Measure[] = [];
  const events: ScoreEvent[] = [];
  const chords: NonNullable<Score['chords']> = [];
  const chordSource = parsed.findIndex((p) => p.some((m) => m.chords.length > 0));
  const tempoMap: TempoChange[] = [];
  const marks: DynamicMark[] = [];
  const noteDynamics = new Map<string, NoteDynamics>();
  let start = ZERO;
  let timeSignature: TimeSignature = { beats: 4, beatType: 4 };

  for (let i = 0; i < measureCount; i++) {
    const columns = parsed.map((p) => p[i]).filter((m): m is PartMeasure => !!m);
    const first = columns[0]!;
    const declaredTime = columns.find((m) => m.timeSignature)?.timeSignature;
    if (declaredTime) timeSignature = declaredTime;
    let duration = ZERO;
    for (const m of columns) duration = max(duration, m.length);
    // An empty measure in every part still takes the time signature's length.
    if (compare(duration, ZERO) === 0 && !columns.some((m) => m.hasNotes)) {
      duration = rat(timeSignature.beats, timeSignature.beatType);
    }

    const measure: Measure = {
      index: i,
      number: first.number,
      start,
      duration,
      repeatStart: columns.some((m) => m.repeatStart),
    };
    if (declaredTime) measure.timeSignature = declaredTime;
    const key = columns.find((m) => m.keyFifths !== undefined)?.keyFifths;
    if (key !== undefined) measure.keyFifths = key;
    const repeatEnd = columns.find((m) => m.repeatEnd)?.repeatEnd;
    if (repeatEnd) measure.repeatEnd = repeatEnd;
    const ending = columns.find((m) => m.ending)?.ending;
    if (ending) measure.ending = ending;
    measures.push(measure);

    columns.forEach((m, column) => {
      const partId = parts[parsed.findIndex((p) => p[i] === m)]?.id ?? parts[column]!.id;
      for (const mark of m.marks) {
        const { offset, ...rest } = mark;
        marks.push({ ...rest, partId, at: add(start, offset) } as DynamicMark);
      }
      for (const { event, offset, dynamics } of m.events) {
        events.push({ ...event, start: add(start, offset) });
        if (dynamics) noteDynamics.set(event.id, dynamics);
      }
      for (const tempo of m.tempos) tempoMap.push({ at: add(start, tempo.offset), bpm: tempo.bpm });
    });
    for (const chord of parsed[chordSource]?.[i]?.chords ?? []) chords.push({ at: add(start, chord.offset), measureIndex: i, symbol: chord.symbol });
    start = add(start, duration);
  }

  // Sort tempo changes; several parts may repeat the same marking.
  tempoMap.sort((a, b) => compare(a.at, b.at));
  const tempos: TempoChange[] = [];
  for (const change of tempoMap) {
    const last = tempos[tempos.length - 1];
    if (last && compare(last.at, change.at) === 0) last.bpm = change.bpm;
    else tempos.push({ ...change });
  }
  if (tempos.length === 0) warnings.add('no-tempo');
  if (tempos.length === 0 || compare(tempos[0]!.at, ZERO) > 0) tempos.unshift({ at: ZERO, bpm: DEFAULT_TEMPO });

  events.sort((a, b) => compare(a.start, b.start) || parts.findIndex((p) => p.id === a.partId) - parts.findIndex((p) => p.id === b.partId));

  const work = child(root, 'work');
  const identification = child(root, 'identification');
  const composer = identification
    ? children(identification, 'creator').find((c) => c.getAttribute('type') === 'composer')
    : undefined;

  applyDynamics(events, marks, noteDynamics);
  classifyParts(parts, events);
  chords.sort((a, b) => compare(a.at, b.at));
  addChordPart(parts, events, measures, chords);
  events.sort((a, b) => compare(a.start, b.start) || parts.findIndex((p) => p.id === a.partId) - parts.findIndex((p) => p.id === b.partId));
  return {
    title: text(work, 'work-title') || text(root, 'movement-title'),
    composer: text(composer),
    rights: text(identification, 'rights'),
    parts,
    measures,
    events,
    tempoMap: tempos,
    warnings: warnings.list(),
    ...(chords.length ? { chords } : {}),
  };
}

