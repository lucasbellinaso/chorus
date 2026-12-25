// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMusicXml } from '../src/import';
import { pdfFileName } from '../src/notation/pdf-export';

describe('PDF export', () => {
  const score = parseMusicXml(readFileSync('tests/fixtures/satb-synthetic.musicxml', 'utf8'));

  it('names the file after the title and the chosen voices', () => {
    expect(pdfFileName(score)).toBe('Chorus synthetic SATB fixture.pdf');
    expect(pdfFileName(score, ['PT'])).toBe('Chorus synthetic SATB fixture - Tenor.pdf');
  });

  it('keeps file names safe on every system', () => {
    expect(pdfFileName({ ...score, title: 'Ave / Verum: "1605"?' }, [])).toBe('Ave _ Verum_ _1605_.pdf');
    expect(pdfFileName({ ...score, title: '' })).toBe('Chorus.pdf');
  });
});
