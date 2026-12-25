// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMusicXml } from '../src/import';
import { classifyPart, instrumentFamily } from '../src/model/parts';
import type { Part } from '../src/model/score';
import { buildTimeline } from '../src/timeline/timeline';

const score = parseMusicXml(readFileSync('tests/fixtures/satb-piano-violin.musicxml', 'utf8'));

describe('choir with instruments', () => {
  it('tells the four voices from the violin and the piano', () => {
    expect(score.parts.map((p) => [p.id, p.kind, p.family])).toEqual([
      ['PS', 'voice', undefined],
      ['PA', 'voice', undefined],
      ['PT', 'voice', undefined],
      ['PB', 'voice', undefined],
      ['PVLN', 'instrument', 'strings'],
      ['PPNO', 'instrument', 'piano'],
    ]);
  });

  it('reads the piano on two staves, with chords and two voices on the upper staff', () => {
    const piano = score.events.filter((e) => e.partId === 'PPNO');
    expect(new Set(piano.map((e) => e.staff))).toEqual(new Set([1, 2]));
    const firstChord = piano.find((e) => e.measureIndex === 0 && e.staff === 1 && e.voice === '1')!;
    expect(firstChord.pitches.map((p) => `${p.step}${p.octave}`)).toEqual(['G3', 'B3', 'D4']);
    expect(piano.filter((e) => e.measureIndex === 0 && e.voice === '2').map((e) => e.pitches[0]!.step)).toEqual(['D', 'B']);
    const timeline = buildTimeline(score);
    const pianoNotes = timeline.notes.filter((n) => n.partId === 'PPNO' && n.startMs === 0);
    expect(pianoNotes.map((n) => n.midi).sort((a, b) => a - b)).toEqual([43, 55, 59, 62, 74]); // G2 bass, G3 B3 D4 chord, D5 line
  });
});

describe('voice or instrument rules', () => {
  const part = (name: string, extra: Partial<Part> = {}): Part => ({ id: 'P', name, abbreviation: '', voiceRole: 'other', ...extra });
  const ev = (staff: number, lyric = false) => ({ id: 'x', partId: 'P', staff, voice: '1', measureIndex: 0, start: { n: 0, d: 1 }, duration: { n: 1, d: 4 }, kind: 'note' as const, pitches: [], lyrics: lyric ? [{ verse: '1', text: 'la', syllabic: 'single' as const, extend: false }] : [] });

  it('uses the name first, in several languages', () => {
    expect(classifyPart(part('Órgão'), [])).toEqual({ kind: 'instrument', family: 'organ' });
    expect(classifyPart(part('Violão'), [])).toEqual({ kind: 'instrument', family: 'other' });
    expect(classifyPart(part('Contralto', { voiceRole: 'A' }), [ev(1)])).toEqual({ kind: 'voice' });
  });

  it('counts two staves or a non-voice program without lyrics as an instrument', () => {
    expect(classifyPart(part('Acc.'), [ev(1), ev(2)]).kind).toBe('instrument');
    expect(classifyPart(part('Part 5', { midiProgram: 20 }), [ev(1)])).toEqual({ kind: 'instrument', family: 'organ' });
    expect(classifyPart(part('Part 5', { midiProgram: 54 }), [ev(1)]).kind).toBe('voice');
    expect(classifyPart(part('Coro', { midiProgram: 1 }), [ev(1, true)]).kind).toBe('voice');
  });

  it('picks a sound family from the General MIDI program when the name says nothing', () => {
    expect(instrumentFamily('Part 6', '', 3)).toBe('piano');
    expect(instrumentFamily('Part 6', '', 49)).toBe('strings');
    expect(instrumentFamily('Part 6', '', 74)).toBe('other');
  });
});
