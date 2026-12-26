// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMusicXml } from '../src/import';
import { scoreNotes, withoutScoreNotes } from '../src/notation/score-notes';

const base = readFileSync('tests/fixtures/satb-synthetic.musicxml', 'utf8');
const note = 'Transcrição de estudo: 77 compassos e piano do PDF, vozes de referência.';
const withNote = base.replace(
  '<direction placement="above"><direction-type><words>rit.</words></direction-type><sound tempo="60"/></direction>',
  `<direction placement="above"><direction-type><words>rit.</words></direction-type></direction><direction placement="above"><direction-type><words>${note}</words></direction-type><sound tempo="60"/></direction><direction><direction-type><words>${note}</words></direction-type></direction>`,
);

describe('long notes written on the staff', () => {
  it('are listed once and left out of the drawn score, keeping short marks and the tempo', () => {
    expect(scoreNotes(base)).toEqual([]);
    expect(withoutScoreNotes(base)).toBe(base);
    expect(scoreNotes(withNote)).toEqual([note]);
    const drawn = withoutScoreNotes(withNote);
    expect(drawn).not.toContain('Transcrição');
    expect(drawn).toContain('<words>rit.</words>'); // a short mark stays
    expect(parseMusicXml(drawn).tempoMap).toEqual(parseMusicXml(withNote).tempoMap);
    expect(parseMusicXml(drawn).events.length).toBe(parseMusicXml(withNote).events.length);
  });
});
