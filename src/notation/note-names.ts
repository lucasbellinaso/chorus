// Add a separate lyric verse to a display-only copy, letting OSMD reserve
// horizontal and vertical space for note names instead of overlaying lyrics.
import { t, type Locale } from '../i18n';
import type { Score } from '../model/score';

const STEPS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const;
type Step = typeof STEPS[number];

export function writtenNoteName(step: string, alter: number, locale: Locale): string {
  if (!(STEPS as readonly string[]).includes(step) || !Number.isFinite(alter)) return '';
  const accidental = Number.isInteger(alter) && Math.abs(alter) <= 4
    ? (alter > 0 ? '♯' : '♭').repeat(Math.abs(alter))
    : `(${alter > 0 ? '+' : ''}${alter})`;
  return t(`noteName.${step as Step}`, undefined, locale) + accidental;
}

const child = (el: Element, name: string) => Array.from(el.children).find((c) => c.localName === name);
const text = (el: Element, name: string) => child(el, name)?.textContent?.trim() ?? '';

/** Vocal labels only; never modify the source XML, canonical score or timeline. */
export function withNoteNames(xml: string, score: Score, locale: Locale): string {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length || doc.documentElement.localName !== 'score-partwise') return xml;
  const vocal = new Set(score.parts.filter((p) => p.kind !== 'instrument' && !p.generated).map((p) => p.id));
  const verse = 1 + Array.from(doc.getElementsByTagName('lyric')).reduce((max, lyric) => {
    const n = Number(lyric.getAttribute('number') ?? '1');
    return Number.isSafeInteger(n) && n > 0 ? Math.max(max, n) : max;
  }, 1);
  let changed = false;
  const add = (note: Element, names: string[]) => {
    if (!names.length) return;
    const make = (tag: string) => doc.createElementNS(note.namespaceURI, tag);
    const lyric = make('lyric');
    lyric.setAttribute('number', String(verse));
    lyric.setAttribute('placement', 'below');
    const syllabic = make('syllabic');
    syllabic.textContent = 'single';
    const label = make('text');
    label.textContent = names.join(' / ');
    lyric.append(syllabic, label);
    note.insertBefore(lyric, Array.from(note.children).find((c) => c.localName === 'play' || c.localName === 'listen') ?? null);
    changed = true;
  };
  for (const part of Array.from(doc.documentElement.children)) {
    if (part.localName !== 'part' || !vocal.has(part.getAttribute('id') ?? '')) continue;
    for (const measure of Array.from(part.children)) {
      if (measure.localName !== 'measure') continue;
      let base: Element | undefined;
      let names: string[] = [];
      const flush = () => { if (base) add(base, names); base = undefined; names = []; };
      for (const node of Array.from(measure.children)) {
        if (node.localName !== 'note') { flush(); continue; }
        if (!child(node, 'chord')) flush();
        if (child(node, 'grace') || child(node, 'cue')) { flush(); continue; }
        const pitch = child(node, 'pitch');
        if (!pitch) { flush(); continue; }
        const name = writtenNoteName(text(pitch, 'step'), Number(text(pitch, 'alter')), locale);
        if (!name) continue;
        base ??= node;
        if (!names.includes(name)) names.push(name);
      }
      flush();
    }
  }
  return changed ? new XMLSerializer().serializeToString(doc) : xml;
}
