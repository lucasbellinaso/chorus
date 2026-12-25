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
});
