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
