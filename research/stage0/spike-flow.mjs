// Flow Mode comparison on a longer fixture: one-line layout, render time and per-note colouring.
// OSMD runs in jsdom with fake text metrics: system counts and timings are indicative only.
import { JSDOM } from 'jsdom';
import fs from 'node:fs';
import createVerovioModule from 'verovio/wasm';
import { VerovioToolkit } from 'verovio/esm';
const file = process.argv[2];
const xml = fs.readFileSync(file, 'utf8');

const dom = new JSDOM('<!doctype html><html><body><div id="c"></div></body></html>', { pretendToBeVisual: true });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, DOMParser: dom.window.DOMParser, XMLSerializer: dom.window.XMLSerializer, HTMLAnchorElement: dom.window.HTMLAnchorElement, HTMLCanvasElement: dom.window.HTMLCanvasElement, SVGElement: dom.window.SVGElement, Element: dom.window.Element });
try { Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true }); } catch {}
dom.window.SVGElement.prototype.getBBox = function () { return { x: 0, y: 0, width: (this.textContent || '').length * 6, height: 10 }; };
dom.window.HTMLCanvasElement.prototype.getContext = function () { return { font: '', measureText: t => ({ width: String(t).length * 6 }), fillText(){}, save(){}, restore(){}, scale(){}, beginPath(){}, moveTo(){}, lineTo(){}, stroke(){}, fill(){}, fillRect(){}, clearRect(){}, setLineDash(){}, rect(){}, arc(){}, bezierCurveTo(){}, quadraticCurveTo(){}, closePath(){}, createLinearGradient(){ return { addColorStop(){} }; } }; };
dom.window.HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,';
const container = document.getElementById('c');
Object.defineProperty(container, 'offsetWidth', { value: 800 });
const mod = await import('opensheetmusicdisplay');
const OSMD = mod.OpenSheetMusicDisplay || mod.default?.OpenSheetMusicDisplay;

for (const horizontal of [false, true]) {
  container.innerHTML = '';
  const osmd = new OSMD(container, { backend: 'svg', autoResize: false, drawTitle: false, renderSingleHorizontalStaffline: horizontal });
  await osmd.load(xml);
  let t = performance.now(); osmd.render(); const tRender = performance.now() - t;
  const systems = osmd.GraphicSheet.MusicPages.reduce((n, p) => n + p.MusicSystems.length, 0);
  const svgEl = container.querySelector('svg');
  // colour every note under the cursor at step 5 by editing its SVG group (no re-render)
  osmd.cursor.show(); osmd.cursor.reset(); for (let i = 0; i < 5; i++) osmd.cursor.next();
  t = performance.now(); let coloured = 0;
  for (const g of osmd.cursor.GNotesUnderCursor()) { const el = g.getSVGGElement(); if (el) { el.querySelectorAll('path').forEach(p => p.setAttribute('fill', '#d33')); coloured++; } }
  const tColour = performance.now() - t;
  // colour through the model API and re-render (what OSMD documents)
  for (const g of osmd.cursor.GNotesUnderCursor()) g.sourceNote.NoteheadColor = '#d33';
  t = performance.now(); osmd.render(); const tRerender = performance.now() - t;
  console.log(`OSMD horizontal=${horizontal}: systems ${systems}, svg width ${svgEl?.getAttribute('width')}, render ${tRender.toFixed(0)} ms, colour ${coloured} notes via SVG ${tColour.toFixed(1)} ms, colour via NoteheadColor + render ${tRerender.toFixed(0)} ms`);
}

const tk = new VerovioToolkit(await createVerovioModule());
for (const breaks of ['auto', 'none']) {
  tk.setOptions({ breaks, pageWidth: 2000, scale: 40, xmlIdSeed: 1 });
  tk.loadData(xml);
  let t = performance.now(); const svg = tk.renderToSVG(1); const tRender = performance.now() - t;
  const systems = (svg.match(/class="system"/g) || []).length;
  const tm = tk.renderToTimemap();
  // colour the notes sounding at entry 5 by editing the SVG in a DOM
  const d = new JSDOM(svg, { contentType: 'image/svg+xml' }).window.document;
  t = performance.now(); let coloured = 0;
  for (const id of tm[5].on || []) { const el = d.getElementById(id); if (el) { el.setAttribute('fill', '#d33'); coloured++; } }
  console.log(`Verovio breaks=${breaks}: pages ${tk.getPageCount()}, systems ${systems}, svg width ${svg.match(/<svg[^>]*width="([^"]+)"/)[1]}, render ${tRender.toFixed(0)} ms, colour ${coloured} notes via SVG ${(performance.now() - t).toFixed(1)} ms`);
}
{ // lyrics and glyph coverage in OSMD single-line mode
  container.innerHTML = '';
  const osmd = new OSMD(container, { backend: 'svg', autoResize: false, drawTitle: false, renderSingleHorizontalStaffline: true });
  await osmd.load(xml); osmd.render();
  const texts = [...container.querySelectorAll('text')].map(t => t.textContent);
  let withSvg = 0, total = 0; osmd.cursor.show(); osmd.cursor.reset();
  while (!osmd.cursor.iterator.EndReached) { for (const g of osmd.cursor.GNotesUnderCursor()) { total++; if (g.getSVGGElement()) withSvg++; } osmd.cursor.next(); }
  console.log(`OSMD single line: ${texts.filter(t => ['A','ve','rum','cor','pus','na'].includes(t)).length} lyric texts drawn, ${withSvg}/${total} notes and rests with an SVG group`);
}
