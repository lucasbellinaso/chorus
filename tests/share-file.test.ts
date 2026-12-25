// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { parseMusicXml } from '../src/import';
import { describe, expect, it } from 'vitest';
import { buildScoreLink, decodeScore, encodeScore, minifyMusicXml } from '../src/share/link';
import { buildShareFile, isShareFile, scoreFromShareFile, shareFileName } from '../src/share/share-file';

const text = { open: 'Abrir no Chorus', intro: 'Toque no botão.', hint: 'Ou use Abrir partitura.' };

describe('share file', () => {
  it('carries the whole score in an ordinary link and reads it back', async () => {
    const xml = readFileSync('tests/fixtures/satb-piano-violin.musicxml', 'utf8');
    const link = buildScoreLink('https://lucasbellinaso.github.io/chorus/', await encodeScore(xml), 'Ave <Verum> & "Corpus"');
    const html = buildShareFile({ link, title: 'Ave <Verum> & "Corpus"', composer: 'Mozart', parts: ['Soprano', 'Contralto'], lang: 'pt', text });
    expect(html).toContain('href="https://lucasbellinaso.github.io/chorus/?title=');
    expect(html).toContain('Ave &lt;Verum&gt; &amp; &quot;Corpus&quot;');
    expect(html).not.toMatch(/<script[^>]+src=|<link[^>]+href=|<img/); // nothing from elsewhere
    const payload = scoreFromShareFile(html);
    expect(payload).toMatch(/^s4\./);
    expect(parseMusicXml((await decodeScore(`#${payload}`)).xml)).toEqual(parseMusicXml(xml));
    expect(isShareFile(new TextEncoder().encode(html), 'x.bin')).toBe(true);
  });

  it('names the file after the piece', () => {
    expect(shareFileName('Baba Yetu')).toBe('Baba Yetu - Chorus.html');
    expect(shareFileName('A/B: "c"')).toBe('A B c - Chorus.html');
    expect(shareFileName('  ')).toBe('Partitura - Chorus.html');
  });

  it('finds no score in another page', () => {
    expect(scoreFromShareFile('<!DOCTYPE html><a href="https://example.com/#x">x</a>')).toBeNull();
  });
});
