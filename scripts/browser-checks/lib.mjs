// Shared set-up for the browser checks. Playwright is not a dependency of
// Chorus: run `npm i --no-save playwright && npx playwright install` first
// (see README.md). BROWSER picks chromium (default), firefox or webkit;
// CHROMIUM_PATH points at another Chromium build if Playwright's cannot be
// downloaded.
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit } from 'playwright';

export const BASE = process.env.BASE ?? 'http://localhost:4173/';
export const REPO = fileURLToPath(new URL('../..', import.meta.url));
export const SCORE = process.env.SCORE ?? `${REPO}tests/fixtures/satb-synthetic.musicxml`;
export const BROWSER = process.env.BROWSER ?? 'chromium';

export async function launch() {
  const type = { chromium, firefox, webkit }[BROWSER];
  if (!type) throw new Error(`Unknown BROWSER ${BROWSER}`);
  const options = { headless: true };
  if (BROWSER === 'chromium') {
    options.args = ['--autoplay-policy=no-user-gesture-required'];
    if (process.env.CHROMIUM_PATH) options.executablePath = process.env.CHROMIUM_PATH;
  }
  if (BROWSER === 'firefox') options.firefoxUserPrefs = { 'media.autoplay.default': 0 };
  return type.launch(options);
}

/** A phone-like page (touch, mobile viewport) or a desktop one. */
export async function newPage(browser, [width, height] = [393, 780], locale = 'pt-BR') {
  const mobile = width < 1000;
  const ctx = await browser.newContext({ viewport: { width, height }, locale, hasTouch: mobile, ...(BROWSER === 'firefox' ? {} : { isMobile: mobile }) });
  if (BROWSER === 'chromium') await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  return { ctx, page, errors };
}

/** Opens the app in a language and loads a score file as the user would. */
export async function openScore(page, lang = 'pt', query = '') {
  await page.goto(`${BASE}?lang=${lang}${query}`);
  await page.waitForSelector('#file-input', { state: 'attached' });
  await page.waitForTimeout(1000);
  await page.setInputFiles('#file-input', SCORE);
  await page.waitForSelector('.sheet svg');
  await page.waitForTimeout(1500);
}

export const menuButton = (page) => page.locator('[aria-controls="chorus-menu"]').first();
