import createVerovioModule from 'verovio/wasm';
import { VerovioToolkit } from 'verovio/esm';
import fs from 'node:fs';
const file = process.argv[2];
const t0 = performance.now();
const M = await createVerovioModule();
const tk = new VerovioToolkit(M);
const tInit = performance.now() - t0;
console.log('verovio version', tk.getVersion(), 'init ms', tInit.toFixed(0));
tk.setOptions({ breaks: 'none', adjustPageWidth: true, pageHeight: 60000, scale: 40 });
const ok = tk.loadData(fs.readFileSync(file, 'utf8'));
console.log('loadData', ok, 'pages', tk.getPageCount());
const svg = tk.renderToSVG(1);
fs.mkdirSync('out', { recursive: true }); fs.writeFileSync('out/verovio-horizontal.svg', svg);
const ids = [...svg.matchAll(/<g id="([^"]+)" class="note"/g)].map(m=>m[1]);
const sylls = [...svg.matchAll(/class="syl"/g)].length;
const staffs = [...svg.matchAll(/class="staff"/g)].length;
const w = svg.match(/<svg[^>]*width="([^"]+)"/)[1];
console.log('svg width', w, 'note glyph groups', ids.length, 'syl', sylls, 'staff groups', staffs);
const tm = tk.renderToTimemap({ includeMeasures: true, includeRests: true });
console.log('timemap entries', tm.length);
console.log(JSON.stringify(tm.slice(0,4)));
// event->glyph and time->glyph
const first = ids[0];
console.log('times for', first, JSON.stringify(tk.getTimesForElement(first)));
console.log('elements at 2500ms', JSON.stringify(tk.getElementsAtTime(2500)));
const attr = tk.getElementAttr(first); console.log('attr', JSON.stringify(attr));
const midi = tk.renderToMIDI(); console.log('midi base64 length', midi.length);
// tempo change check: last timemap entry time
console.log('last entry', JSON.stringify(tm[tm.length-1]));
// page mode for comparison
tk.setOptions({ breaks: 'auto', pageWidth: 1000, adjustPageWidth: false });
tk.redoLayout(); console.log('pages at width 1000 (portrait phone-ish)', tk.getPageCount());
fs.mkdirSync('out', { recursive: true }); fs.writeFileSync('out/verovio-page1.svg', tk.renderToSVG(1));
// Determinism of generated IDs: two fresh toolkits with the same xmlIdSeed must give the same note IDs.
const idsWithSeed = () => { const t = new VerovioToolkit(M); t.setOptions({ breaks: 'none', xmlIdSeed: 1 }); t.loadData(fs.readFileSync(file, 'utf8')); return [...t.renderToSVG(1).matchAll(/<g id="([^"]+)" class="note"/g)].map(m => m[1]).join(','); };
console.log('note IDs deterministic with xmlIdSeed', idsWithSeed() === idsWithSeed());
