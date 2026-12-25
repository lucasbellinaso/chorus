// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMusicXml } from '../src/import';
import { transposeMusicXml } from '../src/import/transpose';
import { CHORD_PART_ID, chordNotes, chordName } from '../src/model/chords';
import { fromCompact, toCompact } from '../src/share/compact';
import { decodeScore, encodeScore, minifyMusicXml } from '../src/share/link';
import { buildTimeline } from '../src/timeline/timeline';

const xml = readFileSync('tests/fixtures/chords-synthetic.musicxml', 'utf8');
const noteNames = (midis: number[]) => midis.map((m) => ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'][m % 12] + String(Math.floor(m / 12) - 1));

describe('chord symbols', () => {
  it('voices a chord as a bass note and the chord close together in the middle', () => {
    expect(noteNames(chordNotes({ root: { step: 'C', alter: 0 }, kind: 'major', degrees: [] }))).toEqual(['C3', 'E3', 'G3', 'C4']);
    expect(noteNames(chordNotes({ root: { step: 'A', alter: 0 }, kind: 'minor-seventh', degrees: [] }))).toEqual(['A2', 'E3', 'G3', 'A3', 'C4']);
    expect(noteNames(chordNotes({ root: { step: 'F', alter: 0 }, kind: 'major', bass: { step: 'A', alter: 0 }, degrees: [] }))).toEqual(['A2', 'F3', 'A3', 'C4']);
    expect(noteNames(chordNotes({ root: { step: 'G', alter: 0 }, kind: 'dominant', degrees: [{ value: 9, alter: -1, type: 'add' }] }))).toEqual(['G2', 'F3', 'G3', 'Ab3', 'B3', 'D4']);
    expect(noteNames(chordNotes({ root: { step: 'C', alter: 0 }, kind: 'dominant', degrees: [{ value: 5, alter: 0, type: 'subtract' }] }))).toEqual(['C3', 'E3', 'Bb3', 'C4']);
    expect(chordNotes({ root: { step: 'C', alter: 0 }, kind: 'none', degrees: [] })).toEqual([]);
  });

  it('reads them from the score and plays them in strings when there is no piano', () => {
    const score = parseMusicXml(xml);
    expect(score.chords?.map((c) => chordName(c.symbol))).toEqual(['C', 'A:minor-seventh', 'F/A', 'G:suspended-fourth', 'G:dominant', 'N.C.', 'Bb']);
    const part = score.parts.find((p) => p.id === CHORD_PART_ID);
    expect(part).toMatchObject({ kind: 'instrument', family: 'strings', generated: 'chords' });
    const events = score.events.filter((e) => e.partId === CHORD_PART_ID);
    expect(events.map((e) => e.duration.n / e.duration.d)).toEqual([1, 0.5, 0.5, 0.5, 0.5, 0.5]);
    const timeline = buildTimeline(score);
    expect(timeline.notes.filter((n) => n.partId === CHORD_PART_ID).length).toBeGreaterThan(15);
  });

  it('plays none when a piano is there', () => {
    const withPiano = xml
      .replace('<part-name>Melodia</part-name>', '<part-name>Melodia</part-name></score-part><score-part id="P2"><part-name>Piano</part-name>')
      .replace('</score-partwise>', '<part id="P2">' + [1, 2, 3, 4].map((n) => `<measure number="${n}">${n === 1 ? '<attributes><divisions>1</divisions><clef><sign>G</sign><line>2</line></clef></attributes>' : ''}<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>whole</type></note></measure>`).join('') + '</part></score-partwise>');
    expect(parseMusicXml(withPiano).parts.some((p) => p.generated)).toBe(false);
  });

  it('follow a transposition', () => {
    const up = parseMusicXml(transposeMusicXml(xml, 2));
    expect(up.chords?.map((c) => chordName(c.symbol))).toEqual(['D', 'B:minor-seventh', 'G/B', 'A:suspended-fourth', 'A:dominant', 'N.C.', 'C']);
  });

  it('travel in the compact text and the link', async () => {
    const min = minifyMusicXml(xml);
    const compact = toCompact(min);
    expect(compact).toContain('&C,fn');
    expect(toCompact(fromCompact(compact))).toBe(compact);
    expect(parseMusicXml(fromCompact(compact))).toEqual(parseMusicXml(min));
    const link = await encodeScore(xml);
    expect(link.startsWith('s4.')).toBe(true);
    expect(parseMusicXml((await decodeScore('#' + link)).xml).chords).toEqual(parseMusicXml(xml).chords);
  });

  it('holds a chord across barlines until the next symbol, keeping the notes two chords share', () => {
    // m1 C, m2 still C, m3 a general rest, m4 still C, m5 Am, the piece ends with m5.
    const note = '<note><pitch><step>E</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>whole</type></note>';
    const rest = '<note><rest measure="yes"/><duration>4</duration><voice>1</voice></note>';
    const harmony = (step: string, kind: string) => `<harmony><root><root-step>${step}</root-step></root><kind>${kind}</kind></harmony>`;
    const measures = [harmony('C', 'major') + note, note, rest, note, harmony('A', 'minor') + note];
    const held = parseMusicXml(
      '<?xml version="1.0"?><score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Melodia</part-name></score-part></part-list><part id="P1">' +
        measures.map((m, i) => `<measure number="${i + 1}">${i === 0 ? '<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>' : ''}${m}</measure>`).join('') +
        '</part></score-partwise>',
    );
    const events = held.events.filter((e) => e.partId === CHORD_PART_ID);
    expect(events.map((e) => e.measureIndex)).toEqual([0, 1, 3, 4]);
    const timeline = buildTimeline(held);
    const notes = timeline.notes.filter((n) => n.partId === CHORD_PART_ID);
    const bar = timeline.measures[1]!.endMs - timeline.measures[1]!.startMs;
    const bars = (n: { startMs: number; endMs: number }) => [Math.round(n.startMs / bar), Math.round(n.endMs / bar)];
    // C chord: C3 E3 G3 C4. Am: A2 E3 A3 C4, so E3 and C4 carry on.
    expect(noteNames(notes.map((n) => n.midi)).map((name, i) => `${name}:${bars(notes[i]!).join('-')}`).sort()).toEqual(
      ['C3:0-2', 'E3:0-2', 'G3:0-2', 'C4:0-2', 'C3:3-4', 'E3:3-5', 'G3:3-4', 'C4:3-5', 'A2:4-5', 'A3:4-5'].sort(),
    );
  });
});
