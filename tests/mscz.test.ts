// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { detectFormat } from '../src/import';
import { checkConversion, countMusicXmlNotes, inspectMscz } from '../src/import/mscz';

const mscz = new Uint8Array(readFileSync('tests/fixtures/satb-synthetic.mscz'));
const xml = readFileSync('tests/fixtures/satb-synthetic.musicxml', 'utf8');

describe('MuseScore files', () => {
  it('is detected by its name and ZIP signature', () => {
    expect(detectFormat(mscz, 'Ave verum.mscz')).toBe('mscz');
  });

  it('reads the format version and counts notes without the converter', async () => {
    expect(await inspectMscz(mscz)).toEqual({ formatVersion: '4.00', programVersion: '4.0.0', noteCount: 27 });
  });

  it('counts pitched MusicXML notes, grace notes included', () => {
    expect(countMusicXmlNotes(xml)).toBe(27);
    expect(countMusicXmlNotes('<score-partwise><part><measure><note><grace/><pitch><step>C</step><octave>4</octave></pitch></note><note><rest/></note></measure></part></score-partwise>')).toBe(1);
  });

  it('accepts a conversion that kept every note and refuses one that lost notes', () => {
    const info = { formatVersion: '4.40', programVersion: '4.4.0', noteCount: 27 };
    expect(() => checkConversion(info, xml)).not.toThrow();
    const truncated = xml.replace(/<part id="PB">[\s\S]*?<\/part>/, '<part id="PB"></part>');
    expect(() => checkConversion(info, truncated)).toThrow(expect.objectContaining({ code: 'mscz-incomplete' }));
    expect(() => checkConversion(info, '<score-partwise/>')).toThrow(expect.objectContaining({ code: 'mscz-incomplete' }));
  });
});
