// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMusicXml } from '../src/import';
import { MAX_LINK_LENGTH, buildScoreLink, shareMessage, titleSlug, decodeScore, encodeScore, fromBase64Url, hasScoreInFragment, minifyMusicXml, toBase64Url } from '../src/share/link';

const satb = readFileSync('tests/fixtures/satb-synthetic.musicxml', 'utf8');
const satb32 = readFileSync('tests/fixtures/satb-synthetic-32bars.musicxml', 'utf8');

describe('score links', () => {
  it('round-trips the fixture to exactly the same score', async () => {
    const payload = await encodeScore(satb);
    expect(payload.startsWith('s1.')).toBe(true);
    expect(payload).toMatch(/^s1\.[A-Za-z0-9_-]+$/);
    const xml = await decodeScore(`#${payload}`);
    expect(parseMusicXml(xml)).toEqual(parseMusicXml(satb));
  });

  it('keeps short SATB scores well under the link limit', async () => {
    const short = buildScoreLink('https://lucasbellinaso.github.io/chorus/?lang=pt', await encodeScore(satb));
    const long = buildScoreLink('https://lucasbellinaso.github.io/chorus/', await encodeScore(satb32));
    console.info(`link length: 4 bars ${short.length} chars (MusicXML ${satb.length}); 32 bars ${long.length} chars (MusicXML ${satb32.length})`);
    expect(short.length).toBeLessThan(3000);
    expect(long.length).toBeLessThan(MAX_LINK_LENGTH);
  });

  it('drops layout and print data but keeps the music', () => {
    const xml = `<?xml version="1.0"?><!DOCTYPE score-partwise PUBLIC "x" "y"><!-- c --><score-partwise version="4.0">
      <identification><rights>CC0</rights><encoding><software>X</software></encoding></identification>
      <defaults><scaling/></defaults><credit page="1"><credit-words>T</credit-words></credit>
      <part-list><score-part id="P1"><part-name>S</part-name></score-part></part-list>
      <part id="P1"><measure number="1" width="200"><print new-system="yes"/>
        <note default-x="12" default-y="-5"><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration>
        <lyric default-y="-80" number="1"><text>la</text></lyric></note></measure></part></score-partwise>`;
    const min = minifyMusicXml(xml);
    expect(min).not.toMatch(/DOCTYPE|<!--|default-[xy]|<print|<defaults|<credit|<encoding|>\s+</);
    expect(min).toContain('<rights>CC0</rights>');
    expect(min).toContain('<text>la</text>');
    expect(parseMusicXml(min)).toEqual(parseMusicXml(xml));
  });

  it('recognizes score fragments and rejects damaged ones', async () => {
    expect(hasScoreInFragment('#s1.abc')).toBe(true);
    expect(hasScoreInFragment('#section-2')).toBe(false);
    expect(hasScoreInFragment('')).toBe(false);
    await expect(decodeScore('#s1.AAAA')).rejects.toMatchObject({ code: 'zip-invalid' });
    await expect(decodeScore('#s1.%%%')).rejects.toMatchObject({ code: 'zip-invalid' });
    await expect(decodeScore('#other')).rejects.toMatchObject({ code: 'not-xml' });
  });

  it('encodes base64url without padding and decodes it back', () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    const text = toBase64Url(bytes);
    expect(text).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(Array.from(fromBase64Url(text))).toEqual(Array.from(bytes));
  });

  it('replaces any existing fragment and keeps the query', () => {
    expect(buildScoreLink('https://x.example/chorus/?lang=es#old', 's1.Q')).toBe('https://x.example/chorus/?lang=es#s1.Q');
  });
});

describe('share message', () => {
  it('puts a readable title in the link without touching the score after #', () => {
    expect(titleSlug('Ave Verum Corpus (K. 618)')).toBe('ave-verum-corpus-k-618');
    expect(titleSlug('Ó Jesus, alegria dos homens')).toBe('o-jesus-alegria-dos-homens');
    expect(buildScoreLink('https://x.example/chorus/', 's1.Q', 'Ave Verum')).toBe('https://x.example/chorus/?title=ave-verum#s1.Q');
    expect(buildScoreLink('https://x.example/chorus/', 's1.Q', '***')).toBe('https://x.example/chorus/#s1.Q');
  });

  it('starts with the piece in WhatsApp bold, then the composer, then the link', () => {
    expect(shareMessage('Ave Verum Corpus', 'William Byrd', 'https://l', 'Ensaio no Chorus:')).toBe('*Ave Verum Corpus*\nWilliam Byrd\nEnsaio no Chorus: https://l');
    expect(shareMessage('Ave *Verum*', '', 'https://l', 'Rehearse on Chorus:')).toBe('*Ave Verum*\nRehearse on Chorus: https://l');
    expect(shareMessage('', '', 'https://l', 'Lead:')).toBe('Lead: https://l');
  });
});
