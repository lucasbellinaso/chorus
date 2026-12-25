// Compact score text for links ("s3"): the same music as the MusicXML, in a
// short line-based notation that the app turns back into MusicXML when the
// link opens. It keeps what Chorus plays and draws: parts, clefs, keys,
// times, tempo, notes, rests, chords, voices and staves, durations, types,
// dots, ties, tuplets, beams, stems, accidentals, grace notes, fermatas,
// articulations, slurs, lyrics, dynamics, hairpins, words, rehearsal marks,
// barlines, repeats and endings. Anything else in a score makes the encoder
// give up (CompactUnsupported), and the link is made in the MusicXML format
// instead, so nothing is ever lost on the way.
//
// Layout of the text, one item per line:
//   W<work title>  M<movement title>  C<creator type>|<name>  R<rights>
//   P<part id>|<name>|<abbreviation>|<MIDI program>     (score-part)
//   G<type>|<number>|<symbol>                            (part-group)
//   =<part id>                                           (start of a part)
//   [<number>][*]:<item> <item> ...                      (one measure)
// A measure's number is written only when it is not the previous one plus
// one; * marks an implicit (pickup) measure. Items are separated by spaces
// and hold comma-separated fields; text is escaped with %XX.

export class CompactUnsupported extends Error {
  constructor(what: string) {
    super(`not in compact links: ${what}`);
    this.name = 'CompactUnsupported';
  }
}

const unsupported = (what: string): never => {
  throw new CompactUnsupported(what);
};

/** Escapes what would break an item: %, spaces, separators, quotes, &. */
export function escapeText(text: string): string {
  return text.replace(/[%\s|,:"&\\]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
}
const hex = (c: string) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`;
/** Header lines (titles, names) only escape what splits them: spaces stay. */
export function escapeHead(text: string): string {
  return text.replace(/[%\r\n|]|^[\^-]$|^\^/g, hex);
}
export function unescapeText(text: string): string {
  return text.replace(/%([0-9A-F]{2})/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
}

const xmlText = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const xmlAttr = (text: string) => xmlText(text).replace(/"/g, '&quot;');

const TYPES: Record<string, string> = {
  maxima: 'M', long: 'L', breve: 'B', whole: 'w', half: 'h', quarter: 'q', eighth: 'e',
  '16th': 's', '32nd': 't', '64th': 'x', '128th': 'y', '256th': 'Y',
};
const TYPE_NAMES = Object.fromEntries(Object.entries(TYPES).map(([k, v]) => [v, k]));
const ALTERS: Record<string, string> = { '1': '#', '-1': 'b', '2': 'x', '-2': 'B' };
const ALTER_VALUES = Object.fromEntries(Object.entries(ALTERS).map(([k, v]) => [v, k]));
const ACCIDENTALS: Record<string, string> = { sharp: '#', flat: 'b', natural: 'n', 'double-sharp': 'x', 'flat-flat': 'B', 'sharp-sharp': 'X' };
const ACCIDENTAL_NAMES = Object.fromEntries(Object.entries(ACCIDENTALS).map(([k, v]) => [v, k]));
const BEAMS: Record<string, string> = { begin: '[', continue: '=', end: ']', 'forward hook': '>', 'backward hook': '<' };
const BEAM_NAMES = Object.fromEntries(Object.entries(BEAMS).map(([k, v]) => [v, k]));
const SYLLABIC: Record<string, string> = { single: 's', begin: 'b', middle: 'm', end: 'e' };
const SYLLABIC_NAMES = Object.fromEntries(Object.entries(SYLLABIC).map(([k, v]) => [v, k]));
const ARTICULATIONS: Record<string, string> = {
  accent: '>', staccato: '.', tenuto: '-', staccatissimo: "'", 'strong-accent': '^', 'detached-legato': '_',
  spiccato: 'i', 'breath-mark': 'b', caesura: 'c', stress: 's', unstress: 'u',
};
const ARTICULATION_NAMES = Object.fromEntries(Object.entries(ARTICULATIONS).map(([k, v]) => [v, k]));
const DYNAMICS = new Set(['p', 'pp', 'ppp', 'pppp', 'ppppp', 'pppppp', 'f', 'ff', 'fff', 'ffff', 'fffff', 'ffffff', 'mp', 'mf', 'sf', 'sfp', 'sfpp', 'fp', 'rf', 'rfz', 'sfz', 'sffz', 'fz', 'n', 'pf', 'sfzp']);
const NUMBER = /^-?\d+(\.\d+)?$/;
const INT = /^\d+$/;

function children(el: Element): Element[] {
  return Array.from(el.children);
}
function only(el: Element, allowed: string[], where: string): void {
  for (const attr of Array.from(el.attributes)) if (!allowed.includes(attr.name)) unsupported(`${where} @${attr.name}`);
}
function text(el: Element | undefined | null): string {
  return (el?.textContent ?? '').trim();
}
function numberText(el: Element | undefined | null, where: string): string {
  const value = text(el);
  if (!NUMBER.test(value)) unsupported(`${where} "${value}"`);
  return value;
}

// ---- Encoding ---------------------------------------------------------------

/** What the encoder knows while it walks one part. */
interface PartContext {
  scale: number; // every duration and the divisions are divided by this
  divisions: number;
  lastDuration: string;
  staff: string; // '' when the last note had no staff element
  voice: string; // '-' when the last note had no voice element
  lyrics: Map<string, string[]>; // verse -> syllables, in note order
  lastHyphen: Map<string, boolean>;
  lastPitch: number | null; // staff position of the note before (octave * 7 + step)
  autoLyric: boolean; // a sung note has verse 1 unless marked
  fifths: number | null; // key signature
  alters: Map<number, string>; // accidentals so far in the measure, by staff position
  rootTies: string; // tie fields of the chord's first note
  pos: number; // time since the measure's start
  layer: number; // how many backups so far in the measure
  layers: Layer[]; // voice and staff each layer ended with, in the measure before
}
let ctx: PartContext;

const STEPS = 'CDEFGAB';
// Pitches are written as a step up or down from the note before: a letter
// from a (seven steps down) through h (the same step) to o (seven up), then
// the alteration. Leaps wider than an octave are written in full (C#4).
const RELATIVE_ALTERS: Record<string, string> = { '': '', '#': '#', b: '@', x: '$', B: '!', n: '=' };
const RELATIVE_ALTER_CODES = Object.fromEntries(Object.entries(RELATIVE_ALTERS).map(([k, v]) => [v, k]));
function pitchToken(step: string, alter: string, octave: string, last: number | null): { token: string; index: number } {
  const index = Number(octave) * 7 + STEPS.indexOf(step);
  if (last !== null && Math.abs(index - last) <= 7) return { token: `${String.fromCharCode(104 + index - last)}${RELATIVE_ALTERS[alter]}`, index };
  return { token: `${step}${alter}${octave}`, index };
}

/**
 * An accidental is written only when it differs from what the key signature
 * and the earlier notes of the measure at the same staff position give; "n"
 * (absolute) or "=" (relative) marks a natural that the key or the measure
 * would otherwise sharpen or flatten.
 */
function keyAlter(step: string, fifths: number | null): string {
  if (!fifths) return '';
  return fifths > 0 ? ('FCGDAEB'.slice(0, fifths).includes(step) ? '#' : '') : 'BEADGCF'.slice(0, -fifths).includes(step) ? 'b' : '';
}
const TIE_FIELDS = new Set(['t', 'T', 'k', 'K', 'y', 'Y']);
interface Layer {
  voice: string;
  staff: string;
}

function gcd(a: number, b: number): number {
  while (b) [a, b] = [b, a % b];
  return a;
}

/** Note values from a duration, when the type and dots say no more than it. */
export function typeFor(duration: number, divisions: number): { type: string; dots: number } | null {
  const quarters = duration / divisions;
  const base: Array<[string, number]> = [['M', 32], ['L', 16], ['B', 8], ['w', 4], ['h', 2], ['q', 1], ['e', 0.5], ['s', 0.25], ['t', 0.125], ['x', 0.0625], ['y', 0.03125]];
  for (const [code, value] of base) {
    for (let dots = 0; dots <= 3; dots++) {
      const total = value * (2 - 1 / 2 ** dots);
      if (Math.abs(total - quarters) < 1e-9) return { type: code, dots };
    }
  }
  return null;
}

/** Turns minified MusicXML (score-partwise) into compact text. */
export function toCompact(xml: string): string {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) unsupported('xml');
  const root = doc.documentElement;
  if (root.localName !== 'score-partwise') unsupported(root.localName);
  only(root, ['version'], 'score');
  const lines: string[] = [];
  let partCount = 0;
  // Part ids only tie parts to their names: the text uses the parts' order.
  partIds = new Set(Array.from(root.querySelectorAll(':scope > part-list > score-part')).map((p) => p.getAttribute('id') ?? ''));
  const order = Array.from(root.querySelectorAll(':scope > part')).map((p) => p.getAttribute('id') ?? '');
  if (order.join('\n') !== [...partIds].join('\n')) unsupported('parts in another order than the part list');
  for (const el of children(root)) {
    switch (el.localName) {
      case 'work':
        for (const c of children(el)) {
          if (c.localName !== 'work-title') unsupported(`work/${c.localName}`);
          lines.push(`W${escapeHead(text(c))}`);
        }
        break;
      case 'movement-title':
        // The movement title is often the work title again: "M^".
        lines.push(text(el) === workTitle(root) ? 'M^' : `M${escapeHead(text(el))}`);
        break;
      case 'movement-number':
        break; // not shown
      case 'identification':
        for (const c of children(el)) {
          if (c.localName === 'creator') {
            only(c, ['type'], 'creator');
            lines.push(`C${escapeHead(c.getAttribute('type') ?? '')}|${escapeHead(text(c))}`);
          } else if (c.localName === 'rights') lines.push(`R${escapeHead(text(c))}`);
          else unsupported(`identification/${c.localName}`);
        }
        break;
      case 'part-list':
        for (const c of children(el)) lines.push(c.localName === 'score-part' ? scorePart(c, ++partCount) : c.localName === 'part-group' ? partGroup(c) : unsupported(`part-list/${c.localName}`));
        break;
      case 'part':
        only(el, ['id'], 'part');
        if (!partIds.has(el.getAttribute('id') ?? '')) unsupported('part without score-part');
        lines.push(...part(el));
        break;
      default:
        unsupported(el.localName);
    }
  }
  return lines.join('\n');
}

let partIds = new Set<string>();

function scorePart(el: Element, index: number): string {
  only(el, ['id'], 'score-part');
  let name = '';
  let abbreviation = '';
  let program = '';
  let hasAbbreviation = false;
  for (const c of children(el)) {
    if (c.localName === 'part-name') name = text(c);
    else if (c.localName === 'part-abbreviation') {
      abbreviation = text(c);
      hasAbbreviation = true;
    } else if (c.localName === 'midi-instrument') {
      for (const m of children(c)) {
        if (m.localName !== 'midi-program') unsupported(`midi-instrument/${m.localName}`);
        program = numberText(m, 'midi-program');
      }
    } else if (c.localName !== 'group') unsupported(`score-part/${c.localName}`);
  }
  // Short ids stay; long generated ones become P1, P2... in the parts' order.
  const id = el.getAttribute('id') ?? '';
  const kept = id.length <= 6 && id !== `P${index}` ? escapeHead(id) : '';
  return `P${kept}|${escapeHead(name)}|${hasAbbreviation ? escapeHead(abbreviation) : '-'}|${program}`;
}

function workTitle(root: Element): string | null {
  const title = root.querySelector(':scope > work > work-title');
  return title ? text(title) : null;
}

function partGroup(el: Element): string {
  only(el, ['type', 'number'], 'part-group');
  let symbol = '';
  let barline = '';
  for (const c of children(el)) {
    if (c.localName === 'group-symbol') symbol = text(c);
    else if (c.localName === 'group-barline') barline = text(c);
    else if (c.localName !== 'group-name' && c.localName !== 'group-abbreviation') unsupported(`part-group/${c.localName}`);
  }
  return `G${escapeHead(el.getAttribute('type') ?? '')}|${escapeHead(el.getAttribute('number') ?? '1')}|${escapeHead(symbol)}|${escapeHead(barline)}`;
}

/**
 * A part, after its "=" line. In a sung part most notes carry one syllable,
 * so a part may start with '="': then every sung note (pitched, not a chord
 * note, a grace note or the end of a tie) has a verse-1 syllable unless it is
 * marked "'". The shorter of the two ways is kept.
 */
function part(el: Element): string[] {
  const marked = partBody(el, false);
  const auto = partBody(el, true);
  return auto.join('\n').length < marked.join('\n').length ? ['="', ...auto] : ['=', ...marked];
}

function partBody(el: Element, autoLyric: boolean): string[] {
  const lines: string[] = [];
  // Divide every duration by their common factor: 40320 becomes 4.
  let scale = 0;
  for (const d of Array.from(el.querySelectorAll('duration, divisions'))) {
    const value = Number(text(d));
    if (!Number.isInteger(value) || value < 0) unsupported('duration');
    scale = gcd(scale, value);
  }
  ctx = { scale: scale || 1, divisions: 1, lastDuration: '', staff: '', voice: '1', lyrics: new Map(), lastHyphen: new Map(), lastPitch: null, autoLyric,
    fifths: null, alters: new Map(), rootTies: '', pos: 0, layer: 0, layers: [] };
  let previous = Number.NaN;
  for (const measure of children(el)) {
    if (measure.localName !== 'measure') unsupported(`part/${measure.localName}`);
    only(measure, ['number', 'implicit'], 'measure');
    const number = measure.getAttribute('number') ?? '';
    const implicit = measure.getAttribute('implicit') === 'yes';
    const numeric = INT.test(number) ? Number(number) : Number.NaN;
    const head = (numeric === previous + 1 ? '' : escapeText(number)) + (implicit ? '*' : '');
    previous = numeric;
    // Each layer (the music after each backup) starts with the voice and
    // staff it ended with in the measure before.
    ctx.pos = 0;
    ctx.layer = 0;
    ctx.alters = new Map();
    ctx.voice = ctx.layers[0]?.voice ?? '1';
    ctx.staff = ctx.layers[0]?.staff ?? '';
    lines.push(`${head}:${children(measure).map(measureItem).join(' ')}`);
    ctx.layers[ctx.layer] = { voice: ctx.voice, staff: ctx.staff };
  }
  // Lyrics after the notes, one line per verse, a syllable per marked note.
  for (const [verse, syllables] of ctx.lyrics) lines.push(`"${escapeText(verse)}:${syllables.join(' ')}`);
  return lines;
}

const scaled = (value: string) => String(Number(value) / ctx.scale);

function measureItem(el: Element): string {
  switch (el.localName) {
    case 'note':
      return note(el);
    case 'backup': {
      const duration = scaled(numberText(el.querySelector(':scope > duration'), 'backup'));
      // Back to the measure's start: "-" alone.
      const token = Number(duration) === ctx.pos ? '-' : `-${duration}`;
      ctx.pos -= Number(duration);
      ctx.layers[ctx.layer] = { voice: ctx.voice, staff: ctx.staff };
      ctx.layer++;
      ctx.voice = ctx.layers[ctx.layer]?.voice ?? '1';
      ctx.staff = ctx.layers[ctx.layer]?.staff ?? '';
      return token;
    }
    case 'forward': {
      const length = scaled(numberText(el.querySelector(':scope > duration'), 'forward'));
      ctx.pos += Number(length);
      const fields = [`+${length}`];
      for (const c of children(el)) {
        if (c.localName === 'voice') fields.push(`v${escapeText(text(c))}`);
        else if (c.localName === 'staff') fields.push(`s${numberText(c, 'staff')}`);
        else if (c.localName !== 'duration') unsupported(`forward/${c.localName}`);
      }
      return fields.join(',');
    }
    case 'attributes':
      return attributes(el);
    case 'direction':
      return direction(el);
    case 'sound':
      return `Q${sound(el)}`;
    case 'harmony':
      return harmony(el);
    case 'barline':
      return barline(el);
    default:
      return unsupported(`measure/${el.localName}`);
  }
}

function note(el: Element): string {
  only(el, ['print-object', 'print-spacing', 'dynamics'], 'note');
  let isChord = false;
  let grace = '';
  let pitch = '';
  let duration = '';
  let type: string | null = null;
  let cue = false;
  let dots = 0;
  let timeModified = false;
  const ties: string[] = [];
  const fields: string[] = [];
  const notationFields: string[] = [];
  const lyricVerses: string[] = [];
  let voice = '1'; // no voice element reads as voice 1
  let staff = '';
  for (const c of children(el)) {
    switch (c.localName) {
      case 'grace':
        only(c, ['slash'], 'grace');
        grace = c.getAttribute('slash') === 'yes' ? '~/' : '~';
        break;
      case 'chord':
        isChord = true;
        break;
      case 'pitch': {
        let step = '';
        let alter = '';
        let octave = '';
        for (const p of children(c)) {
          if (p.localName === 'step') step = text(p);
          else if (p.localName === 'octave') octave = text(p);
          else if (p.localName === 'alter') {
            const value = text(p);
            if (value === '0' || value === '') continue;
            alter = ALTERS[String(Number(value))] ?? unsupported(`alter ${value}`);
          } else unsupported(`pitch/${p.localName}`);
        }
        if (!/^[A-G]$/.test(step) || !/^\d$/.test(octave)) unsupported(`pitch ${step}${octave}`);
        // The accidental only when the key and the measure do not give it.
        const index = Number(octave) * 7 + STEPS.indexOf(step);
        const implied = ctx.alters.get(index) ?? keyAlter(step, ctx.fifths);
        const written = alter === implied ? '' : alter || 'n';
        ctx.alters.set(index, alter);
        const relative = pitchToken(step, written, octave, ctx.lastPitch);
        pitch = relative.token;
        ctx.lastPitch = relative.index;
        break;
      }
      case 'rest':
        only(c, ['measure'], 'rest');
        pitch = c.getAttribute('measure') === 'yes' ? 'Z' : 'z';
        break; // display-step/octave: where a rest sits, Chorus places it itself
      case 'unpitched':
        return unsupported('unpitched');
      case 'duration':
        duration = scaled(numberText(c, 'duration'));
        break;
      case 'tie':
        only(c, ['type'], 'tie');
        ties.push(c.getAttribute('type') === 'stop' ? 'T' : 't');
        break;
      case 'voice':
        voice = text(c);
        break;
      case 'type':
        only(c, ['size'], 'type');
        type = TYPES[text(c)] ?? unsupported(`type ${text(c)}`);
        cue = c.getAttribute('size') === 'cue';
        break;
      case 'dot':
        dots++;
        break;
      case 'accidental':
        only(c, ['parentheses', 'cautionary', 'editorial'], 'accidental');
        // Which accidentals to print follows from the key and the measure,
        // and the notation engine works that out; only bracketed ones stay.
        if (c.getAttribute('parentheses') === 'yes' || c.getAttribute('cautionary') === 'yes') fields.push(`!${ACCIDENTALS[text(c)] ?? unsupported(`accidental ${text(c)}`)}?`);
        else if (!ACCIDENTALS[text(c)]) unsupported(`accidental ${text(c)}`);
        break;
      case 'time-modification': {
        timeModified = true;
        const get = (name: string) => c.querySelector(`:scope > ${name}`);
        for (const t of children(c)) if (!['actual-notes', 'normal-notes', 'normal-type', 'normal-dot'].includes(t.localName)) unsupported(`time-modification/${t.localName}`);
        const normalType = text(get('normal-type'));
        const normalDots = c.querySelectorAll(':scope > normal-dot').length;
        fields.push(`{${numberText(get('actual-notes'), 'actual-notes')}/${numberText(get('normal-notes'), 'normal-notes')}${normalType ? (TYPES[normalType] ?? unsupported(`normal-type ${normalType}`)) : ''}${'.'.repeat(normalDots)}`);
        break;
      }
      case 'stem': {
        // Up or down follows from the voice and the pitch, worked out when drawn.
        const value = text(c);
        if (value === 'none') fields.push('n');
        else if (value !== 'up' && value !== 'down' && value !== 'double') unsupported(`stem ${value}`);
        break;
      }
      case 'notehead':
        only(c, ['parentheses', 'filled'], 'notehead');
        fields.push(`h${escapeText(text(c))}${c.getAttribute('filled') === 'yes' ? '+' : c.getAttribute('filled') === 'no' ? '-' : ''}`);
        break;
      case 'staff':
        staff = numberText(c, 'staff');
        break;
      case 'beam':
        break; // collected below, in number order
      case 'notations':
        notationFields.push(...notations(c));
        break;
      case 'lyric':
        lyricVerses.push(lyric(c));
        break;
      default:
        unsupported(`note/${c.localName}`);
    }
  }
  if (!pitch) unsupported('note without pitch or rest');
  // A tie and its drawn arc together are one mark.
  const tied = notationFields.filter((f) => f === 'y' || f === 'Y');
  const tieStart = ties.includes('t') && tied.includes('y');
  const tieStop = ties.includes('T') && tied.includes('Y');
  const tieFields: string[] = [];
  if (tieStop) tieFields.push('T');
  if (tieStart) tieFields.push('t');
  for (const t of ties) if (!(t === 't' && tieStart) && !(t === 'T' && tieStop)) tieFields.push(t === 't' ? 'k' : 'K');
  for (const f of notationFields) if (!(f === 'y' && tieStart) && !(f === 'Y' && tieStop)) tieFields.push(f);
  // Type and dots only when the duration does not already say them.
  const derived = duration && !grace && !timeModified ? typeFor(Number(duration), ctx.divisions) : null;
  const typeFields: string[] = [];
  if (pitch === 'Z' && type === null && dots === 0) {
    /* a whole-measure rest needs no type */
  } else if (derived && type === derived.type && dots === derived.dots && !cue) {
    /* the duration says it */
  } else if (type === null) typeFields.push('/-', ...Array(dots).fill('.'));
  else typeFields.push(`/${type}${cue ? 'c' : ''}`, ...Array(dots).fill('.'));
  // Beams are left out: the notation engine groups the notes by the beat.
  // Voice and staff are written when they change within the measure.
  if (voice !== ctx.voice) fields.push(`v${voice === '-' ? '-' : escapeText(voice)}`);
  ctx.voice = voice;
  if (staff !== ctx.staff) fields.push(`s${staff || '-'}`);
  ctx.staff = staff;
  if (el.getAttribute('print-object') === 'no') fields.push('P');
  const dynamics = el.getAttribute('dynamics');
  if (dynamics !== null) {
    if (!NUMBER.test(dynamics)) unsupported('note dynamics');
    fields.push(`V${dynamics}`);
  }
  const verseOne = lyricVerses.length === 1 && lyricVerses[0] === '1';
  const explicit = verseOne ? '"' : `"${lyricVerses.map(escapeText).join(';')}`;
  const sung = !isChord && !grace && pitch !== 'z' && pitch !== 'Z' && !tieFields.some((f) => f === 'T' || f === 'K' || f === 'Y');
  if (ctx.autoLyric && sung) {
    if (!lyricVerses.length) fields.push("'");
    else if (!verseOne) fields.push(explicit);
  } else if (lyricVerses.length) fields.push(explicit);
  // The duration is written when it differs from the note before.
  let written = duration;
  if (duration && duration === ctx.lastDuration) written = '';
  else if (!duration) written = grace ? '' : '?';
  if (duration) ctx.lastDuration = duration;
  const core = `${isChord ? '^' : ''}${grace}${pitch}${written}`;
  if (!isChord && !grace && duration) ctx.pos += Number(duration);
  // A chord's notes take the ties of its first note unless they differ.
  let tieOut = tieFields;
  if (!isChord) ctx.rootTies = tieFields.join(',');
  else if (tieFields.join(',') === ctx.rootTies) tieOut = [];
  else if (tieFields.length === 0) tieOut = ['0'];
  return [core, ...typeFields, ...tieOut, ...fields].join(',');
}

function notations(el: Element): string[] {
  only(el, [], 'notations');
  const fields: string[] = [];
  for (const c of children(el)) {
    switch (c.localName) {
      case 'tied':
        only(c, ['type'], 'tied');
        fields.push(c.getAttribute('type') === 'stop' ? 'Y' : c.getAttribute('type') === 'start' ? 'y' : unsupported(`tied ${c.getAttribute('type')}`));
        break;
      case 'slur':
        only(c, ['type', 'number', 'placement'], 'slur');
        fields.push(`L${(c.getAttribute('type') ?? 'start')[0]}${c.getAttribute('number') ?? '1'}${placement(c)}`);
        break;
      case 'tuplet':
        only(c, ['type', 'number', 'bracket', 'placement', 'show-number'], 'tuplet');
        fields.push(`${c.getAttribute('type') === 'stop' ? ')' : '('}${c.getAttribute('number') ?? '1'}${c.getAttribute('bracket') === 'yes' ? 'B' : c.getAttribute('bracket') === 'no' ? 'N' : ''}${placement(c)}${c.getAttribute('show-number') === 'none' ? '0' : ''}`);
        break; // tuplet-actual and tuplet-normal only restate what the number shows
      case 'fermata':
        only(c, ['type'], 'fermata');
        fields.push(c.getAttribute('type') === 'inverted' ? 'Fi' : 'F');
        break;
      case 'articulations': {
        let codes = '';
        for (const a of children(c)) {
          only(a, ['placement'], 'articulation');
          codes += ARTICULATIONS[a.localName] ?? unsupported(`articulation ${a.localName}`);
        }
        fields.push(`a${codes}`);
        break;
      }
      case 'arpeggiate':
        fields.push('r');
        break;
      default:
        unsupported(`notations/${c.localName}`);
    }
  }
  return fields;
}

function placement(el: Element): string {
  const value = el.getAttribute('placement');
  return value === 'above' ? 'a' : value === 'below' ? 'w' : '';
}

function lyric(el: Element): string {
  only(el, ['number', 'name', 'placement'], 'lyric');
  const verse = el.getAttribute('number') ?? '1';
  let syllabic = '';
  let words = '';
  let extend = false;
  for (const c of children(el)) {
    if (c.localName === 'syllabic') syllabic = text(c);
    else if (c.localName === 'text') words = c.textContent ?? '';
    else if (c.localName === 'extend') extend = true;
    else unsupported(`lyric/${c.localName}`);
  }
  // Like lyrics under a staff: "a- ve" for a word over two notes. Begin,
  // middle, end and single follow from the hyphens; anything else is spelled.
  const before = ctx.lastHyphen.get(verse) ?? false;
  const hyphen = syllabic === 'begin' || syllabic === 'middle';
  const expected = before ? (hyphen ? 'middle' : 'end') : hyphen ? 'begin' : 'single';
  let token = escapeLyric(words);
  if (syllabic !== expected) token = `${SYLLABIC[syllabic] ?? '0'}^${token}`;
  if (hyphen) token += '-';
  if (extend) token += '_';
  ctx.lastHyphen.set(verse, hyphen);
  const list = ctx.lyrics.get(verse) ?? [];
  list.push(token || '%00');
  ctx.lyrics.set(verse, list);
  return verse;
}

/** Lyric text also escapes the marks that join syllables. */
const escapeLyric = (words: string) => words.replace(/[%\s\-_^;]/g, hex);

// Chord symbols: "&" then the root (C, F#, Bb; "-" for none) and fields:
// k kind (left out for major), t the kind's printed text, y/Y use-symbols,
// b bass, d<type><value>:<alter> degrees (a add, l alter, s subtract),
// o offset, s staff, P placement, f print-frame, ! not printed.
const KIND_CODES: Record<string, string> = {
  minor: 'm', dominant: '7', 'major-seventh': 'M7', 'minor-seventh': 'm7', diminished: 'd', 'diminished-seventh': 'd7',
  'half-diminished': 'h', augmented: 'a', 'suspended-fourth': 's4', 'suspended-second': 's2', 'major-sixth': '6',
  'minor-sixth': 'm6', 'dominant-ninth': '9', 'major-ninth': 'M9', 'minor-ninth': 'm9', power: '5', none: 'N',
};
const KIND_NAMES = Object.fromEntries(Object.entries(KIND_CODES).map(([k, v]) => [v, k]));
const CHORD_ALTERS: Record<string, string> = { '0': '', '1': '#', '-1': 'b', '2': 'x', '-2': 'B' };
const CHORD_ALTER_VALUES = Object.fromEntries(Object.entries(CHORD_ALTERS).map(([k, v]) => [v, k]));
const DEGREE_TYPES: Record<string, string> = { add: 'a', alter: 'l', subtract: 's' };
const DEGREE_NAMES = Object.fromEntries(Object.entries(DEGREE_TYPES).map(([k, v]) => [v, k]));

function chordNote(el: Element | null, prefix: string): string {
  if (!el) return '';
  only(el, [], prefix);
  let step = '';
  let alter = '0';
  for (const c of children(el)) {
    only(c, [], `${prefix}/${c.localName}`);
    if (c.localName === `${prefix}-step`) step = text(c);
    else if (c.localName === `${prefix}-alter`) alter = String(Number(text(c)));
    else unsupported(`${prefix}/${c.localName}`);
  }
  if (!/^[A-G]$/.test(step) || CHORD_ALTERS[alter] === undefined) unsupported(`${prefix} ${step}${alter}`);
  return step + CHORD_ALTERS[alter];
}

function harmony(el: Element): string {
  only(el, ['print-frame', 'placement', 'print-object'], 'harmony');
  let root = '-';
  const fields: string[] = [];
  let kindSeen = false;
  for (const c of children(el)) {
    switch (c.localName) {
      case 'root':
        root = chordNote(c, 'root');
        break;
      case 'kind': {
        only(c, ['text', 'use-symbols'], 'kind');
        kindSeen = true;
        const kind = text(c);
        if (kind !== 'major') fields.push(`k${KIND_CODES[kind] ?? escapeText(kind)}`);
        const printed = c.getAttribute('text');
        if (printed !== null) fields.push(`t${escapeText(printed)}`);
        const symbols = c.getAttribute('use-symbols');
        if (symbols !== null) fields.push(symbols === 'yes' ? 'y' : 'Y');
        break;
      }
      case 'bass':
        fields.push(`b${chordNote(c, 'bass')}`);
        break;
      case 'degree': {
        only(c, [], 'degree');
        const value = text(c.querySelector(':scope > degree-value'));
        const alter = String(Number(text(c.querySelector(':scope > degree-alter')) || '0'));
        const type = DEGREE_TYPES[text(c.querySelector(':scope > degree-type'))];
        for (const d of children(c)) {
          only(d, [], `degree/${d.localName}`);
          if (!['degree-value', 'degree-alter', 'degree-type'].includes(d.localName)) unsupported(`degree/${d.localName}`);
        }
        if (!INT.test(value) || !type || !/^-?\d+$/.test(alter) || children(c).length !== 3) unsupported('degree');
        fields.push(`d${type}${value}:${alter}`);
        break;
      }
      case 'offset': {
        only(c, [], 'offset');
        const value = Number(numberText(c, 'offset')) / ctx.scale;
        if (!Number.isInteger(value)) unsupported('harmony offset');
        fields.push(`o${value}`);
        break;
      }
      case 'staff':
        fields.push(`s${numberText(c, 'staff')}`);
        break;
      default:
        unsupported(`harmony/${c.localName}`);
    }
  }
  if (!kindSeen) unsupported('harmony without kind');
  const placement = el.getAttribute('placement');
  if (placement) fields.push(`P${placement === 'above' ? 'a' : placement === 'below' ? 'w' : unsupported('placement')}`);
  const frame = el.getAttribute('print-frame');
  if (frame) fields.push(`f${frame === 'yes' ? 'y' : 'n'}`);
  if (el.getAttribute('print-object') === 'no') fields.push('!');
  else if (el.getAttribute('print-object') !== null) unsupported('harmony print-object');
  return ['&' + root, ...fields].join(',');
}

function attributes(el: Element): string {
  const fields: string[] = [];
  for (const c of children(el)) {
    switch (c.localName) {
      case 'divisions':
        ctx.divisions = Number(numberText(c, 'divisions')) / ctx.scale;
        fields.push(`d${ctx.divisions}`);
        break;
      case 'key': {
        only(c, ['number'], 'key');
        let key = `k${c.getAttribute('number') ? `${c.getAttribute('number')}:` : ''}`;
        for (const k of children(c)) {
          if (k.localName === 'fifths') {
            key += numberText(k, 'fifths');
            ctx.fifths = Number(text(k));
          }
          else if (k.localName === 'mode') key += `m${escapeText(text(k))}`;
          else unsupported(`key/${k.localName}`);
        }
        fields.push(key);
        break;
      }
      case 'time': {
        only(c, ['symbol', 'print-object'], 'time');
        const beats = c.querySelector(':scope > beats');
        const type = c.querySelector(':scope > beat-type');
        for (const t of children(c)) if (t.localName !== 'beats' && t.localName !== 'beat-type') unsupported(`time/${t.localName}`);
        if (c.querySelectorAll(':scope > beats').length !== 1) unsupported('compound time');
        const symbol = c.getAttribute('symbol');
        fields.push(`t${escapeText(text(beats))}/${numberText(type, 'beat-type')}${symbol ? `~${escapeText(symbol)}` : ''}${c.getAttribute('print-object') === 'no' ? '!' : ''}`);
        break;
      }
      case 'staves':
        fields.push(`S${numberText(c, 'staves')}`);
        break;
      case 'clef': {
        only(c, ['number'], 'clef');
        let clef = `c${c.getAttribute('number') ? `${c.getAttribute('number')}:` : ''}`;
        for (const k of children(c)) {
          if (k.localName === 'sign') clef += escapeText(text(k));
          else if (k.localName === 'line') clef += `;${numberText(k, 'line')}`;
          else if (k.localName === 'clef-octave-change') clef += `o${numberText(k, 'clef-octave-change')}`;
          else unsupported(`clef/${k.localName}`);
        }
        fields.push(clef);
        break;
      }
      case 'transpose': {
        only(c, ['number'], 'transpose');
        const get = (name: string) => c.querySelector(`:scope > ${name}`);
        for (const t of children(c)) if (!['diatonic', 'chromatic', 'octave-change'].includes(t.localName)) unsupported(`transpose/${t.localName}`);
        const octave = get('octave-change');
        fields.push(`x${get('diatonic') ? numberText(get('diatonic'), 'diatonic') : ''}/${numberText(get('chromatic'), 'chromatic')}${octave ? `/${numberText(octave, 'octave-change')}` : ''}`);
        break;
      }
      default:
        unsupported(`attributes/${c.localName}`);
    }
  }
  return `@${fields.join(',')}`;
}

function direction(el: Element): string {
  only(el, ['placement', 'directive'], 'direction');
  const fields: string[] = [];
  const where = placement(el);
  if (where) fields.push(`p${where}`);
  for (const c of children(el)) {
    if (c.localName === 'staff') fields.push(`s${numberText(c, 'staff')}`);
    else if (c.localName === 'sound') fields.push(`Q${sound(c)}`);
    else if (c.localName === 'voice') fields.push(`v${escapeText(text(c))}`);
    else if (c.localName === 'direction-type') {
      const items = children(c);
      fields.push(`|${items.map(directionType).join('|')}`);
    } else unsupported(`direction/${c.localName}`);
  }
  return `%${fields.join(',')}`;
}

function directionType(el: Element): string {
  switch (el.localName) {
    case 'dynamics': {
      only(el, ['placement'], 'dynamics');
      const marks = children(el).map((d) => (DYNAMICS.has(d.localName) ? d.localName : unsupported(`dynamics ${d.localName}`)));
      return `!${marks.join('+')}`;
    }
    case 'words':
      only(el, ['xml:lang', 'xml:space'], 'words');
      return `w${escapeText(el.textContent ?? '')}`;
    case 'rehearsal':
      return `r${escapeText(text(el))}`;
    case 'wedge': {
      only(el, ['type', 'number', 'spread', 'niente'], 'wedge');
      const type = el.getAttribute('type') ?? '';
      const code = type === 'crescendo' ? 'c' : type === 'diminuendo' ? 'd' : type === 'stop' ? 's' : type === 'continue' ? 'k' : unsupported(`wedge ${type}`);
      return `<${code}${el.getAttribute('number') ?? ''}`;
    }
    case 'metronome': {
      only(el, ['parentheses'], 'metronome');
      const parts = children(el);
      if (parts.length < 2 || parts[0]!.localName !== 'beat-unit') unsupported('metronome');
      let unit = TYPES[text(parts[0])] ?? unsupported(`beat-unit ${text(parts[0])}`);
      let i = 1;
      while (parts[i]?.localName === 'beat-unit-dot') {
        unit += '.';
        i++;
      }
      if (parts[i]?.localName !== 'per-minute' || parts.length !== i + 1) unsupported('metronome');
      return `M${unit}=${escapeText(text(parts[i]))}${el.getAttribute('parentheses') === 'yes' ? '(' : ''}`;
    }
    default:
      return unsupported(`direction-type/${el.localName}`);
  }
}

function sound(el: Element): string {
  only(el, ['tempo', 'dynamics'], 'sound');
  if (el.children.length) unsupported('sound children');
  const tempo = el.getAttribute('tempo');
  const dynamics = el.getAttribute('dynamics');
  if ((tempo && !NUMBER.test(tempo)) || (dynamics && !NUMBER.test(dynamics))) unsupported('sound value');
  return `${tempo ? `T${tempo}` : ''}${dynamics ? `D${dynamics}` : ''}`;
}

function barline(el: Element): string {
  only(el, ['location'], 'barline');
  const location = el.getAttribute('location') ?? 'right';
  const fields = [`$${location === 'left' ? 'l' : location === 'middle' ? 'm' : ''}`];
  for (const c of children(el)) {
    if (c.localName === 'bar-style') fields.push(`y${escapeText(text(c))}`);
    else if (c.localName === 'repeat') {
      only(c, ['direction', 'times'], 'repeat');
      fields.push(`r${c.getAttribute('direction') === 'backward' ? 'b' : 'f'}${c.getAttribute('times') ?? ''}`);
    } else if (c.localName === 'ending') {
      only(c, ['number', 'type'], 'ending');
      fields.push(`e${escapeText(c.getAttribute('number') ?? '')}|${escapeText(c.getAttribute('type') ?? '')}|${escapeText(c.textContent ?? '')}`);
    } else unsupported(`barline/${c.localName}`);
  }
  return fields.join(',');
}

// ---- Decoding ---------------------------------------------------------------

/** What the decoder knows while it reads one part. */
interface ReadContext {
  divisions: number;
  lastDuration: string;
  staff: string;
  voice: string;
  lyrics: Map<string, string[]>;
  lyricAt: Map<string, number>;
  lastHyphen: Map<string, boolean>;
  lastPitch: number | null;
  autoLyric: boolean;
  fifths: number | null;
  alters: Map<number, string>;
  rootTies: string[];
  pos: number;
  layer: number;
  layers: Layer[];
}
let rctx: ReadContext;

/** Turns compact text back into MusicXML. */
export function fromCompact(compact: string): string {
  const out: string[] = ['<score-partwise version="4.0">'];
  const lines = compact.split('\n');
  const head = { work: [] as string[], movement: '', identification: [] as string[], list: [] as string[] };
  let i = 0;
  let parts = 0;
  const ids: string[] = [];
  let workText = '';
  for (; i < lines.length && lines[i] !== '=' && lines[i] !== '="'; i++) {
    const line = lines[i]!;
    const tag = line[0];
    const rest = line.slice(1);
    if (tag === 'W' && !head.work.length) workText = unescapeText(rest);
    if (tag === 'W') head.work.push(`<work-title>${xmlText(unescapeText(rest))}</work-title>`);
    else if (tag === 'M') head.movement = `<movement-title>${xmlText(rest === '^' ? workText : unescapeText(rest))}</movement-title>`;
    else if (tag === 'C') {
      const [type, name] = rest.split('|');
      head.identification.push(`<creator${type ? ` type="${xmlAttr(unescapeText(type))}"` : ''}>${xmlText(unescapeText(name ?? ''))}</creator>`);
    } else if (tag === 'R') head.identification.push(`<rights>${xmlText(unescapeText(rest))}</rights>`);
    else if (tag === 'P') {
      const [shortId, name, abbreviation, program] = rest.split('|');
      parts++;
      const id = shortId ? unescapeText(shortId) : `P${parts}`;
      ids.push(id);
      head.list.push(
        `<score-part id="${xmlAttr(id)}"><part-name>${xmlText(unescapeText(name ?? ''))}</part-name>` +
          (abbreviation === '-' ? '' : `<part-abbreviation>${xmlText(unescapeText(abbreviation ?? ''))}</part-abbreviation>`) +
          (program ? `<midi-instrument id="${xmlAttr(id)}-I1"><midi-program>${program}</midi-program></midi-instrument>` : '') +
          '</score-part>',
      );
    } else if (tag === 'G') {
      const [type, number, symbol, bar] = rest.split('|').map((s) => unescapeText(s));
      head.list.push(`<part-group type="${xmlAttr(type ?? '')}" number="${xmlAttr(number ?? '1')}">${symbol ? `<group-symbol>${xmlText(symbol)}</group-symbol>` : ''}${bar ? `<group-barline>${xmlText(bar)}</group-barline>` : ''}</part-group>`);
    } else if (line) throw new Error(`compact: unknown line ${line.slice(0, 20)}`);
  }
  if (head.work.length) out.push(`<work>${head.work.join('')}</work>`);
  if (head.movement) out.push(head.movement);
  if (head.identification.length) out.push(`<identification>${head.identification.join('')}</identification>`);
  out.push(`<part-list>${head.list.join('')}</part-list>`);
  let part = 0;
  while (i < lines.length) {
    // One part: its measures, then its lyric lines.
    const autoLyric = lines[i] === '="';
    i++;
    const block: string[] = [];
    while (i < lines.length && lines[i] !== '=' && lines[i] !== '="') block.push(lines[i++]!);
    part++;
    rctx = { divisions: 1, lastDuration: '', staff: '', voice: '1', lyrics: new Map(), lyricAt: new Map(), lastHyphen: new Map(), lastPitch: null, autoLyric,
      fifths: null, alters: new Map(), rootTies: [], pos: 0, layer: 0, layers: [] };
    for (const line of block) {
      if (!line.startsWith('"')) continue;
      const colon = line.indexOf(':');
      rctx.lyrics.set(unescapeText(line.slice(1, colon)), line.slice(colon + 1).split(' '));
    }
    out.push(`<part id="${xmlAttr(ids[part - 1] ?? `P${part}`)}">`);
    let previous = 0;
    for (const line of block) {
      if (line.startsWith('"')) continue;
      const colon = line.indexOf(':');
      if (colon < 0) throw new Error('compact: bad measure');
      let label = line.slice(0, colon);
      const implicit = label.endsWith('*');
      if (implicit) label = label.slice(0, -1);
      const number = label ? unescapeText(label) : String(previous + 1);
      previous = Number(number);
      const items = line.slice(colon + 1);
      rctx.pos = 0;
      rctx.layer = 0;
      rctx.alters = new Map();
      rctx.voice = rctx.layers[0]?.voice ?? '1';
      rctx.staff = rctx.layers[0]?.staff ?? '';
      out.push(`<measure number="${xmlAttr(number)}"${implicit ? ' implicit="yes"' : ''}>`);
      for (const item of items ? items.split(' ') : []) out.push(decodeItem(item));
      out.push('</measure>');
      rctx.layers[rctx.layer] = { voice: rctx.voice, staff: rctx.staff };
    }
    out.push('</part>');
  }
  out.push('</score-partwise>');
  return out.join('');
}

function decodeItem(item: string): string {
  const c = item[0];
  if (c === '-') {
    const duration = item.length > 1 ? item.slice(1) : String(rctx.pos);
    rctx.pos -= Number(duration);
    rctx.layers[rctx.layer] = { voice: rctx.voice, staff: rctx.staff };
    rctx.layer++;
    rctx.voice = rctx.layers[rctx.layer]?.voice ?? '1';
    rctx.staff = rctx.layers[rctx.layer]?.staff ?? '';
    return `<backup><duration>${duration}</duration></backup>`;
  }
  if (c === '+') {
    const [first, ...fields] = item.split(',');
    rctx.pos += Number(first!.slice(1));
    let xml = `<forward><duration>${first!.slice(1)}</duration>`;
    for (const f of fields) {
      if (f[0] === 'v') xml += `<voice>${xmlText(unescapeText(f.slice(1)))}</voice>`;
      else if (f[0] === 's') xml += `<staff>${f.slice(1)}</staff>`;
    }
    return `${xml}</forward>`;
  }
  if (c === '@') return decodeAttributes(item.slice(1));
  if (c === '%') return decodeDirection(item.slice(1));
  if (c === '&') return decodeHarmony(item.slice(1));
  if (c === 'Q') return decodeSound(item.slice(1));
  if (c === '$') return decodeBarline(item.slice(1));
  return decodeNote(item);
}

function decodeChordNote(token: string, prefix: string): string {
  const alter = CHORD_ALTER_VALUES[token.slice(1)] ?? '0';
  return `<${prefix}><${prefix}-step>${token[0]}</${prefix}-step>${alter !== '0' ? `<${prefix}-alter>${alter}</${prefix}-alter>` : ''}</${prefix}>`;
}

function decodeHarmony(text: string): string {
  const [root, ...fields] = text.split(',');
  let kind = 'major';
  let printed: string | null = null;
  let symbols = '';
  let bass = '';
  const degrees: string[] = [];
  let offset = '';
  let staff = '';
  const attrs: string[] = [];
  for (const f of fields) {
    const k = f[0];
    const v = f.slice(1);
    if (k === 'k') kind = KIND_NAMES[v] ?? unescapeText(v);
    else if (k === 't') printed = unescapeText(v);
    else if (f === 'y' || f === 'Y') symbols = ` use-symbols="${f === 'y' ? 'yes' : 'no'}"`;
    else if (k === 'b') bass = decodeChordNote(v, 'bass');
    else if (k === 'd') {
      const m = /^([als])(\d+):(-?\d+)$/.exec(v)!;
      degrees.push(`<degree><degree-value>${m[2]}</degree-value><degree-alter>${m[3]}</degree-alter><degree-type>${DEGREE_NAMES[m[1]!]}</degree-type></degree>`);
    } else if (k === 'o') offset = `<offset>${v}</offset>`;
    else if (k === 's') staff = `<staff>${v}</staff>`;
    else if (k === 'P') attrs.push(` placement="${v === 'a' ? 'above' : 'below'}"`);
    else if (k === 'f') attrs.push(` print-frame="${v === 'y' ? 'yes' : 'no'}"`);
    else if (f === '!') attrs.push(' print-object="no"');
  }
  const kindXml = `<kind${printed !== null ? ` text="${xmlAttr(printed)}"` : ''}${symbols}>${xmlText(kind)}</kind>`;
  return `<harmony${attrs.join('')}>${root && root !== '-' ? decodeChordNote(root, 'root') : ''}${kindXml}${bass}${degrees.join('')}${offset}${staff}</harmony>`;
}

function decodeSound(text: string): string {
  const tempo = /T(-?[\d.]+)/.exec(text)?.[1];
  const dynamics = /D(-?[\d.]+)/.exec(text)?.[1];
  return `<sound${tempo ? ` tempo="${tempo}"` : ''}${dynamics ? ` dynamics="${dynamics}"` : ''}/>`;
}

function decodeNote(item: string): string {
  const [core, ...given] = item.split(',');
  const match = /^(\^?)(~\/?)?(?:([A-G])([#bxBn]?)(\d)|([a-o])([#@$!=]?)|([zZ]))(\??)([\d.]*)$/.exec(core!);
  if (!match) throw new Error(`compact: bad note ${core}`);
  const [, chord, grace, absStep, absAlter, absOctave, relStep, relAlter, rest, noDuration, written] = match;
  // A chord's notes take the ties of its first note unless they say otherwise.
  let fields = given;
  if (!chord) rctx.rootTies = fields.filter((f) => TIE_FIELDS.has(f));
  else if (fields.includes('0')) fields = fields.filter((f) => f !== '0');
  else if (!fields.some((f) => TIE_FIELDS.has(f))) fields = [...rctx.rootTies, ...fields];
  let step = absStep;
  let alter = absAlter;
  let octave = absOctave;
  if (relStep) {
    const index = (rctx.lastPitch ?? 0) + relStep.charCodeAt(0) - 104;
    step = STEPS[index % 7];
    octave = String(Math.floor(index / 7));
    alter = RELATIVE_ALTER_CODES[relAlter ?? ''];
  }
  if (step) {
    const index = Number(octave) * 7 + STEPS.indexOf(step);
    rctx.lastPitch = index;
    alter = alter === 'n' ? '' : alter || (rctx.alters.get(index) ?? keyAlter(step, rctx.fifths));
    rctx.alters.set(index, alter ?? '');
  }
  let duration = noDuration || grace ? '' : written || rctx.lastDuration;
  if (written) rctx.lastDuration = written;
  if (noDuration) duration = '';
  if (!chord && !grace && duration) rctx.pos += Number(duration);
  const attrs: string[] = [];
  let type: string | null | undefined;
  let cue = false;
  let dots = 0;
  const ties: string[] = [];
  let accidental = '';
  let timeMod = '';
  let stem = '';
  let notehead = '';
  let beams = '';
  const tied: string[] = [];
  const notations: string[] = [];
  const lyrics: string[] = [];
  let articulations = '';
  let lyricMark = false;
  for (const f of fields) {
    const k = f[0];
    const v = f.slice(1);
    if (k === '/') {
      type = v === '-' ? null : v[0]!;
      cue = v.endsWith('c');
    } else if (f === '.') dots++;
    else if (f === 't') { ties.push('<tie type="start"/>'); tied.push('<tied type="start"/>'); }
    else if (f === 'T') { ties.push('<tie type="stop"/>'); tied.push('<tied type="stop"/>'); }
    else if (f === 'k') ties.push('<tie type="start"/>');
    else if (f === 'K') ties.push('<tie type="stop"/>');
    else if (f === 'y') tied.push('<tied type="start"/>');
    else if (f === 'Y') tied.push('<tied type="stop"/>');
    else if (k === '!') accidental = `<accidental${v.endsWith('?') ? ' parentheses="yes"' : ''}>${ACCIDENTAL_NAMES[v[0]!]}</accidental>`;
    else if (k === '{') {
      const m = /^(\d+)\/(\d+)([A-Za-z]?)(\.*)$/.exec(v)!;
      timeMod = `<time-modification><actual-notes>${m[1]}</actual-notes><normal-notes>${m[2]}</normal-notes>${m[3] ? `<normal-type>${TYPE_NAMES[m[3]]}</normal-type>` : ''}${'<normal-dot/>'.repeat(m[4]!.length)}</time-modification>`;
    } else if (f === 'u') stem = '<stem>up</stem>';
    else if (f === 'd') stem = '<stem>down</stem>';
    else if (f === 'n') stem = '<stem>none</stem>';
    else if (f === 'D') stem = '<stem>double</stem>';
    else if (k === 'h') {
      const filled = v.endsWith('+') ? ' filled="yes"' : v.endsWith('-') ? ' filled="no"' : '';
      notehead = `<notehead${filled}>${xmlText(unescapeText(filled ? v.slice(0, -1) : v))}</notehead>`;
    } else if (k === 's') rctx.staff = v === '-' ? '' : v;
    else if (k === 'b') beams = [...v].map((code, i) => `<beam number="${i + 1}">${BEAM_NAMES[code]}</beam>`).join('');
    else if (k === 'v') rctx.voice = v === '-' ? '-' : unescapeText(v);
    else if (f === 'P') attrs.push(' print-object="no"');
    else if (k === 'V') attrs.push(` dynamics="${v}"`);
    else if (k === 'L') {
      const m = /^([a-z])(\d+)([aw]?)$/.exec(v)!;
      const kind = { s: 'start', t: 'stop', c: 'continue' }[m[1] as 's' | 't' | 'c'] ?? 'start';
      notations.push(`<slur type="${kind}" number="${m[2]}"${m[3] === 'a' ? ' placement="above"' : m[3] === 'w' ? ' placement="below"' : ''}/>`);
    } else if (k === '(' || k === ')') {
      const m = /^(\d+)([BN]?)([aw]?)(0?)$/.exec(v)!;
      notations.push(`<tuplet type="${k === '(' ? 'start' : 'stop'}" number="${m[1]}"${m[2] === 'B' ? ' bracket="yes"' : m[2] === 'N' ? ' bracket="no"' : ''}${m[3] === 'a' ? ' placement="above"' : m[3] === 'w' ? ' placement="below"' : ''}${m[4] ? ' show-number="none"' : ''}/>`);
    } else if (f === 'F') notations.push('<fermata/>');
    else if (f === 'Fi') notations.push('<fermata type="inverted"/>');
    else if (k === 'a') articulations = [...v].map((code) => `<${ARTICULATION_NAMES[code]}/>`).join('');
    else if (f === 'r') notations.push('<arpeggiate/>');
    else if (f === "'") lyricMark = true;
    else if (k === '"') {
      lyricMark = true;
      for (const verse of v ? v.split(';').map(unescapeText) : ['1']) lyrics.push(decodeLyric(verse));
    }
    else throw new Error(`compact: bad note field ${f}`);
  }
  if (articulations) notations.push(`<articulations>${articulations}</articulations>`);
  const sung = !chord && !grace && !rest && !fields.some((f) => f === 'T' || f === 'K' || f === 'Y');
  if (rctx.autoLyric && sung && !lyricMark) lyrics.push(decodeLyric('1'));
  if (type === undefined && duration && !grace && !timeMod && rest !== 'Z') {
    const derived = typeFor(Number(duration), rctx.divisions);
    if (derived) {
      type = derived.type;
      dots = derived.dots;
    }
  }
  const typeXml = type ? `<type${cue ? ' size="cue"' : ''}>${TYPE_NAMES[type]}</type>` : '';
  const pitch = rest ? (rest === 'Z' ? '<rest measure="yes"/>' : '<rest/>') : `<pitch><step>${step}</step>${alter ? `<alter>${ALTER_VALUES[alter]}</alter>` : ''}<octave>${octave}</octave></pitch>`;
  const graceXml = grace ? (grace === '~/' ? '<grace slash="yes"/>' : '<grace/>') : '';
  const all = [...tied, ...notations];
  return (
    `<note${attrs.join('')}>${graceXml}${chord ? '<chord/>' : ''}${pitch}${duration ? `<duration>${duration}</duration>` : ''}${ties.join('')}` +
    `${rctx.voice !== '-' ? `<voice>${xmlText(rctx.voice)}</voice>` : ''}${typeXml}${'<dot/>'.repeat(dots)}${accidental}${timeMod}${stem}${notehead}${rctx.staff ? `<staff>${rctx.staff}</staff>` : ''}${beams}` +
    `${all.length ? `<notations>${all.join('')}</notations>` : ''}${lyrics.join('')}</note>`
  );
}

function decodeLyric(verse: string): string {
  const list = rctx.lyrics.get(verse) ?? [];
  const at = rctx.lyricAt.get(verse) ?? 0;
  rctx.lyricAt.set(verse, at + 1);
  let token = list[at] ?? '';
  let extend = false;
  let hyphen = false;
  if (token.endsWith('_')) {
    extend = true;
    token = token.slice(0, -1);
  }
  if (token.endsWith('-')) {
    hyphen = true;
    token = token.slice(0, -1);
  }
  let syllabic: string;
  const explicit = /^([sbme0])\^/.exec(token);
  if (explicit) {
    syllabic = explicit[1] === '0' ? '' : SYLLABIC_NAMES[explicit[1]!]!;
    token = token.slice(2);
  } else {
    const before = rctx.lastHyphen.get(verse) ?? false;
    syllabic = before ? (hyphen ? 'middle' : 'end') : hyphen ? 'begin' : 'single';
  }
  rctx.lastHyphen.set(verse, hyphen);
  const words = token === '%00' ? '' : unescapeText(token);
  return `<lyric number="${xmlAttr(verse)}">${syllabic ? `<syllabic>${syllabic}</syllabic>` : ''}<text>${xmlText(words)}</text>${extend ? '<extend/>' : ''}</lyric>`;
}

function decodeAttributes(text: string): string {
  let xml = '<attributes>';
  for (const f of text.split(',')) {
    const k = f[0];
    const v = f.slice(1);
    if (k === 'd') {
      rctx.divisions = Number(v);
      xml += `<divisions>${v}</divisions>`;
    }
    else if (k === 'k') {
      const m = /^(?:(\d+):)?(-?\d+)?(?:m(.*))?$/.exec(v)!;
      if (m[2] !== undefined) rctx.fifths = Number(m[2]);
      xml += `<key${m[1] ? ` number="${m[1]}"` : ''}>${m[2] !== undefined ? `<fifths>${m[2]}</fifths>` : ''}${m[3] !== undefined ? `<mode>${xmlText(unescapeText(m[3]))}</mode>` : ''}</key>`;
    } else if (k === 't') {
      const m = /^([^/]+)\/(\d+)(?:~([^!]*))?(!?)$/.exec(v)!;
      xml += `<time${m[3] ? ` symbol="${xmlAttr(unescapeText(m[3]))}"` : ''}${m[4] ? ' print-object="no"' : ''}><beats>${xmlText(unescapeText(m[1]!))}</beats><beat-type>${m[2]}</beat-type></time>`;
    } else if (k === 'S') xml += `<staves>${v}</staves>`;
    else if (k === 'c') {
      const m = /^(?:(\d+):)?([^;o]*)(?:;(-?\d+))?(?:o(-?\d+))?$/.exec(v)!;
      xml += `<clef${m[1] ? ` number="${m[1]}"` : ''}><sign>${xmlText(unescapeText(m[2]!))}</sign>${m[3] !== undefined ? `<line>${m[3]}</line>` : ''}${m[4] !== undefined ? `<clef-octave-change>${m[4]}</clef-octave-change>` : ''}</clef>`;
    } else if (k === 'x') {
      const [diatonic, chromatic, octave] = v.split('/');
      xml += `<transpose>${diatonic ? `<diatonic>${diatonic}</diatonic>` : ''}<chromatic>${chromatic}</chromatic>${octave !== undefined ? `<octave-change>${octave}</octave-change>` : ''}</transpose>`;
    }
  }
  return `${xml}</attributes>`;
}

function decodeDirection(text: string): string {
  let attrs = '';
  let inner = '';
  let staff = '';
  let voice = '';
  let soundXml = '';
  for (const f of text.split(',')) {
    const k = f[0];
    const v = f.slice(1);
    if (k === 'p') attrs = v === 'a' ? ' placement="above"' : ' placement="below"';
    else if (k === 's') staff = `<staff>${v}</staff>`;
    else if (k === 'v') voice = `<voice>${xmlText(unescapeText(v))}</voice>`;
    else if (k === 'Q') soundXml = decodeSound(v);
    else if (k === '|') inner += `<direction-type>${v.split('|').map(decodeDirectionType).join('')}</direction-type>`;
  }
  return `<direction${attrs}>${inner}${voice}${staff}${soundXml}</direction>`;
}

function decodeDirectionType(v: string): string {
  const k = v[0];
  const rest = v.slice(1);
  if (k === '!') return `<dynamics>${rest.split('+').map((d) => `<${d}/>`).join('')}</dynamics>`;
  if (k === 'w') return `<words>${xmlText(unescapeText(rest))}</words>`;
  if (k === 'r') return `<rehearsal>${xmlText(unescapeText(rest))}</rehearsal>`;
  if (k === '<') {
    const type = { c: 'crescendo', d: 'diminuendo', s: 'stop', k: 'continue' }[rest[0] as 'c'];
    return `<wedge type="${type}"${rest.length > 1 ? ` number="${rest.slice(1)}"` : ''}/>`;
  }
  if (k === 'M') {
    const m = /^([A-Za-z])(\.*)=(.*?)(\(?)$/.exec(rest)!;
    return `<metronome${m[4] ? ' parentheses="yes"' : ''}><beat-unit>${TYPE_NAMES[m[1]!]}</beat-unit>${'<beat-unit-dot/>'.repeat(m[2]!.length)}<per-minute>${xmlText(unescapeText(m[3]!))}</per-minute></metronome>`;
  }
  throw new Error(`compact: bad direction ${v.slice(0, 10)}`);
}

function decodeBarline(text: string): string {
  const [first, ...fields] = text.split(',');
  const location = first === 'l' ? 'left' : first === 'm' ? 'middle' : 'right';
  let xml = `<barline location="${location}">`;
  for (const f of fields) {
    const k = f[0];
    const v = f.slice(1);
    if (k === 'y') xml += `<bar-style>${xmlText(unescapeText(v))}</bar-style>`;
    else if (k === 'e') {
      const [number, type, words] = v.split('|').map((s) => unescapeText(s));
      xml += `<ending number="${xmlAttr(number ?? '')}" type="${xmlAttr(type ?? '')}">${xmlText(words ?? '')}</ending>`;
    } else if (k === 'r') xml += `<repeat direction="${v[0] === 'b' ? 'backward' : 'forward'}"${v.length > 1 ? ` times="${v.slice(1)}"` : ''}/>`;
  }
  return `${xml}</barline>`;
}
