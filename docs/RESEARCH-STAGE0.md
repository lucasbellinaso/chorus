# Stage 0 research report

Status: proposal for maintainer review. Nothing here is an approved dependency or architecture decision until the maintainer accepts it.
Date of the checks: 2026-12-25. Versions are the npm `latest` tags on that date.

## Summary

- **Notation:** prefer **Verovio** (LGPL-3.0-only) behind a renderer adapter, with **OpenSheetMusicDisplay** (BSD-3-Clause) as the lighter fallback. Verovio gives a built-in note-time map, a one-line horizontal layout and deterministic note IDs, which is most of what Flow Mode needs. Its cost is size (about 3.5 MB gzipped). Decide with a browser measurement on a mid-range Android phone in Stage 1 (see "Decision gates").
- **Audio:** use the **Web Audio API directly** with our own look-ahead scheduler and a small sampler (`AudioBufferSourceNode` with loop points, one `GainNode` per part). Start with the Apache-2.0 **SONiVOX EAS** SoundFont presets "Choir Aahs" and "Voice Oohs". Keep `spessasynth_lib` (Apache-2.0) as the candidate if a full SoundFont synth is needed. Tone.js is not needed.
- **Parsing and model:** write our own MusicXML importer (supported subset) into the canonical model below. Renderers and audio read the model; neither owns it.
- **MuseScore:** two browser builds exist. **webmscore** (LibreScore, MuseScore 4.0 compiled to WebAssembly, last release January 2023) opens `.mscz`, draws pages with MuseScore's own engraving and converts to MusicXML; tested here, it gives no per-note IDs or times (only bar positions), no one-line layout and only a mixed audio stream, at about 6.8 MB gzipped. The **official MuseScore web build** (`app-web` in the MuseScore repository) is the whole MuseScore Studio app running in the browser, marked experimental for internal use, with no published package. Neither can replace Verovio for Flow Mode today. Proposal: open `.mscz` files in Stage 1 by converting them to MusicXML with webmscore, loaded only when a user opens such a file, after testing files saved by current MuseScore 4 versions.
- **Ave Verum Corpus:** the maintainer chose on 2026-12-25 to make a **Chorus edition transcribed from the original 1605 print (Gradualia)** and publish it as MusicXML under CC0 1.0 (chosen the same day), and to let users **open their own MusicXML files locally**. The 2017 PDF edition by Harry Boulton is used only as a reference for checking notes and text. No score was added in this PR.

## Method

Network access in the research environment allowed the npm registry and `raw.githubusercontent.com`; CPDL, IMSLP, verovio.org and unpkg were blocked, and web search was off. Licenses were read from each npm package's `package.json` and shipped license files, and from upstream files on GitHub.

Runnable spikes are in [`research/stage0`](../research/stage0/README.md). They load an original synthetic SATB fixture (4 bars, lyrics, a tie across the barline, rests, a dotted rhythm, eighth notes, a tempo change from 72 to 60 bpm) in Node.js. They test parsing, IDs and timing, not real browser rendering or audio. Results below marked "tested" come from those runs; everything else is from documentation or package contents and is marked as such.

## Notation libraries

| | Verovio 6.5.0 | OpenSheetMusicDisplay 3.0.0 | VexFlow 5.12.0 | alphaTab 1.9.0 |
|---|---|---|---|---|
| License | LGPL-3.0-only | BSD-3-Clause (bundles VexFlow 1.2.93 fork, MIT; JSZip MIT/GPLv3) | MIT | MPL-2.0 plus an attribution notice (see below) |
| Input | MusicXML, MEI, Humdrum, ABC, others | MusicXML, MXL | none (drawing API only) | MusicXML, Guitar Pro, others |
| Size | `verovio-toolkit-wasm.js` 8.25 MB, 3.47 MB gzipped | `opensheetmusicdisplay.min.js` 1.50 MB, 0.39 MB gzipped | not measured | `alphaTab.min.js` 1.21 MB, 0.31 MB gzipped, plus fonts and SoundFont |
| SATB + lyrics import (tested) | 27 notes, 24 syllables, 4 staves found | 32 note/rest glyphs, lyrics attached to voice entries | n/a | 4 tracks, pitches and lyrics correct |
| Tempo change (tested) | Timemap ends at 14 667 ms, which matches 8 beats at 72 plus 8 beats at 60 | Cursor timestamps are musical (whole notes); tempo must be applied by us | n/a | Tempo automations 72 in bar 1 and 60 in bar 3 |
| Event to glyph mapping (tested) | `renderToTimemap()` lists note and rest IDs switching on and off at each time; the same IDs are the SVG `<g id>`; `getElementsAtTime(ms)` works | Cursor walks 11 onsets; each graphical note returns its SVG `<g>` (32 of 32) | Manual | Built into its own player |
| Stable IDs (tested) | Random per load by default; identical across loads with option `xmlIdSeed` | Object references, no persistent IDs | n/a | Internal |
| Horizontal layout | Option `breaks: "none"` gives one system (tested: one page, 573 px wide) | Option `renderSingleHorizontalStaffline` exists and runs (tested), visual quality not checked | Manual | Has a horizontal layout mode (documentation, not tested) |
| Audio | MIDI export only | Free version has none; the OSMD Audio Player is for GitHub sponsors only | none | Full synth and cursor sync |

Notes:

- Verovio `getTimesForElement()` returned inconsistent values in the spike. Use the timemap instead.
- The OSMD test ran in jsdom with fake text metrics, so it proves the API, not the layout. Real rendering must be checked in a browser.
- alphaTab's license header says the "♪ alphaTab.net" mark must stay visible in rendered scores unless its maintainers give permission. Whether that is an extra restriction under GPLv3 section 7 is a legal question. Its engraving also targets guitar and band music. I do not recommend it for notation; its synthesizer is a port of TinySoundFont (MIT).
- VexFlow alone would mean writing MusicXML layout, lyrics placement and system breaking ourselves. Not worth it for the MVP.
- abcjs (MIT) reads ABC, not MusicXML, so it is out of scope.

### Why Verovio first

Flow Mode needs, at every audio time, the set of sounding notes and syllables and their SVG elements, on a single horizontal line, for chords, ties and independent rhythms. Verovio's timemap plus `breaks: "none"` provide that directly and were confirmed on the fixture. With OSMD we would rebuild the time map from the cursor and our own tempo handling, which is doable because our canonical timeline exists anyway.

The download size is the risk. After the first visit the service worker can cache it, but the first open on a phone over mobile data matters for "a conductor shares a link". The decision gate below settles it.

## Audio

| Option | License | Notes |
|---|---|---|
| Web Audio API directly | browser standard | `AudioBufferSourceNode.start(when)` schedules on the audio clock; loop points sustain long choral notes; `GainNode` per part gives volume, mute and solo. Matches the architecture's "audio clock is the authority". |
| Tone.js 15.1.22 | MIT | Good scheduler, but adds a second clock abstraction and 5.4 MB unpacked. Not needed if we write a small scheduler. |
| spessasynth_lib 4.4.13 | Apache-2.0 | AudioWorklet SoundFont (SF2/SF3/DLS) synth. Candidate if simple sampling sounds poor. Whether it accepts events scheduled at future audio times was not verified. |
| js-synthesizer 1.13.0 | BSD-3-Clause, bundles FluidSynth (LGPL-2.1) as WebAssembly | Heavier; LGPL-2.1 is compatible with GPLv3. |
| smplr 1.3.0 | MIT | Loads samples from an external CDN by default, which conflicts with offline use and "no network services" unless we self-host samples. |
| WebAudioFont 3.0.4 | GPL-3.0-or-later | Compatible, but sample provenance would need its own audit. |

Sound sets:

- **SONiVOX EAS SoundFont**, shipped inside the alphaTab npm package as `sonivox.sf2` (1.35 MB) and `sonivox.sf3` (0.98 MB). Its license file is Apache-2.0, "Copyright (c) 2004-2006 Sonic Network Inc.", and its README traces it to the Android Open Source Project. Tested: it has 132 presets, including bank 0 preset 52 "Choir Aahs" and 53 "Voice Oohs". Recommended starting sound. Before bundling, confirm the provenance against AOSP rather than only the alphaTab copy.
- **FluidR3_GM**: the gleitz/midi-js-soundfonts README says CC-BY-3.0, while other sources describe it as MIT. Conflicting, not verified.
- **MusyngKite**: CC-BY-SA-3.0 per the same README. Share-alike terms need review before bundling.
- **MuseScore_General**: not checked. The MuseScore repository only ships a placeholder copy of FluidR3Mono_GM.

Singing synthesis is not required for Stage 1 and was not evaluated.

## MuseScore Studio audit

Read from `github.com/musescore/MuseScore`, branch `main`, on 2026-12-25 (no commit pinned; pin one before any reuse).

- License: GNU GPL version 3 ("version 3 as published by the Free Software Foundation", no "or later"), with a font exception; compatible with Chorus' GPL-3.0. New files carry `SPDX-License-Identifier: GPL-3.0-only`. Leland font: SIL OFL 1.1.
- Build: C++ with CMake and Qt 6; the engraving module links Qt Quick when Qt support is on. Modules include MusicXML and MNX importers.

## MuseScore in the browser

The maintainer wants to open `.mscz` files in the app and to use MuseScore to draw the score. Two web builds were found.

### Official MuseScore web build (`app-web`)

Found in the MuseScore repository, not as a separate project:

- `CMakeLists.txt` lists the build configuration `app-web` as "for web app (experimental for internal use)". `SetupConfigure.cmake` turns it into a WebAssembly build of the full MuseScore Studio application (app shell, palettes, properties panel, project and audio modules), with audio running in an AudioWorklet on a single thread.
- `src/app/webapi_export.cpp` exports three C functions to JavaScript: `load`, `addSoundFont` and `startAudioProcessing`. The JavaScript wrapper `src/web/appjs/distr/muapi.js` offers `loadScoreFile`, `loadScoreData`, `startAudioProcessing` and callbacks `onProjectSaved` and `onFileExported`, with a default sound font `MS Basic.sf3`.
- What it is: the MuseScore editor itself running in a browser page, drawn by Qt. It is not a library that returns SVG or note timings for another app.
- Not found: a published package or release, its download size, mobile support or a public roadmap. It could not be built or run in the research environment. Its terms would be GPL-3.0-only like the rest of MuseScore.

### webmscore (LibreScore)

- npm `webmscore` 1.2.1, license field "GPL", released 2023-01-24; the changelog says 1.0.0 (2023-01-13) is "built based on MuseScore 4.0". No release since then on npm.
- Size: `webmscore.lib.wasm` 9.2 MB (3.1 MB gzipped) plus `webmscore.lib.data` 4.1 MB (3.7 MB gzipped, bundled fonts), about 6.8 MB gzipped in total. Runs in a Web Worker in browsers.
- API: load `mscz`, `mscx`, MusicXML, MIDI and Guitar Pro; export SVG, PNG or PDF per page, MusicXML, MSCZ, MIDI and audio; `measurePositions()` and `segmentPositions()` give element boxes and times in ms; `synthAudio()` streams synthesized audio after a sound font is loaded.
- Tested with the fixture in Node.js (`research/stage0/spike-webmscore.mjs`):
  - Loads in about 0.5 s; one page; 27 notes and 24 syllables drawn as `<path class="Note">` and `class="Lyrics"` elements **with no IDs**.
  - `measurePositions()` works and respects the tempo change (bars at 0, 3 333, 6 667 and 10 667 ms).
  - `segmentPositions()` **crashed** ("null function or function signature mismatch").
  - `synthAudio()` with the SONiVOX sound font produced one mixed stream of 17.67 s (score plus release tail). The API has no per-part volume, mute or solo.
  - MusicXML to MSCZ to MusicXML kept all 32 notes and rests, 24 syllables and the tie.
- Not tested: `.mscz` files saved by MuseScore 4.1 or later (the file format has changed since 4.0), real browser and phone performance, and drawing parts separately via excerpts.

### Comparison with Verovio

| Need | Verovio 6.5.0 | webmscore 1.2.1 | Official `app-web` |
|---|---|---|---|
| Open `.mscz` | No | Yes (MuseScore 4.0 era) | Yes (it is MuseScore) |
| Engraving quality | Good | MuseScore's own | MuseScore's own |
| Note and syllable timing linked to drawn elements | Yes (timemap, IDs) | No: bar level only; segment level crashed | Not exposed |
| One-line layout for Flow Mode | Yes (`breaks: "none"`) | No (pages only) | No |
| Per-part audio control | n/a (our own audio) | No (one mixed stream) | Inside the editor only |
| Size, gzipped | about 3.5 MB | about 6.8 MB | unknown |
| Maintenance | Active (6.5.0) | No npm release since January 2023 | Active, experimental, internal |
| License | LGPL-3.0-only | GPL | GPL-3.0-only |

### Recommendation

- Keep Verovio (or OSMD) for Flow Mode and highlighting, because only it links each note and syllable to its drawing and time.
- Open `.mscz` in Stage 1 through conversion: load webmscore only when the user opens a `.mscz`, convert it to MusicXML with `saveXml()`, then use the normal importer. The 6.8 MB download is paid only by users who need it. Gate: files saved by current MuseScore 4 versions must load correctly; if they do not, keep `.mscz` for later and ask users to export MusicXML from MuseScore.
- Optionally, a later page view could show webmscore's SVG pages for MuseScore-identical printing, with highlighting by bar only.
- Watch the official `app-web` build; if MuseScore publishes it with an API for SVG and note timings, re-evaluate.
- Porting MuseScore's C++ engraving or playback into Chorus stays out of scope.

## Ave Verum Corpus edition

### Decision

1. **Chorus edition from the 1605 source.** The composition is in the public domain; each modern edition has its own rights. Chorus will make its own edition, transcribed from a public-domain source of the first print (William Byrd, *Gradualia*, book 1, London, 1605), and publish the MusicXML under CC0 1.0 (chosen by the maintainer on 2026-12-25). Every editorial decision is recorded with the file.
2. **User-provided files.** The Trainer opens a MusicXML or MXL file chosen by the user from their device. The file is processed in the browser and is not uploaded or added to the repository.

### Reference edition (for checking only)

The uploaded PDF reads: "Ave verum corpus, T 92", William Byrd, "Edited by Harry Boulton", "Edition copyright © 2017 www.harryboulton.co.uk. This copy may be freely distributed, duplicated, performed or recorded." It was made with Sibelius 8.5 in 2017 and has 3 pages, SATB. That permission covers sharing the PDF unchanged and does not mention modification, so it is used only to compare notes and text with the Chorus transcription. It is not stored in the repository. Not a legal opinion.

### Where to look for the 1605 source

These are places to search; none was reachable from the research environment, so neither the presence of the facsimile nor its terms of use is verified:

- IMSLP, the *Gradualia* (Byrd) work pages, for scans of the 1605 part-books.
- DIAMM (Digital Image Archive of Medieval Music) and the digital collections of the libraries that hold surviving copies of the 1605 part-books.
- CPDL, for editions that cite their source, as a second reference.

### Still to verify before the transcription is published

- Which digitized copy is used, with library, shelfmark, URL and access date. Check the holder's terms for the images: the 1605 music is public domain, but some libraries attach conditions to their photographs. The transcription itself does not reproduce the images.
- That the copy is the 1605 edition (the 1610 reissue also exists) and contains all four voices; part-books may survive incomplete.
- Editorial policy, written down before transcribing: note values (original or halved), modern clefs for original clefs, pitch level, barring, text underlay and spelling, *musica ficta* shown as editorial accidentals, and how errors in the print are corrected.
- A note-by-note comparison against a second edition (the Boulton PDF and, if reachable, a CPDL edition), recording every difference and how it was resolved.
- The CC0 1.0 dedication in the file and the provenance record required by [LICENSING](LICENSING.md).

## Proposed canonical score model

The model is plain data, serializable to JSON, independent of any renderer. Times are rational numbers of whole notes (`num/den`) so that triplets stay exact; milliseconds exist only in the playback timeline.

```text
Score
  id, title, composer, edition { editor, source, license, verifiedOn }
  parts[]: Part { id, name, abbreviation, voiceRole: S|A|T|B|other, midiProgram, staves[] }
  measures[]: Measure { index, number (as printed), start, duration, timeSignature?, keySignature?, tempo[]?, barline?, repeat? }
  events[]: Event
    id (stable, from the importer: "<partId>-m<measure>-v<voice>-e<n>")
    partId, staff, voice, measureIndex
    start, duration (rational whole notes, notated)
    kind: note | chord | rest
    pitches[]: { step, alter, octave, midi, tieStart, tieStop }
    lyric?: { verse, text, syllabic: single|begin|middle|end, extend }
  tempoMap[]: { at (rational), bpm, beatUnit }
  navigation: repeats and jumps (Stage 1 supports simple repeats only)

PlaybackTimeline (derived)
  notes[]: { eventId, partId, midi, startMs, endMs }   ties merged, repeats expanded
  syllables[]: { eventId, partId, text, startMs, endMs }
  measures[]: { index, startMs }

RenderMap (per renderer)
  eventId -> SVG element ids
```

Each renderer adapter must provide the `RenderMap`. For Verovio this means matching our event IDs to its note IDs by part, measure and onset; preserving MusicXML element IDs through Verovio has not been tested and should be tried first.

## Acceptance tests proposed for Stage 1

Fixture tests (automated, no browser):

1. The synthetic fixture imports into 4 parts, 4 measures, 27 notes, 5 rests and 24 syllables.
2. The tenor tie (A3, bar 2 to bar 3) becomes one sounding note in the timeline.
3. With tempo 72 then 60 from bar 3, the last note ends at 14 667 ms (±1 ms).
4. At 2 600 ms (inside beat 4 of bar 1) the sounding notes are S A4, T C4 and B F#2, and the alto is resting.
5. Importing the same file twice gives identical event IDs.
6. Every event has exactly one `RenderMap` entry for the chosen renderer.

Browser and device tests (manual checklist first, automated later):

7. First open of the Ave Verum page on a mid-range Android phone over a throttled 4G profile: score visible within a target to be set from the Stage 1 measurement.
8. Play, pause, seek, loop of bars 5 to 8, tempo 50 % to 120 %: the highlighted notes match what is heard, judged by eye and with a logged drift under 30 ms between audio clock and drawn position.
9. Mute, solo and volume per part act within one audio buffer.
10. Flow Mode scrolls at 60 fps on that phone in landscape, measured with browser performance tools.
11. The page works offline after the first visit.
12. Labels are available in PT, EN and ES.

## Decision gates for the maintainer

1. Approve Verovio as the first renderer, or ask for OSMD first, and approve opening `.mscz` in Stage 1 through webmscore conversion (see "MuseScore in the browser"). Gate: if Verovio's first load on the test phone is unacceptable, switch to OSMD behind the same adapter.
2. Approve the own-scheduler Web Audio design and the SONiVOX sound set.
3. Agree on the editorial policy for the Chorus edition of Ave Verum (CC0 1.0, decided) before transcription starts.
4. Approve the canonical model as the Stage 1 starting point.

## Not verified

- Real browser rendering, mobile performance and audio of any library.
- Availability and terms of a 1605 *Gradualia* facsimile; CPDL licenses and files; FluidR3_GM and MuseScore_General licenses; fonts embedded in Verovio.
- spessasynth_lib future-time scheduling; alphaTab horizontal layout.
- webmscore with `.mscz` files from MuseScore 4.1 or later, in a browser and on phones; the official `app-web` build (not built or run).
