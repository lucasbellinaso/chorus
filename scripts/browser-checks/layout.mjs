// Screenshots and measures the score box with one and two voices in Só a
// minha voz, on phone sizes held upright and sideways and on a computer.
// Pictures go to OUT (default /tmp/chorus-layout); they show the score, so
// keep pictures of protected editions out of the repository and PRs.
import { mkdirSync } from 'node:fs';
import { launch, newPage, openScore, menuButton } from './lib.mjs';

const OUT = process.env.OUT ?? '/tmp/chorus-layout';
mkdirSync(OUT, { recursive: true });
const sizes = (process.env.SIZES ?? '360x640,393x780,430x932,640x360,780x393,932x430,1280x800').split(',').map((s) => s.split('x').map(Number));
const layouts = (process.env.LAYOUTS ?? 'flow,page').split(',');
const browser = await launch();
const rows = [];
for (const size of sizes) {
  for (const layout of layouts) {
    for (const voices of [['Soprano'], ['Soprano', 'Contralto']]) {
      const { ctx, page, errors } = await newPage(browser, size);
      await openScore(page);
      await page.locator('.save-prompt .button').first().click().catch(() => {});
      if (layout === 'page') {
        await menuButton(page).click();
        await page.locator('#chorus-menu [role=menuitemradio]').nth(1).click();
        await page.waitForTimeout(1500);
      }
      for (const v of voices) await page.locator(`.voice-picker button.chip[aria-label="${v}"]`).click();
      await page.locator('.voice-picker button.only-mine').click();
      await page.waitForTimeout(1500);
      const m = await page.evaluate(() => {
        const box = document.querySelector('.sheet').getBoundingClientRect();
        const staves = [...document.querySelectorAll('.sheet svg .vf-stave')].map((s) => s.getBoundingClientRect()).filter((r) => r.height > 0 && r.bottom > box.top && r.top < box.bottom);
        const used = staves.length ? Math.max(...staves.map((r) => r.bottom)) - box.top + 40 : 0; // + lyrics under the last staff
        return { box: `${Math.round(box.width)}×${Math.round(box.height)}`, used: Math.min(100, Math.round((100 * used) / box.height)), pageScroll: document.documentElement.scrollHeight > innerHeight + 1 };
      });
      await page.screenshot({ path: `${OUT}/${size.join('x')}-${layout}-${voices.length}v.png` });
      rows.push({ size: size.join('×'), layout, voices: voices.length, ...m, errors: errors.length });
      await ctx.close();
    }
  }
}
console.table(rows);
await browser.close();
