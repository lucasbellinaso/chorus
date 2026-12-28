# Browser checks

Scripts that drive the built app in a real browser engine and check what a
singer sees: texts in the chosen language after a live switch, the share
copy, the score following the music, and the score box with one or two
voices. They complement the Vitest unit tests, which do not draw the score
or play sound.

Playwright is **not** a dependency of Chorus (adding it would need the
maintainer's approval, see AGENTS.md). Install it only where you run these:

```sh
npm run build && npx vite preview --port 4173 &
npm i --no-save playwright && npx playwright install chromium webkit firefox
```

| Script | What it checks |
|---|---|
| `i18n.mjs` | Opens a score in PT, EN and ES, leaves a share note on screen, switches the language live from the ⋮ menu, opens Minhas músicas, Ajustes and Sobre, and lists text still in the old language. |
| `share.mjs` | "Enviar link para os coralistas": the clipboard holds the whole message and the full link, the note appears after the copy, without the Clipboard API the link is shown to copy by hand, and the copied link opens the score. Chromium only. |
| `play.mjs` | Plays and follows the screen: how far from the green playhead each note is when it starts, bar order (`EXPECT_BARS`), syllables; `SCENARIO=1` changes voices, Só a minha voz, bars, pause and tempo while playing. |
| `layout.mjs` | Pictures and fill of the score box with one and two voices (Só a minha voz), upright and sideways phones and a computer, flow and page views. |
| `tuner-layout.mjs` | Positions of the tuner track and sound button remain fixed as signed cents, octave, status and button labels change on mobile/desktop viewports. |

Environment: `BROWSER` (`chromium`, `webkit`, `firefox`), `BASE` (default
`http://localhost:4173/`), `SCORE` (default the synthetic SATB fixture),
`CHROMIUM_PATH` for another Chromium build. Examples:

```sh
node scripts/browser-checks/i18n.mjs
BROWSER=webkit node scripts/browser-checks/i18n.mjs
SCORE=path/to/ave-verum.musicxml TEMPO=200 SECONDS=85 EXPECT_BARS=1-43,29-42,44-47 node scripts/browser-checks/play.mjs
SCORE=path/to/ave-verum.musicxml SCENARIO=1 SECONDS=26 node scripts/browser-checks/play.mjs
```

These run with phone-sized viewports and touch emulation; they are not a
substitute for real phones (audio output, WhatsApp, the iPhone silent
switch, finger use by older singers). Keep pictures of protected editions
out of the repository and of pull requests.
