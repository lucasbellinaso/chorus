// "Enviar link para os coralistas": checks that the clipboard holds the
// whole message with the full link, that the success note shows only after
// the copy, and that without the Clipboard API the link is shown to copy by
// hand. Chromium only (clipboard permissions). The copied link is opened in
// a new page to check that the score loads.
import { launch, newPage, openScore, menuButton, BASE } from './lib.mjs';

const browser = await launch();
let failures = 0;
for (const withoutClipboard of [false, true]) {
  const { ctx, page, errors } = await newPage(browser);
  if (withoutClipboard) await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'clipboard', { get: () => undefined }));
  // Hide the share sheet so the copy path runs, as on a computer.
  await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'share', { get: () => undefined }));
  await openScore(page);
  await menuButton(page).click();
  await page.locator('#chorus-menu .menu-item', { hasText: /link/i }).first().click();
  await page.waitForTimeout(2500);
  const shown = await page.evaluate(() => ({ note: document.querySelector('.share-panel p')?.textContent ?? '', field: document.querySelector('.share-field:not([hidden])')?.value ?? '' }));
  const clip = withoutClipboard ? '' : await page.evaluate(() => navigator.clipboard.readText());
  const link = (withoutClipboard ? shown.field : clip).match(/https?:\/\/\S+/)?.[0] ?? '';
  const ok = withoutClipboard ? shown.field.length > 0 && link.includes('#s4.') : clip.length > link.length && link.includes('#s4.') && shown.note.length > 0;
  console.log(`${withoutClipboard ? 'without Clipboard API' : 'with Clipboard API'}: ${ok ? 'ok' : 'FAILED'}; note "${shown.note}"; copied ${clip.length} chars; link ${link.length} chars${errors.length ? `; errors ${errors.join(' | ')}` : ''}`);
  if (link) {
    const opened = await ctx.newPage();
    await opened.goto(link.replace(/^https?:\/\/[^#]*#/, `${BASE}?lang=pt#`));
    await opened.waitForSelector('.sheet svg', { timeout: 20000 }).catch(() => {});
    const voices = await opened.locator('.voice-picker button.chip[aria-label]').count();
    console.log(`  copied link opens the score: ${voices > 0 ? 'yes' : 'NO'} (${voices} voice buttons)`);
    if (!voices) failures++;
  }
  if (!ok || errors.length) failures++;
  await ctx.close();
}
await browser.close();
process.exit(failures ? 1 : 0);
