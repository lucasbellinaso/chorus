// PDF of the score for printing or sending, made on the device: OSMD draws
// the chosen parts on A4 pages, and jsPDF + svg2pdf.js (both MIT) turn each
// page's SVG into vector PDF pages. Everything is loaded only when someone
// asks for a PDF, and nothing leaves the device until they save or share it.
import type { Score } from '../model/score';

const A4_WIDTH_MM = 210;
const A4_HEIGHT_MM = 297;
const PAGE_WIDTH_PX = 794; // A4 width at 96 px per inch
/**
 * Size of the music on the page. At OSMD's own size a staff is about 10.6 mm
 * tall on A4, so a page held two or three systems. At 0.7 it is about
 * 7.4 mm, still a little larger than most printed choral scores (6 to 7 mm),
 * so it stays easy to read for older singers.
 */
export const PDF_ZOOM = 0.7;

export interface PdfRequest {
  xml: string;
  score: Score;
  /** Parts to include; empty or undefined for all. */
  partIds?: string[];
}

/** File name: title plus the chosen parts, safe for every system. */
export function pdfFileName(score: Score, partIds?: string[]): string {
  const names = partIds?.length ? score.parts.filter((p) => partIds.includes(p.id)).map((p) => p.name) : [];
  const base = [score.title || 'Chorus', ...names].join(' - ');
  return `${base.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'Chorus'}.pdf`;
}

/**
 * Whether to draw the movement title under the title: not when it only
 * repeats it, as MuseScore files often do.
 */
export function showSubtitle(xml: string): boolean {
  const text = (tag: string) => new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(xml)?.[1]?.trim() ?? '';
  const work = text('work-title');
  const movement = text('movement-title');
  return !!movement && movement !== work;
}

/** Builds the PDF and returns it as a Blob. */
export async function buildScorePdf(request: PdfRequest): Promise<Blob> {
  const [{ OpenSheetMusicDisplay }, { jsPDF }, { svg2pdf }] = await Promise.all([
    import('opensheetmusicdisplay'),
    import('jspdf'),
    import('svg2pdf.js'),
  ]);
  // Off-screen box with the page width; OSMD lays out the pages inside it.
  const box = document.createElement('div');
  box.style.cssText = `position:fixed;left:-20000px;top:0;width:${PAGE_WIDTH_PX}px;visibility:hidden;`;
  document.body.append(box);
  try {
    const osmd = new OpenSheetMusicDisplay(box, {
      backend: 'svg',
      autoResize: false,
      pageFormat: 'A4_P',
      pageBackgroundColor: '#FFFFFF',
      drawTitle: true,
      drawSubtitle: showSubtitle(request.xml),
      drawComposer: true,
      drawLyricist: true,
      drawCredits: true,
      drawPartNames: true,
      followCursor: false,
      disableCursor: true,
    });
    await osmd.load(request.xml);
    osmd.Zoom = PDF_ZOOM;
    const wanted = new Set(request.partIds ?? []);
    if (wanted.size > 0) {
      request.score.parts.forEach((part, i) => {
        const instrument = osmd.Sheet.Instruments[i];
        if (instrument) instrument.Visible = wanted.has(part.id);
      });
    }
    osmd.render();
    const pages = [...box.querySelectorAll('svg')];
    if (pages.length === 0) throw new Error('no pages drawn');
    const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
    pdf.setProperties({ title: request.score.title || 'Chorus', creator: 'Chorus' });
    for (const [i, page] of pages.entries()) {
      if (i > 0) pdf.addPage('a4', 'portrait');
      await svg2pdf(page, pdf, { x: 0, y: 0, width: A4_WIDTH_MM, height: A4_HEIGHT_MM });
    }
    return pdf.output('blob');
  } finally {
    box.remove();
  }
}
