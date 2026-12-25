import { JSDOM } from 'jsdom';
import fs from 'node:fs';
const dom = new JSDOM('<!doctype html><html><body><div id="c"></div></body></html>', { pretendToBeVisual: true });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, DOMParser: dom.window.DOMParser, XMLSerializer: dom.window.XMLSerializer, HTMLAnchorElement: dom.window.HTMLAnchorElement, HTMLCanvasElement: dom.window.HTMLCanvasElement, SVGElement: dom.window.SVGElement, Element: dom.window.Element });
try { Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true }); } catch {}
// jsdom has no layout: provide crude text metrics so VexFlow can measure
dom.window.SVGElement.prototype.getBBox = function () { const t = (this.textContent||''); return { x: 0, y: 0, width: t.length * 6, height: 10 }; };
dom.window.HTMLCanvasElement.prototype.getContext = function(){ return { font: '', measureText: t => ({ width: String(t).length * 6 }), fillText(){}, save(){}, restore(){}, scale(){}, beginPath(){}, moveTo(){}, lineTo(){}, stroke(){}, fill(){}, fillRect(){}, clearRect(){}, setLineDash(){}, rect(){}, arc(){}, bezierCurveTo(){}, quadraticCurveTo(){}, closePath(){}, createLinearGradient(){ return { addColorStop(){} }; } }; };
dom.window.HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,';
const container = document.getElementById('c');
Object.defineProperty(container, 'offsetWidth', { value: 1200 });
const mod = await import('opensheetmusicdisplay'); const OpenSheetMusicDisplay = mod.OpenSheetMusicDisplay || mod.default?.OpenSheetMusicDisplay;
const xml = fs.readFileSync(process.argv[2], 'utf8');
for (const horizontal of [false, true]) {
  container.innerHTML = '';
  const osmd = new OpenSheetMusicDisplay(container, { backend: 'svg', autoResize: false, drawTitle: true, renderSingleHorizontalStaffline: horizontal, followCursor: false });
  await osmd.load(xml);
  osmd.render();
  const svg = container.innerHTML;
  const systems = osmd.GraphicSheet.MusicPages.reduce((n,p)=>n+p.MusicSystems.length,0);
  console.log('horizontal', horizontal, 'systems', systems, 'svg bytes', svg.length, 'stavenote groups', (svg.match(/class="vf-stavenote"/g)||[]).length);
  if (horizontal) { fs.mkdirSync('out', { recursive: true }); fs.writeFileSync('out/osmd-horizontal.svg', svg); }
  // walk with the cursor: timestamp + notes + glyph elements
  osmd.cursor.show(); osmd.cursor.reset();
  let steps = 0, withSvg = 0, lyricSteps = 0;
  const log = [];
  while (!osmd.cursor.iterator.EndReached) {
    const ts = osmd.cursor.iterator.currentTimeStamp.RealValue;
    const gnotes = osmd.cursor.GNotesUnderCursor();
    for (const g of gnotes) { if (g.getSVGGElement && g.getSVGGElement()) withSvg++; }
    const voices = osmd.cursor.iterator.CurrentVoiceEntries.map(v => v.ParentSourceStaffEntry.ParentStaff.ParentInstrument.Name + ':' + v.Notes.map(n=>n.isRest()?'rest':n.Pitch.ToString()).join('/') + (v.LyricsEntries.size()? '['+v.LyricsEntries.values().map(l=>l.Text).join(',')+']':''));
    if (steps < 4) log.push(ts + ' ' + voices.join(' '));
    steps++; osmd.cursor.next();
  }
  console.log(' cursor steps', steps, 'graphical notes with SVG <g>', withSvg); if (!horizontal) console.log(' ' + log.join('\n '));
}
