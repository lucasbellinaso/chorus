// Plays the score and follows what the screen shows, every frame: the bar
// number, the clock, the notes that light up and the syllables. Reports how
// far from the green playhead each note is when it starts sounding (flow
// view), the order of the bars (EXPECT_BARS="1-43,29-42,44-47" checks it,
// repeats included), and, with SCENARIO=1, changes voices, Só a minha, bars,
// pause and tempo while playing.
//   SECONDS=20 TEMPO=100 node play.mjs
import { launch, newPage, openScore } from './lib.mjs';

const seconds = Number(process.env.SECONDS ?? 20);
const tempo = Number(process.env.TEMPO ?? 100);

const browser = await launch();
const { ctx, page, errors } = await newPage(browser);
await openScore(page, 'pt', `&tempo=${tempo}`);
await page.locator('.save-prompt .button').first().click().catch(() => {});
await page.evaluate(() => {
  const w = window;
  w.chorusCheck = { samples: [], onsets: [] };
  const t0 = performance.now();
  const playheadX = () => {
    const r = document.querySelector('.playhead')?.getBoundingClientRect();
    return r && r.width ? r.left + r.width / 2 : null;
  };
  // A note that lights up: where its head is, against the playhead.
  new MutationObserver((list) => {
    for (const m of list) {
      const el = m.target;
      if (!(el instanceof Element) || !el.classList.contains('chorus-active') || (m.oldValue ?? '').includes('chorus-active')) continue;
      const head = el.querySelector('.vf-notehead');
      if (!head) continue;
      requestAnimationFrame(() => {
        const x = playheadX();
        const r = head.getBoundingClientRect();
        // Rests count too, and a whole-bar rest is drawn in the middle of its
        // bar, about 70 px past the playhead: that is the usual maximum.
        if (x !== null) w.chorusCheck.onsets.push({ t: performance.now() - t0, d: r.left + r.width / 2 - x });
      });
    }
  }).observe(document.querySelector('.sheet'), { subtree: true, attributes: true, attributeFilter: ['class'], attributeOldValue: true });
  const tick = () => {
    const bar = document.querySelector('.transport-bar, .bar')?.textContent ?? '';
    const lit = [...document.querySelectorAll('.sheet .chorus-active .vf-notehead')].map((h) => Math.round(h.getBoundingClientRect().top));
    const syllables = [...document.querySelectorAll('.sheet text.chorus-active, .sheet .chorus-active text')].map((t) => t.textContent).join(' ');
    w.chorusCheck.samples.push({ t: performance.now() - t0, bar: Number(bar.match(/\d+(?=\D*\d+:\d\d)/)?.[0] ?? 0), clock: bar.match(/(\d+):(\d\d) \//)?.slice(1).map(Number) ?? null, lit, syllables });
    requestAnimationFrame(tick);
  };
  tick();
});

const marks = [];
const step = (at, name, run) => ({ at, name, run });
const click = (selector) => async () => page.locator(selector).first().click();
const scenario = process.env.SCENARIO === '1' ? [
  step(2, 'Soprano (Destacar)', click('.voice-picker button.chip[aria-label="Soprano"]')),
  step(4, '+ Contralto', click('.voice-picker button.chip[aria-label="Contralto"]')),
  step(6, 'Só a minha voz', click('.voice-picker button.only-mine')),
  step(9, '- Soprano', click('.voice-picker button.chip[aria-label="Soprano"]')),
  step(11, 'próximo compasso', click('button[aria-label="Próximo compasso"]')),
  step(13, 'compasso anterior', click('button[aria-label="Compasso anterior"]')),
  step(15, 'pausar', click('button[aria-label="Pausar"]')),
  step(16, 'tocar', click('button[aria-label="Tocar"]')),
  step(17, 'Só a minha voz desligado', click('.voice-picker button.only-mine')),
  step(18, 'andamento 150 %', async () => { await click('[aria-controls="settings-sheet"]')(); await page.locator('#tempo').fill('150'); await click('[aria-controls="settings-sheet"]')(); }),
  step(21, '+ Tenor', click('.voice-picker button.chip[aria-label="Tenor"]')),
] : [];

await page.locator('button[aria-label="Tocar"]').click();
const start = Date.now();
for (const s of scenario) {
  const wait = s.at * 1000 - (Date.now() - start);
  if (wait > 0) await page.waitForTimeout(wait);
  await s.run();
  marks.push({ name: s.name, t: await page.evaluate(() => window.chorusCheck.samples.at(-1).t) });
}
const rest = seconds * 1000 - (Date.now() - start);
if (rest > 0) await page.waitForTimeout(rest);
const { samples, onsets } = await page.evaluate(() => window.chorusCheck);
await ctx.close();
await browser.close();

const bars = [];
for (const s of samples) if (s.bar && bars.at(-1) !== s.bar) bars.push(s.bar);
// The score is drawn again when the shown voices change: the frame of that
// redraw is counted apart.
const afterRedraw = (o) => marks.some((m) => o.t >= m.t && o.t < m.t + 500);
const d = onsets.filter((o) => !afterRedraw(o)).map((o) => Math.abs(o.d)).sort((a, b) => a - b);
const redraw = onsets.filter(afterRedraw).map((o) => Math.round(Math.abs(o.d)));
const q = (f) => (d.length ? Math.round(d[Math.floor(f * (d.length - 1))]) : null);
const syllables = new Set(samples.map((s) => s.syllables).filter(Boolean)).size;
console.log(`notes reaching the playhead: ${d.length}; distance median ${q(0.5)} px, 95% ${q(0.95)} px, max ${q(1)} px${redraw.length ? `; within 0.5 s of a change: ${redraw.length}, max ${Math.max(...redraw)} px` : ''}`);
console.log(`bars in order: ${bars.join(',')}`);
console.log(`syllables lit: ${syllables}; frames: ${samples.length}`);
if (process.env.VERBOSE) for (const o of onsets) if (Math.abs(o.d) > 10) console.log(`  ${(o.t / 1000).toFixed(2)} s: ${Math.round(o.d)} px`);
for (const [i, m] of marks.entries()) {
  const next = marks[i + 1]?.t ?? samples.at(-1).t;
  const win = samples.filter((s) => s.t > m.t + 400 && s.t < next - 50);
  const rows = new Set(win.flatMap((s) => s.lit.map((y) => Math.round(y / 40))));
  console.log(`  after "${m.name}": bars ${[...new Set(win.map((s) => s.bar))].join(',')}, staves lit ≈ ${rows.size}`);
}
let failures = errors.length;
if (errors.length) console.log(`page errors: ${errors.join(' | ')}`);
if (process.env.EXPECT_BARS) {
  const expected = process.env.EXPECT_BARS.split(',').flatMap((r) => { const [a, b = a] = r.split('-').map(Number); return Array.from({ length: b - a + 1 }, (_, k) => a + k); });
  const ok = expected.every((bar, k) => bars[k] === bar);
  console.log(`bar order as expected: ${ok ? 'yes' : 'NO'}`);
  if (!ok) failures++;
}
if (q(0.95) !== null && q(0.95) > 20) failures++;
process.exit(failures ? 1 : 0);
