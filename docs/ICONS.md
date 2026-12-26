# Chorus icon

Original artwork made for Chorus, released under CC0: a choir of three singers
under a staff with one green quarter note, on a dark blue rounded square.

- `public/icons/chorus.svg`: full drawing (five staff lines), used for the
  180, 192 and 512 px PNGs and the link preview image.
- `public/icons/chorus-small.svg`: simplified drawing (three thicker staff
  lines, larger note and singers) that stays readable at 16 and 32 px; it is
  the page's favicon.
- `public/icons/chorus-maskable-512.png`: full-bleed version with the drawing
  inside the safe zone, for Android home-screen icons.
- `public/icons/og-read-more.png`: 1200×630 link preview (WhatsApp, Telegram,
  social sites), referenced with absolute addresses in `index.html`. It is
  the same for every song and tells singers, in Portuguese, to tap "Ler
  mais" and then the blue link at the end of the message, next to the
  drawing from `src/ui/read-more-art.ts` (also CC0) and the icon. To redo it,
  render a 1200×630 page with that drawing, the icon and the text (Inter
  Bold and SemiBold) in headless Chromium. The file has a new name whenever
  the picture changes, so apps that keep images by address fetch it again.

The PNG files were rendered from the SVGs in headless Chromium. Messaging apps
keep link previews in a cache, so a link shared before the change may keep the
old preview for a while.
