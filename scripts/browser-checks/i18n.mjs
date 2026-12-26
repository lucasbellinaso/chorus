// Opens a score in each language, leaves a share note on screen, switches
// the language live from the ⋮ menu, opens Minhas músicas, Ajustes and
// Sobre, and lists any text still in the old language. Exit code 1 if any.
import { foreignStrings, collectStrings, LOCALES } from './catalog.mjs';
import { launch, newPage, openScore, menuButton } from './lib.mjs';

const browser = await launch();
let failures = 0;
for (const from of LOCALES) {
  for (const to of LOCALES) {
    if (from === to) continue;
    const { ctx, page, errors } = await newPage(browser, [393, 780], from);
    await openScore(page, from);
    const menu = menuButton(page);
    // A temporary note: the share panel's "copied" (Chromium grants the clipboard).
    if (process.env.SHARE !== '0') {
      await menu.click();
      await page.locator('#chorus-menu .menu-item', { hasText: /link|enlace/i }).first().click();
      await page.waitForTimeout(2000);
    }
    await menu.click();
    await page.selectOption('#lang-select', to);
    await page.waitForTimeout(600);
    const seen = await page.evaluate(collectStrings);
    const sheets = [
      ['library', async () => page.locator('#chorus-menu [aria-controls="library-sheet"]').click()],
      ['settings', async () => { await page.keyboard.press('Escape'); await page.locator('[aria-controls="settings-sheet"]').first().click(); }],
      ['about', async () => { await page.keyboard.press('Escape'); await menu.click(); await page.locator('[aria-controls="about-sheet"]').first().click(); }],
    ];
    for (const [name, open] of sheets) {
      try {
        await open();
        await page.waitForTimeout(400);
        seen.push(...(await page.evaluate(collectStrings)).map((s) => ({ ...s, where: `${name}: ${s.where}` })));
      } catch (error) {
        console.log(`  could not open ${name}: ${String(error).split('\n')[0]}`);
      }
    }
    const bad = foreignStrings(seen, to);
    console.log(`${from} -> ${to}: ${bad.length} text(s) in another language${errors.length ? `; page errors: ${errors.join(' | ')}` : ''}`);
    for (const x of bad) console.log(`   [${x.from}] ${x.key} "${x.text}" at ${x.where}`);
    failures += bad.length + errors.length;
    await ctx.close();
  }
}
await browser.close();
process.exit(failures ? 1 : 0);
