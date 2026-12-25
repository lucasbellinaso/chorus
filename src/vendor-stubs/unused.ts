// jsPDF can load html2canvas, canvg and DOMPurify for its HTML and canvas
// features, which Chorus does not use. Vite maps them to this module so the
// site does not ship them (see vite.config.ts).
export default function unused(): never {
  throw new Error('This jsPDF feature is not included in Chorus.');
}
