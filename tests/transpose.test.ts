// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMusicXml } from '../src/import';
import { firstKeyFifths, intervalFor, keyName, transposeMusicXml, transposePitch } from '../src/import/transpose';
import { scoreXml } from './helpers';

const satb = readFileSync('tests/fixtures/satb-synthetic.musicxml', 'utf8');
const midis = (xml: string) => parseMusicXml(xml).events.flatMap((e) => e.pitches.map((p) => p.midi));
const steps = (xml: string) => parseMusicXml(xml).events.flatMap((e) => e.pitches.map((p) => `${p.step}${p.alter}`));

describe('transposition interval', () => {
  it('spells common shifts as the usual intervals', () => {
    expect(intervalFor(2, 1)).toMatchObject({ steps: 1, fifths: 2 }); // G -> A
    expect(intervalFor(-2, 1)).toMatchObject({ steps: -1, fifths: -2 }); // G -> F
    expect(intervalFor(7, 0)).toMatchObject({ steps: 4, fifths: 1 });
    expect(intervalFor(12, 0)).toMatchObject({ steps: 7, fifths: 0 });
    expect(intervalFor(-12, 3)).toMatchObject({ steps: -7, fifths: 0 });
  });

  it('picks the key with fewer accidentals', () => {
    // G major up a semitone: Ab major (4 flats), not G# major (8 sharps).
    expect(1 + intervalFor(1, 1).fifths).toBe(-4);
    // F major down a semitone: E major (4 sharps), not Fb.
    expect(-1 + intervalFor(-1, -1).fifths).toBe(4);
  });

  it('moves a pitch by the written interval', () => {
    const up3 = intervalFor(3, 0); // C major -> Eb major
    expect(transposePitch('C', 0, 4, up3)).toEqual({ step: 'E', alter: -1, octave: 4 });
    expect(transposePitch('B', 0, 4, up3)).toEqual({ step: 'D', alter: 0, octave: 5 });
    expect(transposePitch('F', 1, 4, up3)).toEqual({ step: 'A', alter: 0, octave: 4 });
  });
});

describe('transposing a score', () => {
  it('shifts every sounding pitch and the key, and changes nothing for 0', () => {
    const base = midis(satb);
    expect(transposeMusicXml(satb, 0)).toBe(satb);
    for (const n of [-12, -5, -1, 1, 2, 7, 12]) {
      const moved = transposeMusicXml(satb, n);
      expect(midis(moved)).toEqual(base.map((m) => m + n));
      expect(firstKeyFifths(moved).fifths).toBe(firstKeyFifths(satb).fifths + intervalFor(n, firstKeyFifths(satb).fifths).fifths);
    }
  });

  it('comes back to the original pitches and key after +n then -n', () => {
    for (const n of [1, 2, 5, 7]) {
      const back = transposeMusicXml(transposeMusicXml(satb, n), -n);
      expect(midis(back)).toEqual(midis(satb));
      expect(firstKeyFifths(back).fifths).toBe(firstKeyFifths(satb).fifths);
      expect(steps(back)).toEqual(steps(satb));
    }
  });

  it('respells printed accidentals and chord symbols', () => {
    const xml = scoreXml([
      { id: 'P1', name: 'Soprano', measures: `<measure number="1"><attributes><divisions>1</divisions><key><fifths>0</fifths></key></attributes>` +
        `<harmony><root><root-step>C</root-step></root><kind>major</kind></harmony>` +
        `<note><pitch><step>F</step><alter>1</alter><octave>4</octave></pitch><duration>4</duration><accidental>sharp</accidental></note></measure>` },
    ]);
    const moved = transposeMusicXml(xml, 2);
    expect(moved).toContain('<root-step>D</root-step>');
    expect(moved).toMatch(/<step>G<\/step><alter>1<\/alter>/);
    expect(moved).toContain('<accidental>sharp</accidental>');
    expect(moved).toContain('<fifths>2</fifths>');
    const down = transposeMusicXml(xml, -1); // C -> B major
    expect(down).toContain('<fifths>5</fifths>');
    expect(down).toMatch(/<step>E<\/step><alter>1<\/alter>/); // F# -> E#
  });

  it('names keys', () => {
    expect(keyName(1, 'major')).toEqual({ tonic: 'G', minor: false });
    expect(keyName(-3, 'minor')).toEqual({ tonic: 'C', minor: true });
    expect(keyName(6, 'major').tonic).toBe('F#');
  });
});
