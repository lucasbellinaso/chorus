// webmscore 1.2.1 in Node 22: hide the global fetch and navigator that this 2023 build does not expect.
globalThis.fetch = undefined;
Object.defineProperty(globalThis, 'navigator', { value: {}, writable: true, configurable: true });
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const WebMscore = require('webmscore');
const [file, soundfont] = process.argv.slice(2);
const t0 = performance.now();
await WebMscore.ready;
console.log('ready ms', (performance.now() - t0).toFixed(0));
const score = await WebMscore.load('musicxml', new Uint8Array(fs.readFileSync(file)));
console.log('pages', await score.npages());
const svg = await score.saveSvg(0);
fs.mkdirSync('out', { recursive: true }); fs.writeFileSync('out/webmscore-page1.svg', svg);
console.log('svg Note paths', (svg.match(/class="Note"/g) || []).length, 'Lyrics', (svg.match(/class="Lyrics"/g) || []).length, 'elements with id', (svg.match(/ id="/g) || []).length);
for (const k of ['measurePositions', 'segmentPositions']) {
  try { const p = await score[k](); console.log(k, p.elements.length, 'events', JSON.stringify(p.events)); }
  catch (e) { console.log(k, 'FAILED', String(e).slice(0, 80)); }
}
if (soundfont) {
  await score.setSoundFont(new Uint8Array(fs.readFileSync(soundfont)));
  const next = await score.synthAudio(0); let chunks = 0, last;
  do { last = await next(); chunks++; } while (!last.done);
  console.log('synth chunks', chunks, 'end s', last.endTime.toFixed(2), '(one mixed stereo stream)');
}
// Round trip: MusicXML -> MSCZ -> MusicXML
const mscz = await score.saveMsc('mscz');
const back = await (await WebMscore.load('mscz', mscz)).saveXml();
console.log('round trip notes', (back.match(/<note[ >]/g) || []).length, 'lyric texts', (back.match(/<text[ >]/g) || []).length, 'ties', (back.match(/<tie type/g) || []).length);
