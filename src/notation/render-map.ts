// Links score events to drawn glyphs. A renderer adapter describes each
// glyph it drew (part, measure, onset, voice, pitch); this module matches
// them to the canonical events so that playback can highlight by event ID.
// Kept free of renderer types so it can be tested without a browser.
import { sub, toNumber } from '../model/rational';
import type { Score, ScoreEvent } from '../model/score';

export interface GlyphInfo<E = Element> {
  partIndex: number;
  measureIndex: number;
  /** Onset inside the measure, in whole notes. */
  onset: number;
  voice: number;
  isRest: boolean;
  /** Written pitch, MusicXML octave numbering. */
  step?: string;
  octave?: number;
  element: E;
  /** Lyric syllables drawn under this note, highlighted with it. */
  lyrics?: E[];
}

export interface RenderMap<E = Element> {
  elements: Map<string, E[]>;
  /** Lyric syllables of each event. */
  lyrics: Map<string, E[]>;
  /** Glyphs that matched no event (for diagnostics). */
  unmatched: number;
}

const EPS = 1e-6;

export function buildRenderMap<E>(score: Score, glyphs: Iterable<GlyphInfo<E>>): RenderMap<E> {
  const partIndex = new Map(score.parts.map((p, i) => [p.id, i]));
  const buckets = new Map<string, Array<{ event: ScoreEvent; offset: number }>>();
  for (const event of score.events) {
    const measure = score.measures[event.measureIndex];
    if (!measure) continue;
    const key = `${partIndex.get(event.partId)}|${event.measureIndex}`;
    const entry = { event, offset: toNumber(sub(event.start, measure.start)) };
    const list = buckets.get(key);
    if (list) list.push(entry);
    else buckets.set(key, [entry]);
  }

  const elements = new Map<string, E[]>();
  const lyrics = new Map<string, E[]>();
  let unmatched = 0;
  for (const glyph of glyphs) {
    const candidates = (buckets.get(`${glyph.partIndex}|${glyph.measureIndex}`) ?? []).filter(
      ({ event, offset }) => Math.abs(offset - glyph.onset) < EPS && (event.kind === 'rest') === glyph.isRest,
    );
    let matches = candidates;
    if (!glyph.isRest) {
      matches = candidates.filter(({ event }) => event.pitches.some((p) => p.step === glyph.step && p.octave === glyph.octave));
    }
    if (matches.length > 1) {
      const sameVoice = matches.filter(({ event }) => Number.parseInt(event.voice, 10) === glyph.voice);
      if (sameVoice.length > 0) matches = sameVoice;
    }
    if (matches.length > 1) {
      // Prefer an event that has no glyph yet (two voices on the same note).
      const free = matches.filter(({ event }) => !elements.has(event.id));
      if (free.length > 0) matches = free;
    }
    const match = matches[0];
    if (!match) {
      unmatched++;
      continue;
    }
    const list = elements.get(match.event.id);
    if (list) list.push(glyph.element);
    else elements.set(match.event.id, [glyph.element]);
    if (glyph.lyrics?.length) {
      const words = lyrics.get(match.event.id) ?? [];
      for (const word of glyph.lyrics) if (!words.includes(word)) words.push(word); // chord notes share one syllable
      lyrics.set(match.event.id, words);
    }
  }
  return { elements, lyrics, unmatched };
}
