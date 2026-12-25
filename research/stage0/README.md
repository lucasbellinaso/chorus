# Stage 0 spikes

Throwaway scripts that back the claims in [docs/RESEARCH-STAGE0.md](../../docs/RESEARCH-STAGE0.md). They are not part of the app, and the packages listed in `package.json` are not adopted dependencies.

## Fixture

`fixtures/satb-synthetic.musicxml` is original test material written for Chorus (not Byrd's music), released as CC0. It has 4 parts (S, A, T with a treble-8 clef, B), 4 bars of 4/4, G major, lyrics, a tenor tie across bars 2 and 3, five rests, a dotted rhythm, eighth notes and a tempo change from 72 to 60 bpm at bar 3. Regenerate it with `npm run fixture` (needs Python 3); the output is byte-identical.

## Running

```sh
cd research/stage0
npm ci
npm run verovio
npm run osmd
npm run alphatab
```

Tested with Node.js 22.24.0 on Linux on 2026-12-25. The OSMD spike runs in jsdom with fake canvas and text metrics, so it checks the API and data, not the visual layout. SVG output goes to `out/` (ignored by git).

## Recorded results (2026-12-25)

- **Verovio 6.5.0:** loads in about 200 ms in Node; one horizontal system with `breaks: "none"`; 27 note glyphs, 24 syllables; 12 timemap entries; last event ends at 14 667 ms; `getElementsAtTime(2500)` returns sounding notes and rests; note IDs are identical across loads with `xmlIdSeed: 1`.
- **OpenSheetMusicDisplay 3.0.0:** renders both page and single-staffline modes without errors; the cursor visits 11 onsets; all 32 note and rest glyphs return an SVG group.
- **alphaTab 1.9.0:** imports 4 tracks with correct MIDI pitches and lyrics, tempo automations 72 (bar 1) and 60 (bar 3), and generates MIDI events.
