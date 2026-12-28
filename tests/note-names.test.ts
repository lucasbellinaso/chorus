// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseMusicXml } from '../src/import';
import { buildTimeline } from '../src/timeline/timeline';
import { transposeMusicXml } from '../src/import/transpose';
import { withNoteNames, writtenNoteName } from '../src/notation/note-names';
import { scoreXml } from './helpers';

describe('written note names', () => {
  it('uses locale and written enharmonic spelling', () => {
    expect(writtenNoteName('C', 1, 'pt')).toBe('Dó♯');
    expect(writtenNoteName('D', -1, 'es')).toBe('Re♭');
    expect(writtenNoteName('B', -2, 'en')).toBe('B♭♭');
    expect(writtenNoteName('F', 0, 'pt')).toBe('Fá');
  });

  it('adds a separate verse without changing lyrics, pitches or duration', () => {
    const xml = scoreXml([{ id: 'P1', name: 'Soprano', measures: '<measure number="1"><attributes><divisions>1</divisions></attributes><note><pitch><step>F</step><alter>1</alter><octave>4</octave></pitch><duration>1</duration><lyric number="2"><text>la</text></lyric></note><note><rest/><duration>1</duration></note></measure>' }]);
    const score = parseMusicXml(xml);
    const decorated = withNoteNames(xml, score, 'pt');
    expect(decorated).toContain('<lyric number="2"><text>la</text></lyric>');
    expect(decorated).toContain('<lyric number="3" placement="below">');
    expect(decorated).toContain('<text>Fá♯</text>');
    expect(new DOMParser().parseFromString(decorated, 'application/xml').querySelector('note:has(rest) lyric')).toBeNull();
    expect(buildTimeline(parseMusicXml(decorated)).notes).toEqual(buildTimeline(score).notes);
    expect(xml).not.toContain('Fá');
    const transposed = transposeMusicXml(xml, 1);
    expect(withNoteNames(transposed, parseMusicXml(transposed), 'pt')).toContain('<text>Sol</text>');
  });
  it('combines chord labels and excludes instrumental parts', () => {
    const note = (step: string, chord = false) => `<note>${chord ? '<chord/>' : ''}<pitch><step>${step}</step><octave>4</octave></pitch><duration>1</duration></note>`;
    const xml = scoreXml([
      { id: 'P1', name: 'Soprano', measures: `<measure number="1"><attributes><divisions>1</divisions></attributes>${note('C')}${note('E', true)}</measure>` },
      { id: 'P2', name: 'Piano', measures: `<measure number="1"><attributes><divisions>1</divisions></attributes>${note('G')}</measure>` },
    ]);
    const decorated = withNoteNames(xml, parseMusicXml(xml), 'en');
    expect(decorated).toContain('<text>C / E</text>');
    expect(decorated).not.toContain('<text>G</text>');
  });
});

describe('bundled exercises', () => {
  for (const file of ['exercise-long-scale', 'exercise-five-notes', 'exercise-arpeggio']) {
    it(`${file} parses and builds a playback timeline`, () => {
      const xml = readFileSync(`public/scores/${file}.musicxml`, 'utf8');
      const score = parseMusicXml(xml);
      expect(score.parts).toHaveLength(1);
      expect(score.parts[0]?.kind).toBe('voice');
      expect(buildTimeline(score).notes.length).toBeGreaterThan(5);
      expect(score.warnings).toEqual([]);
      expect(withNoteNames(xml, score, 'pt')).toContain('<text>Dó</text>');
    });
  }
});
