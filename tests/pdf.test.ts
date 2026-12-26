// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseMusicXml } from '../src/import';
import { PDF_ZOOM, pdfFileName, showSubtitle } from '../src/notation/pdf-export';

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

  it('draws the music at a size for reading, and no subtitle that repeats the title', () => {
    // OSMD draws a staff about 10.6 mm tall at zoom 1 on A4: 0.7 gives about 7.4 mm.
    expect(10.6 * PDF_ZOOM).toBeGreaterThan(7);
    expect(10.6 * PDF_ZOOM).toBeLessThan(8);
    expect(showSubtitle('<work><work-title>Baba Yetu</work-title></work><movement-title>Baba Yetu</movement-title>')).toBe(false);
    expect(showSubtitle('<work><work-title>Missa</work-title></work><movement-title>Kyrie</movement-title>')).toBe(true);
    expect(showSubtitle('<work><work-title>Missa</work-title></work>')).toBe(false);
  });
});
