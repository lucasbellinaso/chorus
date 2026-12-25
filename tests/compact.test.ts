// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMusicXml } from '../src/import';
import { CompactUnsupported, fromCompact, toCompact } from '../src/share/compact';
import { decodeScore, encodeScore, minifyMusicXml } from '../src/share/link';

const fixtures = [
  'tests/fixtures/satb-synthetic.musicxml',
  'tests/fixtures/satb-synthetic-32bars.musicxml',
  'tests/fixtures/satb-piano-violin.musicxml',
  'public/scores/demo-satb.musicxml',
];

const score = (body: string, head = '<work><work-title>Ave</work-title></work><movement-title>Ave</movement-title>') =>
  `<score-partwise version="4.0">${head}<part-list><score-part id="P1"><part-name>Soprano</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>2</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>${body}</measure></part></score-partwise>`;
const note = (step: string, lyric = '', extra = '') =>
  `<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>2</duration>${extra}<voice>1</voice><type>quarter</type>${lyric}</note>`;
const syllable = (text: string, syllabic = 'single') => `<lyric number="1"><syllabic>${syllabic}</syllabic><text>${text}</text></lyric>`;

describe('compact score text', () => {
  it.each(fixtures)('reads %s back as the same music', (file) => {
    const xml = minifyMusicXml(readFileSync(file, 'utf8'));
    const compact = toCompact(xml);
    expect(parseMusicXml(fromCompact(compact))).toEqual(parseMusicXml(xml));
    expect(toCompact(fromCompact(compact))).toBe(compact);
  });

  it('is several times shorter than the MusicXML', () => {
    const xml = minifyMusicXml(readFileSync('tests/fixtures/satb-synthetic-32bars.musicxml', 'utf8'));
    expect(toCompact(xml).length * 4).toBeLessThan(xml.length);
  });

  it('marks only the sung notes without a syllable when most notes have one', () => {
    const xml = score(note('C', syllable('A', 'begin')) + note('D', syllable('ve', 'end')) + note('E') + note('F', syllable('na')));
    const compact = toCompact(xml);
    expect(compact).toContain('\n="\n');
    expect(compact.match(/'/g)).toHaveLength(1);
    expect(parseMusicXml(fromCompact(compact))).toEqual(parseMusicXml(xml));
  });

  it('keeps titles, names and lyrics with spaces, commas and marks', () => {
    const xml = score(note('C', syllable('a-b_c, d%')) + note('D'), '<work><work-title>A | B, 50% -</work-title></work><movement-title>^Ave</movement-title>');
    const back = fromCompact(toCompact(xml));
    expect(back).toContain('<work-title>A | B, 50% -</work-title>');
    expect(back).toContain('<movement-title>^Ave</movement-title>');
    expect(back).toContain('<text>a-b_c, d%</text>');
  });

  it('writes a movement title equal to the work title once', () => {
    const compact = toCompact(score(note('C')));
    expect(compact).toContain('\nM^\n');
    expect(fromCompact(compact)).toContain('<movement-title>Ave</movement-title>');
  });

  it('refuses what it does not hold', () => {
    expect(() => toCompact(score(note('C', '', '<notehead-text>x</notehead-text>')))).toThrow(CompactUnsupported);
  });
});

describe('compact links', () => {
  it('sends a score the compact text cannot hold as MusicXML in the same link format', async () => {
    const xml = score(`<note><pitch><step>C</step><octave>4</octave></pitch><duration>2</duration><voice>1</voice><type>quarter</type><notations><technical><fingering>1</fingering></technical></notations></note>`);
    const payload = await encodeScore(xml);
    expect(payload.startsWith('s4.')).toBe(true);
    expect((await decodeScore(`#${payload}`)).xml).toBe(minifyMusicXml(xml));
  });

  it('sends the fixtures compact and opens them', async () => {
    for (const file of fixtures) {
      const xml = readFileSync(file, 'utf8');
      const payload = await encodeScore(xml);
      expect(payload).toMatch(/^s4\.[A-Za-z0-9+/]+$/);
      expect(parseMusicXml((await decodeScore(`#${payload}`)).xml)).toEqual(parseMusicXml(xml));
    }
  });
});

describe('compact text rules', () => {
  const keyed = (body: string) =>
    `<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions><key><fifths>1</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes>${body}</measure><measure number="2">${body}</measure></part></score-partwise>`;
  const n = (step: string, alter = '', extra = '', staff = 1, voice = 1) =>
    `<note>${extra}<pitch><step>${step}</step>${alter ? `<alter>${alter}</alter>` : ''}<octave>4</octave></pitch><duration>1</duration><voice>${voice}</voice><type>quarter</type><staff>${staff}</staff></note>`;

  it('writes an accidental only where the key and the measure do not give it', () => {
    const xml = keyed(n('F', '1') + n('F') + n('F') + n('F', '1'));
    const compact = toCompact(xml);
    const measures = compact.split('\n').filter((l) => /^\d*:/.test(l));
    expect(measures[1]).toMatch(/^:[a-oA-G][^ ]* h= h h#$/);
    expect(parseMusicXml(fromCompact(compact))).toEqual(parseMusicXml(xml));
  });

  it('lets a chord take the ties of its first note', () => {
    const tie = (type: string) => `<tie type="${type}"/>`;
    const chord = (type: string) =>
      n('C', '', '').replace('<duration>1</duration>', `<duration>1</duration>${tie(type)}`) +
      n('E', '', '<chord/>').replace('<duration>1</duration>', `<duration>1</duration>${tie(type)}`);
    const xml = keyed(chord('start') + chord('stop') + n('G') + n('A'));
    const compact = toCompact(xml);
    expect(compact).not.toMatch(/\^[a-o][^ ]*,k/);
    expect(parseMusicXml(fromCompact(compact))).toEqual(parseMusicXml(xml));
  });

  it('keeps each layer of a measure on the voice and staff it had before', () => {
    const body = n('C') + n('D') + n('E') + n('F', '1') + '<backup><duration>4</duration></backup>' + [0, 1, 2, 3].map(() => n('C', '', '', 2, 2)).join('');
    const compact = toCompact(keyed(body));
    const second = compact.split('\n').filter((l) => /^\d*:/.test(l))[1]!;
    expect(second).toContain(' - ');
    expect(second).not.toMatch(/,[vs]\d/);
    expect(parseMusicXml(fromCompact(compact))).toEqual(parseMusicXml(keyed(body)));
  });
});
