// A4 sheet with QR codes of a score link, to print: each code drawn as
// vector squares, so it stays sharp on any printer. Loaded only when a
// sheet is made (it brings qrcode-generator, MIT, and jsPDF).
import qrcode from 'qrcode-generator';
import { jsPDF } from 'jspdf';

/** Width of the printable square that holds a code, quiet zone included (mm). */
export const QR_BOX_MM = 160;
/**
 * Smallest printed module (mm). Phone cameras read 1 mm modules from about
 * 20 to 40 cm, and an ordinary 300 dpi printer draws each with about 12
 * dots, so it stays crisp. A link that needs smaller modules is split.
 */
export const QR_MIN_MODULE_MM = 1;
/** White margin around a code, in modules (the standard's quiet zone). */
export const QR_QUIET_MODULES = 4;
/** Most modules across a code can have and still print at the minimum size. */
export const QR_MAX_MODULES = Math.floor(QR_BOX_MM / QR_MIN_MODULE_MM) - 2 * QR_QUIET_MODULES;

/** Dark modules of the QR code of text, row by row (error correction M, about 15%). */
export function qrModules(text: string, level: 'L' | 'M' = 'M'): boolean[][] {
  const code = qrcode(0, level);
  code.addData(text, 'Byte');
  code.make();
  const n = code.getModuleCount();
  return Array.from({ length: n }, (_, row) => Array.from({ length: n }, (_, col) => code.isDark(row, col)));
}

/**
 * The code for text with modules of at least QR_MIN_MODULE_MM: error
 * correction M (about 15% may be damaged), or L (about 7%, plenty for clean
 * paper) when M would need smaller modules. Null when neither fits.
 */
export function printableCode(text: string): boolean[][] | null {
  for (const level of ['M', 'L'] as const) {
    try {
      const modules = qrModules(text, level);
      if (modules.length <= QR_MAX_MODULES) return modules;
    } catch {
      // longer than any code of this level holds
    }
  }
  return null;
}

/** Whether text fits in one code with modules of at least QR_MIN_MODULE_MM. */
export function fitsOneCode(text: string): boolean {
  return printableCode(text) !== null;
}

/** Horizontal runs of dark modules, so a code is a few hundred rectangles. */
export function darkRuns(modules: boolean[][]): Array<{ row: number; col: number; length: number }> {
  const runs: Array<{ row: number; col: number; length: number }> = [];
  modules.forEach((line, row) => {
    let start = -1;
    for (let col = 0; col <= line.length; col++) {
      const dark = col < line.length && line[col];
      if (dark && start < 0) start = col;
      else if (!dark && start >= 0) {
        runs.push({ row, col: start, length: col - start });
        start = -1;
      }
    }
  });
  return runs;
}

export interface QrSheetRequest {
  title: string;
  composer: string;
  /** One page per code: its heading (such as "Parte 1 de 2: Soprano") and link. */
  pages: Array<{ heading: string; link: string }>;
  /** Line under each code (such as "Aponte a câmera do celular"). */
  caption: string;
  /** Line for a piece in several codes (read them all). */
  joinHint: string;
  /** Address of the Chorus site, written under the code beside the logo. */
  site: string;
}

/** Points of an ellipse (or an arc of one) rotated by deg, for a polygon. */
function ellipsePoints(cx: number, cy: number, rx: number, ry: number, deg = 0, from = 0, to = 2 * Math.PI, steps = 32): Array<[number, number]> {
  const r = (deg * Math.PI) / 180;
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = from + ((to - from) * i) / steps;
    const x = rx * Math.cos(a);
    const y = ry * Math.sin(a);
    return [cx + x * Math.cos(r) - y * Math.sin(r), cy + x * Math.sin(r) + y * Math.cos(r)] as [number, number];
  });
}

/** A filled polygon through points (mm). */
function polygon(pdf: jsPDF, points: Array<[number, number]>): void {
  const [first, ...rest] = points;
  if (!first) return;
  let [px, py] = first;
  const deltas = rest.map(([x, y]) => {
    const d = [x - px, y - py];
    [px, py] = [x, y];
    return d;
  });
  pdf.lines(deltas, first[0], first[1], [1, 1], 'F', true);
}

/**
 * The Chorus icon (public/icons/chorus.svg, a choir under a staff with one
 * note) drawn as vector shapes, size mm wide, top left at x, y.
 */
export function drawLogo(pdf: jsPDF, x: number, y: number, size: number): void {
  const k = size / 90; // the icon is drawn on a 90 × 90 grid
  const at = (px: number, py: number): [number, number] => [x + px * k, y + py * k];
  pdf.setFillColor(27, 58, 82);
  pdf.roundedRect(x, y, size, size, 20 * k, 20 * k, 'F');
  // Staff lines: white at 70% over the blue.
  pdf.setDrawColor(187, 196, 203);
  pdf.setLineWidth(1.5 * k);
  for (let line = 12; line <= 40; line += 7) pdf.line(...at(12, line), ...at(78, line));
  pdf.setFillColor(62, 207, 142);
  polygon(pdf, ellipsePoints(42, 29.5, 5.5, 4, -20).map(([px, py]) => at(px, py)));
  pdf.rect(...at(45.3, 6), 2.5 * k, 23 * k, 'F');
  pdf.setFillColor(255, 255, 255);
  for (const [cx, cy, r, body] of [[22, 58, 6, 10], [68, 58, 6, 10], [45, 55, 6.5, 11.5]] as const) {
    pdf.circle(...at(cx, cy), r * k, 'F');
    polygon(pdf, ellipsePoints(cx, 80, body, body, 0, Math.PI, 2 * Math.PI).map(([px, py]) => at(px, py)));
  }
}

/** The sheet as a PDF: an A4 page per code, title on top, code in the middle. */
export function buildQrSheet(request: QrSheetRequest): Blob {
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  const pageWidth = 210;
  const left = (pageWidth - QR_BOX_MM) / 2;
  request.pages.forEach((page, index) => {
    if (index > 0) pdf.addPage();
    let y = 28;
    pdf.setTextColor(0);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(24);
    const title = pdf.splitTextToSize(request.title || 'Chorus', QR_BOX_MM) as string[];
    pdf.text(title.slice(0, 2), pageWidth / 2, y, { align: 'center' });
    y += 10 * Math.min(2, title.length);
    if (request.composer) {
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(14);
      pdf.text(request.composer, pageWidth / 2, y, { align: 'center', maxWidth: QR_BOX_MM });
      y += 9;
    }
    if (page.heading) {
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(16);
      pdf.text(page.heading, pageWidth / 2, y + 2, { align: 'center', maxWidth: QR_BOX_MM });
      y += 9;
    }
    // The code: its modules as black squares, quiet zone left white.
    // A part too long even alone is drawn as densely as a code goes.
    const modules = printableCode(page.link) ?? qrModules(page.link, 'L');
    const size = modules.length + 2 * QR_QUIET_MODULES;
    const module = QR_BOX_MM / size;
    const top = y + 2;
    pdf.setFillColor(0, 0, 0);
    for (const run of darkRuns(modules)) {
      // A hair wider than the module, so neighbouring squares leave no seam.
      pdf.rect(left + (run.col + QR_QUIET_MODULES) * module, top + (run.row + QR_QUIET_MODULES) * module, run.length * module + 0.02, module + 0.02, 'F');
    }
    y = top + QR_BOX_MM + 6;
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(15);
    pdf.text(request.caption, pageWidth / 2, y, { align: 'center', maxWidth: QR_BOX_MM });
    if (request.pages.length > 1) {
      pdf.setFontSize(12);
      pdf.text(request.joinHint, pageWidth / 2, y + 8, { align: 'center', maxWidth: QR_BOX_MM });
    }
    // The Chorus logo and the site's address, centred together at the foot.
    const logo = 12;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(14);
    pdf.setTextColor(27, 58, 82);
    const siteWidth = pdf.getTextWidth(request.site);
    const rowLeft = (pageWidth - (logo + 4 + siteWidth)) / 2;
    const rowTop = 297 - 18 - logo;
    drawLogo(pdf, rowLeft, rowTop, logo);
    pdf.text(request.site, rowLeft + logo + 4, rowTop + logo / 2, { baseline: 'middle' });
  });
  return pdf.output('blob');
}

/** File name of the sheet, from the score's title. */
export function qrFileName(title: string, suffix: string): string {
  return `${[title || 'Chorus', suffix].join(' - ').replace(/[\\/:*?"<>|]+/g, '_').trim()}.pdf`;
}
