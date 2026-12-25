// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ImportError, detectFormat, importScore, parseMusicXml } from '../src/import';
import { inferVoiceRole } from '../src/import/musicxml';
import { toString } from '../src/model/rational';
import { scoreXml } from './helpers';

const fixture = (name: string) => readFileSync(`tests/fixtures/${name}`);
const satbXml = fixture('satb-synthetic.musicxml').toString('utf8');

const ATTR = '<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>';
const note = (step: string, octave: number, dur: number, extra = '') =>
  `<note><pitch><step>${step}</step><octave>${octave}</octave></pitch><duration>${dur}</duration>${extra}</note>`;

describe('MusicXML importer: Stage 0 fixture', () => {
  const score = parseMusicXml(satbXml);
  const notes = score.events.filter((e) => e.kind !== 'rest');
  const rests = score.events.filter((e) => e.kind === 'rest');

  it('finds 4 parts, 4 measures, 27 notes, 5 rests and 24 syllables (acceptance test 1)', () => {
    expect(score.parts.map((p) => p.id)).toEqual(['PS', 'PA', 'PT', 'PB']);
    expect(score.parts.map((p) => p.voiceRole)).toEqual(['S', 'A', 'T', 'B']);
    expect(score.measures).toHaveLength(4);
    expect(notes).toHaveLength(27);
    expect(rests).toHaveLength(5);
    expect(score.events.flatMap((e) => e.lyrics)).toHaveLength(24);
  });

  it('reads metadata, signatures and tempo map', () => {
    expect(score.title).toBe('Chorus synthetic SATB fixture');
    expect(score.rights).toBe('CC0-1.0');
    expect(score.measures[0]).toMatchObject({ number: '1', keyFifths: 1, timeSignature: { beats: 4, beatType: 4 } });
    expect(score.measures.map((m) => toString(m.start))).toEqual(['0', '1', '2', '3']);
    expect(score.tempoMap.map((t) => [toString(t.at), t.bpm])).toEqual([
      ['0', 72],
      ['2', 60],
    ]);
    expect(score.warnings).toEqual([]);
  });

  it('computes sounding pitches, ties and lyrics', () => {
    const tenor = score.events.filter((e) => e.partId === 'PT');
    const tied = tenor.filter((e) => e.pitches.some((p) => p.tieStart || p.tieStop));
    expect(tied.map((e) => [e.id, e.pitches[0]!.midi, e.pitches[0]!.tieStart, e.pitches[0]!.tieStop])).toEqual([
      ['PT-m1-v1-e2', 57, true, false],
      ['PT-m2-v1-e1', 57, false, true],
    ]);
    const altoFSharp = score.events.find((e) => e.id === 'PA-m1-v1-e3')!;
    expect(altoFSharp.pitches[0]).toMatchObject({ step: 'F', alter: 1, octave: 4, midi: 66 });
    expect(score.events.find((e) => e.id === 'PS-m0-v1-e1')!.lyrics).toEqual([
      { verse: '1', text: 'A', syllabic: 'begin', extend: false },
    ]);
  });

  it('gives identical event IDs on every import (acceptance test 5)', () => {
    const again = parseMusicXml(satbXml);
    expect(again.events.map((e) => e.id)).toEqual(score.events.map((e) => e.id));
    expect(new Set(score.events.map((e) => e.id)).size).toBe(score.events.length);
  });
});

describe('MusicXML importer: other structures', () => {
  it('merges <chord/> notes and keeps backup voices apart', () => {
    const measures = `<measure number="1">${ATTR}${note('C', 4, 2, '<voice>1</voice>')}${note('E', 4, 2, '<chord/><voice>1</voice>')}${note('D', 4, 2, '<voice>1</voice>')}<backup><duration>4</duration></backup>${note('G', 3, 4, '<voice>2</voice>')}</measure>`;
    const score = parseMusicXml(scoreXml([{ id: 'P1', name: 'Alto' }].map((p) => ({ ...p, measures }))));
    expect(score.events.map((e) => [e.id, e.kind, toString(e.start), e.pitches.map((p) => p.midi)])).toEqual([
      ['P1-m0-v1-e1', 'chord', '0', [60, 64]],
      ['P1-m0-v2-e1', 'note', '0', [55]],
      ['P1-m0-v1-e2', 'note', '1/2', [62]],
    ]);
    expect(toString(score.measures[0]!.duration)).toBe('1');
  });

  it('applies <transpose> to sounding pitch but keeps the written pitch', () => {
    const measures = `<measure number="1"><attributes><divisions>1</divisions><transpose><diatonic>-1</diatonic><chromatic>-2</chromatic></transpose></attributes>${note('D', 5, 4)}</measure>`;
    const score = parseMusicXml(scoreXml([{ id: 'P1', name: 'Clarinet in B♭', measures }]));
    expect(score.events[0]!.pitches[0]).toMatchObject({ step: 'D', octave: 5, midi: 72 });
    expect(score.parts[0]!.voiceRole).toBe('other');
  });

  it('measures a pickup bar by its content and defaults to 120 bpm', () => {
    const measures = `<measure number="0" implicit="yes">${ATTR}${note('G', 4, 1)}</measure><measure number="1">${note('C', 5, 4)}</measure>`;
    const score = parseMusicXml(scoreXml([{ id: 'P1', name: 'Soprano', measures }]));
    expect(score.measures.map((m) => [m.number, toString(m.start), toString(m.duration)])).toEqual([
      ['0', '0', '1/4'],
      ['1', '1/4', '1'],
    ]);
    expect(score.tempoMap).toEqual([{ at: { n: 0, d: 1 }, bpm: 120 }]);
    expect(score.warnings.map((w) => w.code)).toContain('no-tempo');
  });

  it('skips grace notes and reports jumps it does not follow', () => {
    const measures = `<measure number="1">${ATTR}<note><grace/><pitch><step>B</step><octave>4</octave></pitch></note>${note('C', 5, 4)}<sound dacapo="yes"/></measure>`;
    const score = parseMusicXml(scoreXml([{ id: 'P1', name: 'S', measures }]));
    expect(score.events).toHaveLength(1);
    expect(score.warnings.map((w) => w.code).sort()).toEqual(['grace-notes-skipped', 'jumps-ignored', 'no-tempo']);
  });

  it('reads repeat barlines and volta brackets', () => {
    const measures = [
      `<measure number="1">${ATTR}<barline location="left"><repeat direction="forward"/></barline>${note('C', 4, 4)}</measure>`,
      `<measure number="2"><barline location="left"><ending number="1" type="start"/></barline>${note('D', 4, 4)}<barline location="right"><ending number="1" type="stop"/><repeat direction="backward"/></barline></measure>`,
      `<measure number="3"><barline location="left"><ending number="2" type="start"/></barline>${note('E', 4, 4)}<barline location="right"><ending number="2" type="discontinue"/></barline></measure>`,
    ].join('');
    const score = parseMusicXml(scoreXml([{ id: 'P1', name: 'S', measures }]));
    expect(score.measures.map((m) => [m.repeatStart, m.repeatEnd?.times, m.ending])).toEqual([
      [true, undefined, undefined],
      [false, 2, { numbers: [1], start: true, stop: true }],
      [false, undefined, { numbers: [2], start: true, stop: true }],
    ]);
  });

  it('infers voice roles in several languages', () => {
    expect(inferVoiceRole('Soprano 1')).toBe('S');
    expect(inferVoiceRole('Contralto')).toBe('A');
    expect(inferVoiceRole('Tenor')).toBe('T');
    expect(inferVoiceRole('Baixo')).toBe('B');
    expect(inferVoiceRole('Bajo')).toBe('B');
    expect(inferVoiceRole('Voice', 'A.')).toBe('A');
    expect(inferVoiceRole('Piano')).toBe('other');
  });

  it('rejects files it cannot read with a reason code', () => {
    const code = (fn: () => unknown) => {
      try {
        fn();
      } catch (error) {
        return error instanceof ImportError ? error.code : 'other';
      }
      return 'none';
    };
    expect(code(() => parseMusicXml('not xml <'))).toBe('not-xml');
    expect(code(() => parseMusicXml('<html/>'))).toBe('not-musicxml');
    expect(code(() => parseMusicXml('<score-timewise/>'))).toBe('timewise-unsupported');
    expect(code(() => parseMusicXml('<score-partwise><part-list/></score-partwise>'))).toBe('no-parts');
  });
});

describe('opening files', () => {
  it('detects MusicXML, MXL and MSCZ', () => {
    expect(detectFormat(fixture('satb-synthetic.musicxml'))).toBe('musicxml');
    expect(detectFormat(fixture('satb-synthetic.mxl'), 'x.mxl')).toBe('mxl');
    expect(detectFormat(fixture('satb-synthetic.mxl'), 'Song.MSCZ')).toBe('mscz');
    expect(() => detectFormat(new TextEncoder().encode('%PDF-1.7'), 'a.pdf')).toThrow(ImportError);
  });

  it('opens compressed MusicXML (.mxl) to the same score as the plain file', async () => {
    const fromMxl = await importScore(new Uint8Array(fixture('satb-synthetic.mxl')), 'satb.mxl');
    const fromXml = await importScore(new Uint8Array(fixture('satb-synthetic.musicxml')), 'satb.musicxml');
    expect(fromMxl).toEqual(fromXml);
  });

  it('reports a broken ZIP', async () => {
    await expect(importScore(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0]), 'x.mxl')).rejects.toMatchObject({ code: 'zip-invalid' });
  });
});
