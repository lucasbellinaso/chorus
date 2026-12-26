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
    // OSMD draws a staff 40 px tall at zoom 1 on an A4 page 794 px wide.
    const staffMm = (40 * PDF_ZOOM * 210) / 794;
    expect(staffMm).toBeGreaterThanOrEqual(6.5);
    expect(staffMm).toBeLessThanOrEqual(7);
    expect(showSubtitle('<work><work-title>Baba Yetu</work-title></work><movement-title>Baba Yetu</movement-title>')).toBe(false);
    expect(showSubtitle('<work><work-title>Missa</work-title></work><movement-title>Kyrie</movement-title>')).toBe(true);
    expect(showSubtitle('<work><work-title>Missa</work-title></work>')).toBe(false);
  });
});
