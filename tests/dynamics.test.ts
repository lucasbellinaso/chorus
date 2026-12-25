// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { parseMusicXml } from '../src/import';
import { levelGain, percentGain } from '../src/import/dynamics';
import { buildTimeline } from '../src/timeline/timeline';
import { scoreXml } from './helpers';

const ATTR = '<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>';
const note = (extra = '', attrs = '') => `<note${attrs}><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration>${extra}</note>`;
const dyn = (mark: string) => `<direction><direction-type><dynamics><${mark}/></dynamics></direction-type></direction>`;
const wedge = (type: string) => `<direction><direction-type><wedge type="${type}"/></direction-type></direction>`;
const measure = (n: number, body: string) => `<measure number="${n}">${n === 1 ? ATTR : ''}${body}</measure>`;
const gains = (measures: string, part = 'P1') =>
  parseMusicXml(scoreXml([{ id: part, name: 'Soprano', measures }]))
    .events.filter((e) => e.kind !== 'rest')
    .map((e) => e.dynamics ?? 1);

describe('loudness marks', () => {
  it('plays mezzo-forte before any mark and holds a mark until the next', () => {
    const g = gains(measure(1, `${note()}${dyn('p')}${note()}${note()}${dyn('ff')}${note()}`) + measure(2, note().repeat(4)));
    expect(g).toEqual([1, 0.6, 0.6, 1.3, 1.3, 1.3, 1.3, 1.3]);
  });

  it('keeps soft marks audible and loud ones in range', () => {
    expect(levelGain('pp')).toBeCloseTo(0.45);
    expect(levelGain('mf')).toBe(1);
    expect(levelGain('ff')).toBeCloseTo(1.3);
    expect(levelGain('xyz')).toBeUndefined();
  });

  it('reads <sound dynamics> as a percentage of forte', () => {
    // MuseScore writes p as 54.44 and f as 106.67.
    expect(percentGain(54.44)).toBeCloseTo(0.6, 2);
    expect(percentGain(106.67)).toBeCloseTo(1.15, 2);
    const g = gains(measure(1, `<direction><direction-type><words>suave</words></direction-type><sound dynamics="54.44"/></direction>${note().repeat(4)}`));
    expect(g[0]).toBeCloseTo(0.6, 2);
  });

  it('grows along a crescendo up to the mark at its end', () => {
    const g = gains(measure(1, `${dyn('p')}${wedge('crescendo')}${note().repeat(4)}${wedge('stop')}`) + measure(2, `${dyn('f')}${note()}`));
    expect(g[0]).toBeCloseTo(0.6);
    expect(g[1]!).toBeGreaterThan(g[0]!);
    expect(g[3]!).toBeGreaterThan(g[2]!);
    expect(g[3]!).toBeLessThan(1.15);
    expect(g[4]).toBeCloseTo(1.15);
  });

  it('moves about one level along a wedge with no mark at its end, and holds it', () => {
    const g = gains(measure(1, `${dyn('mf')}${wedge('diminuendo')}${note().repeat(4)}${wedge('stop')}`) + measure(2, note()));
    expect(g[0]).toBeCloseTo(1);
    expect(g[3]!).toBeLessThan(g[0]!);
    expect(g[4]).toBeCloseTo(0.8);
  });

  it('lifts accented notes and the note after sfz, without changing the level', () => {
    const accent = '<notations><articulations><accent/></articulations></notations>';
    const strong = '<notations><articulations><strong-accent/></articulations></notations>';
    const g = gains(measure(1, `${dyn('p')}${note(accent)}${note(strong)}${dyn('sfz')}${note()}${note()}`));
    expect(g[0]).toBeCloseTo(0.6 * 1.15);
    expect(g[1]).toBeCloseTo(0.6 * 1.25);
    expect(g[2]).toBeCloseTo(0.6 * 1.3);
    expect(g[3]).toBeCloseTo(0.6);
  });

  it('plays fp loud on its note, then soft', () => {
    const g = gains(measure(1, `${dyn('fp')}${note()}${note()}${note()}${note()}`));
    expect(g[0]).toBeCloseTo(1.15);
    expect(g[1]).toBeCloseTo(0.6);
  });

  it('reads a mark written on the note and the note dynamics attribute', () => {
    const g = gains(measure(1, `${note('<notations><dynamics><pp/></dynamics></notations>')}${note()}${note('', ' dynamics="106.67"')}${note()}`));
    expect(g[0]).toBeCloseTo(0.45);
    expect(g[1]).toBeCloseTo(0.45);
    expect(g[2]).toBeCloseTo(1.15, 2);
    expect(g[3]).toBeCloseTo(0.45);
  });

  it('keeps each part to its own marks', () => {
    const score = parseMusicXml(
      scoreXml([
        { id: 'S', name: 'Soprano', measures: measure(1, `${dyn('pp')}${note().repeat(4)}`) },
        { id: 'A', name: 'Alto', measures: measure(1, note().repeat(4)) },
      ]),
    );
    expect(score.events.filter((e) => e.partId === 'S').every((e) => e.dynamics === 0.45)).toBe(true);
    expect(score.events.filter((e) => e.partId === 'A').every((e) => e.dynamics === undefined)).toBe(true);
  });

  it('gives each timeline note the gain of the note it starts on', () => {
    const score = parseMusicXml(scoreXml([{ id: 'P1', name: 'Soprano', measures: measure(1, `${dyn('p')}${note().repeat(4)}`) }]));
    expect(buildTimeline(score).notes.map((n) => n.gain)).toEqual([0.6, 0.6, 0.6, 0.6]);
  });
});
