// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMusicXml } from '../src/import';
import { buildTimeline, eventsAt, expandRepeats, measureInstanceAt, notesAt } from '../src/timeline/timeline';
import { scoreXml } from './helpers';

const satb = parseMusicXml(readFileSync('tests/fixtures/satb-synthetic.musicxml', 'utf8'));
const timeline = buildTimeline(satb);
const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (midi: number) => `${names[midi % 12]}${Math.floor(midi / 12) - 1}`;

describe('playback timeline: Stage 0 fixture', () => {
  it('merges the tenor tie into one sounding note (acceptance test 2)', () => {
    const tenorA3 = timeline.notes.filter((n) => n.partId === 'PT' && n.midi === 57);
    expect(tenorA3).toHaveLength(1);
    expect(tenorA3[0]!.eventIds).toEqual(['PT-m1-v1-e2', 'PT-m2-v1-e1']);
    // Starts on beat 3 of bar 2 at 72 bpm and lasts 2 beats at 72 + 2 beats at 60.
    expect(tenorA3[0]!.startMs).toBeCloseTo(5000, 6);
    expect(tenorA3[0]!.endMs).toBeCloseTo(6666.667 + 2000, 2);
    expect(timeline.notes).toHaveLength(26); // 27 notated notes, one tie merged
  });

  it('ends the last note at 14 667 ms with tempo 72 then 60 (acceptance test 3)', () => {
    const lastEnd = Math.max(...timeline.notes.map((n) => n.endMs));
    expect(Math.abs(lastEnd - 14666.667)).toBeLessThan(1);
    expect(timeline.durationMs).toBeCloseTo(lastEnd, 6);
    expect(timeline.measures.map((m) => Math.round(m.startMs))).toEqual([0, 3333, 6667, 10667]);
  });

  it('has S A4, T C4, B F#2 sounding and the alto resting at 2 600 ms (acceptance test 4)', () => {
    const sounding = notesAt(timeline, 2600).map((n) => `${n.partId}:${noteName(n.midi)}`);
    expect(sounding.sort()).toEqual(['PB:F#2', 'PS:A4', 'PT:C4']);
    const alto = eventsAt(timeline, 2600).filter((e) => e.partId === 'PA');
    expect(alto.map((e) => e.kind)).toEqual(['rest']);
  });

  it('lists first-verse syllables in time order', () => {
    expect(timeline.syllables).toHaveLength(24);
    expect(timeline.syllables.filter((s) => s.partId === 'PS').map((s) => s.text)).toEqual(['A', 've', 've', 'rum', 'cor', 'pus', 'na']);
  });

  it('finds the measure playing at a time', () => {
    expect(measureInstanceAt(timeline, 0)).toBe(0);
    expect(measureInstanceAt(timeline, 3333)).toBe(0);
    expect(measureInstanceAt(timeline, 3334)).toBe(1);
    expect(measureInstanceAt(timeline, 99999)).toBe(3);
  });
});

describe('playback timeline: repeats and tempo', () => {
  const ATTR = '<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes><sound tempo="60"/>';
  const n = (step: string) => `<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>4</duration></note>`;
  const bar = (num: number, body: string, left = '', right = '') =>
    `<measure number="${num}">${left ? `<barline location="left">${left}</barline>` : ''}${body}${right ? `<barline location="right">${right}</barline>` : ''}</measure>`;

  it('plays a simple repeat twice', () => {
    const xml = scoreXml([
      {
        id: 'P1',
        name: 'S',
        measures: bar(1, ATTR + n('C')) + bar(2, n('D'), '<repeat direction="forward"/>') + bar(3, n('E'), '', '<repeat direction="backward"/>') + bar(4, n('F')),
      },
    ]);
    const score = parseMusicXml(xml);
    expect(expandRepeats(score.measures).map((m) => m.index)).toEqual([0, 1, 2, 1, 2, 3]);
    const tl = buildTimeline(score);
    expect(tl.notes.map((x) => noteName(x.midi))).toEqual(['C4', 'D4', 'E4', 'D4', 'E4', 'F4']);
    expect(tl.durationMs).toBe(24000); // 6 bars of 4 beats at 60 bpm
    expect(tl.measures.map((m) => m.pass)).toEqual([0, 0, 0, 1, 1, 0]);
  });

  it('follows first and second endings', () => {
    const xml = scoreXml([
      {
        id: 'P1',
        name: 'S',
        measures:
          bar(1, ATTR + n('C')) +
          bar(2, n('D'), '<ending number="1" type="start"/>', '<ending number="1" type="stop"/><repeat direction="backward"/>') +
          bar(3, n('E'), '<ending number="2" type="start"/>', '<ending number="2" type="discontinue"/>') +
          bar(4, n('F')),
      },
    ]);
    expect(expandRepeats(parseMusicXml(xml).measures).map((m) => m.index)).toEqual([0, 1, 0, 2, 3]);
  });

  it('honours repeat times and repeats two sections independently', () => {
    const xml = scoreXml([
      {
        id: 'P1',
        name: 'S',
        measures:
          bar(1, ATTR + n('C'), '', '<repeat direction="backward" times="3"/>') +
          bar(2, n('D'), '<repeat direction="forward"/>', '<repeat direction="backward"/>'),
      },
    ]);
    expect(expandRepeats(parseMusicXml(xml).measures).map((m) => m.index)).toEqual([0, 0, 0, 1, 1]);
  });

  it('changes tempo in the middle of a bar and keeps it across the repeat', () => {
    const xml = scoreXml([
      {
        id: 'P1',
        name: 'S',
        measures:
          bar(
            1,
            '<attributes><divisions>1</divisions></attributes><sound tempo="60"/><note><pitch><step>C</step><octave>4</octave></pitch><duration>2</duration></note><sound tempo="120"/><note><pitch><step>D</step><octave>4</octave></pitch><duration>2</duration></note>',
            '',
            '<repeat direction="backward"/>',
          ),
      },
    ]);
    const tl = buildTimeline(parseMusicXml(xml));
    // Each pass: 2 beats at 60 (2000 ms) + 2 beats at 120 (1000 ms); the second pass restarts at 60.
    expect(tl.notes.map((x) => [Math.round(x.startMs), Math.round(x.endMs)])).toEqual([
      [0, 2000],
      [2000, 3000],
      [3000, 5000],
      [5000, 6000],
    ]);
  });
});

describe('metronome beats', () => {
  const note = (dur: number) => `<note><pitch><step>C</step><octave>4</octave></pitch><duration>${dur}</duration></note>`;
  const timeSig = (beats: number, type: number) => `<attributes><divisions>2</divisions><time><beats>${beats}</beats><beat-type>${type}</beat-type></time></attributes><sound tempo="60"/>`;
  const build = (measures: string) => buildTimeline(parseMusicXml(scoreXml([{ id: 'P1', name: 'S', measures }])));

  it('clicks each quarter in 4/4 and 3/4, accenting the first beat', () => {
    const tl = build(`<measure number="1">${timeSig(4, 4)}${note(8)}</measure><measure number="2"><attributes><time><beats>3</beats><beat-type>4</beat-type></time></attributes>${note(6)}</measure>`);
    expect(tl.beats.map((b) => [b.startMs, b.accent])).toEqual([
      [0, true], [1000, false], [2000, false], [3000, false],
      [4000, true], [5000, false], [6000, false],
    ]);
  });

  it('clicks the dotted quarter in 6/8', () => {
    const tl = build(`<measure number="1">${timeSig(6, 8)}${note(6)}</measure>`);
    expect(tl.beats.map((b) => b.startMs)).toEqual([0, 1500]);
  });

  it('lines up a pickup bar with its end and does not accent it', () => {
    const tl = build(`<measure number="0" implicit="yes">${timeSig(4, 4)}${note(2)}</measure><measure number="1">${note(8)}</measure>`);
    expect(tl.beats.slice(0, 2).map((b) => [b.startMs, b.accent])).toEqual([[0, false], [1000, true]]);
  });

  it('follows a tempo change inside a bar and repeats', () => {
    const tl = build(`<measure number="1">${timeSig(4, 4)}${note(4)}<sound tempo="120"/>${note(4)}<barline location="right"><repeat direction="backward"/></barline></measure>`);
    expect(tl.beats.map((b) => b.startMs)).toEqual([0, 1000, 2000, 2500, 3000, 4000, 5000, 5500]);
  });
});

describe('tempo heard', () => {
  it('follows the tempo marks as playback goes, inside a measure too', async () => {
    const { readFileSync } = await import('node:fs');
    const { parseMusicXml } = await import('../src/import');
    const { buildTimeline, tempoHeardAt } = await import('../src/timeline/timeline');
    const xml = readFileSync('tests/fixtures/satb-synthetic.musicxml', 'utf8');
    const score = parseMusicXml(xml);
    const timeline = buildTimeline(score);
    const m3 = timeline.measures[2]!;
    expect(tempoHeardAt(score, timeline, 0)).toBe(72);
    expect(tempoHeardAt(score, timeline, m3.startMs - 10)).toBe(72);
    expect(tempoHeardAt(score, timeline, m3.startMs + 10)).toBe(60); // the rit. at the start of measure 3
    // The same rit. moved to the middle of measure 3 counts from there.
    const mid = parseMusicXml(xml.replace(/(<measure number="3">\n)(<direction placement="above"><direction-type><words>rit\.<\/words><\/direction-type><sound tempo="60"\/><\/direction>\n)(<note>.*?<\/note>\n)/, '$1$3$2'));
    const tl = buildTimeline(mid);
    const start = tl.measures[2]!.startMs;
    const halfAt72 = (2 * 60000) / 72; // a half note at 72
    expect(tempoHeardAt(mid, tl, start + halfAt72 - 20)).toBe(72);
    expect(tempoHeardAt(mid, tl, start + halfAt72 + 20)).toBe(60);
    // No mark in the file: MusicXML's default.
    const none = parseMusicXml(xml.replace(/<sound tempo="\d+"\/>/g, ''));
    expect(none.warnings.some((w) => w.code === 'no-tempo')).toBe(true);
    expect(tempoHeardAt(none, buildTimeline(none), 1000)).toBe(120);
  });
});
