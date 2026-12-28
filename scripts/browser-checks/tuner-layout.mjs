// Geometry-only check: no microphone access and no real audio required.
// Drive real tuner DOM rows synchronously, so the app's timer cannot race.
import assert from 'node:assert/strict';
import { launch, newPage, openScore } from './lib.mjs';

const browser = await launch();
try {
  for (const viewport of [[320, 640], [393, 780], [640, 320], [1280, 800]]) {
    const { ctx, page } = await newPage(browser, viewport);
    await openScore(page, 'pt', '&tuner=1');
    const results = await page.evaluate(() => {
      const panel = document.querySelector('.tuner-panel');
      const q = name => panel.querySelector('.tuner-' + name);
      panel.hidden = false;
      panel.dataset.capture = 'active';
      q('monitor').hidden = q('hint').hidden = false;
      const position = element => {
        const { x, y, width, height } = element.getBoundingClientRect();
        return [x, y, width, height];
      };
      const geometry = () => [position(q('track')), position(q('monitor'))];
      const samples = [
        ['0 ¢', '', 'Afinado', 'Use fones de ouvido', 'Som ligado'],
        ['-1090 ¢', '', 'Grave', 'Apenas sua voz', 'Som desligado'],
        ['+1050 ¢', '2 oitavas acima', 'Agudo', 'Use fones de ouvido', 'Som ligado'],
        ['—', '', 'Aguardando nota…', 'Use fones de ouvido', 'Som ligado'],
        ['+15 ¢', '1 octave lower', 'In tune', 'Use headphones', 'Sound on'],
        ['-15 ¢', '1 octava abajo', 'Esperando nota…', 'Use auriculares', 'Sonido desactivado'],
      ];
      return samples.map(([reading, octave, status, hint, sound]) => {
        q('reading').textContent = reading;
        q('octave').textContent = octave;
        q('octave').hidden = !octave;
        q('status').textContent = status;
        q('hint').textContent = hint;
        q('monitor').textContent = sound;
        return geometry();
      });
    });
    assert.ok(results[0][0][3] > 0 && results[0][1][3] > 0, 'tuner track and button must be visible');
    for (const result of results.slice(1)) assert.deepEqual(result, results[0], `tuner moved at ${viewport.join('×')}`);
    console.log(`PASS ${viewport.join('×')}: track and sound button stay fixed`);
    await ctx.close();
  }
} finally {
  await browser.close();
}
