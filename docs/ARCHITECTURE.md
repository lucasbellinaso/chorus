# Proposed architecture

Status: Stage 1 in progress. Approved on 2026-12-25: OpenSheetMusicDisplay for notation (Verovio as fallback) and Tone.js for playback. Stage 0 findings are in [RESEARCH-STAGE0.md](RESEARCH-STAGE0.md).

## Deployment
TypeScript built with Vite into static files on GitHub Pages (`base: './'`), tested with Vitest. These are development tools only; nothing from them is required at run time beyond the bundled code. PWA manifest and service worker for explicitly cached scores and assets. No mandatory backend. Use relative paths compatible with repository-based hosting. Keep offline behavior and cache updates testable.

## Layers
1. Import adapters: MusicXML first, from bundled scores or from a file the user opens on their device (read locally, never uploaded); compressed MusicXML next; MSCZ proposed through on-demand conversion to MusicXML with webmscore (see RESEARCH-STAGE0.md), native MSCX/MSCZ later after format review.
2. Canonical score model: parts, staves, voices, measures, pitch, duration, rests, ties, lyrics, tempo, meter and repeat/navigation information. Stable IDs connect notation to playback events.
3. Playback timeline: expand supported repeats, resolve tempo changes and schedule events using a shared musical clock. Preserve independent voice rhythms and sustained notes.
4. Audio: Web Audio API, shared AudioContext, per-part gain/mute/solo and optional stereo panning. Use instrument-like sounds (synthesized or licensed samples). Synthesized singing with lyrics is out of scope (decided 2026-12-25).
5. Notation: evaluate OpenSheetMusicDisplay and VexFlow for rendering and event-to-glyph mapping. Score Mode and Flow Mode share the timeline. Flow Mode scrolls right-to-left past a fixed cursor; highlight active notes, rests and syllables, dim past notes and emphasize the selected voice. Support chords, ties and independent rhythms.
6. UI: responsive touch-first trainer, library and later editor. URL parameters encode score ID, voice, tempo and passage.

## Implemented in Stage 1

- `src/model`: canonical score (`score.ts`) and exact fractions (`rational.ts`). Differences from the Stage 0 sketch: an event keeps every lyric verse (`lyrics[]`), and event IDs use the 0-based measure index, `<partId>-m<index>-v<voice>-e<n>`.
- `src/import`: MusicXML (`score-partwise`) and MXL. Supported: parts and names (S/A/T/B guessed from PT, EN, ES, IT, DE and Latin names), divisions, time and key signatures, notes, rests, chords, voices and staves through `backup`/`forward`, ties, lyrics, tempo from `<sound tempo>`, `<transpose>`, forward/backward repeats with `times`, and volta brackets. Skipped with a warning: grace and cue notes, unpitched notes (read as rests), D.C./D.S./coda/fine jumps. Not supported: `score-timewise`, UTF-16 files, ZIP64 or encrypted MXL. MXL is unzipped with the browser's `DecompressionStream`, so no unzip library ships.
- `src/timeline`: expands repeats, applies the tempo map (changes may fall inside a bar; each repeat pass restarts with the tempo in force at its first bar), merges tied notes and gives millisecond times at 100 % tempo, plus lookups for sounding notes, active events and the current measure.
- `src/audio`: `Player` schedules every sounding note once on Tone.js's transport, in ticks. The transport runs at a fixed 60 quarter notes per minute with 960 ticks per quarter, so one tick-second equals one second of the timeline at 100 % tempo; the rehearsal tempo (25 % to 200 %) only changes the transport's bpm, and loops use the transport's loop points. The reported position is the audio clock minus the output latency, so the UI shows what is heard. Volume, mute and solo per part follow `mixer.ts` (solo lets only soloed parts through; mute wins). Sound is a soft synthesized tone per part (`tone-backend.ts`), not a singing voice. Tone.js is loaded only when Play is first pressed.
- `src/notation`: `NotationView` draws the MusicXML with OpenSheetMusicDisplay (page layout at the container width, re-rendered on resize), then `render-map.ts` links each canonical event to the SVG groups of its notes and rests by part, measure, onset, voice and written pitch. While playing, the page asks the timeline which events are active at the heard position and toggles a CSS class on those groups (colour plus a thicker outline), without re-rendering; the sheet scrolls itself, never the page, to keep the sounding notes in view. Lyric highlighting and the one-line layout belong to Flow Mode (Stage 2).
- `src/ui`: the Trainer page. A bar fixed at the bottom of the screen holds the position slider, the current bar, Back to start, Play/Pause and Repeat; the page also offers voice selection (the chosen voice plays at full volume, the others at 30 % and are dimmed in the score), tempo from 25 % to 150 %, a passage loop chosen by printed bar numbers (following repeats: the loop covers the bars as first played), tap-a-note to start there, Space to play/pause, and opening a MusicXML/MXL file from the device (read in the browser, never uploaded). `?score=` opens a score bundled with the site (plain relative paths only), and voice, tempo and loop are kept in the query string (`?voice=PT&tempo=80&loop=5-8`) so a link reopens the same rehearsal; the fragment after `#` is left for scores shared in the link.

## Synchronization
Use the audio clock as the playback authority and render visual position from it. Handle pause, seek, tempo changes, loops, backgrounding and audio output latency. Browser autoplay requires user interaction. Do not assume Bluetooth latency is uniform.

## Candidate technologies
Web Audio API, AudioWorklet, TypeScript, SVG, OpenSheetMusicDisplay, VexFlow, Verovio, Tone.js and optional WebAssembly. These are candidates, not selected dependencies.

Stage 0 proposal, pending approval: OpenSheetMusicDisplay as the first notation renderer behind an adapter, Verovio as fallback; a project-owned MusicXML importer and canonical model; Tone.js for the transport and scheduling on the Web Audio clock, with sampled SONiVOX EAS choir presets (Apache-2.0); webmscore loaded on demand to convert `.mscz` to MusicXML. See [RESEARCH-STAGE0.md](RESEARCH-STAGE0.md).

## MuseScore investigation
Review official MuseScore Studio modules, GPL terms, Qt dependencies, third-party notices, MSCX/MSCZ parsing, engraving and playback boundaries. Compare selective TypeScript ports, WebAssembly and independent standards-based implementations. Record upstream revisions, licenses and feasibility before reuse; a full port is not an MVP requirement.

## Future work
Editor and group synchronization. Microphone pitch feedback and singing synthesis are out of scope (maintainer decision, 2026-12-25; see [ROADMAP](ROADMAP.md#out-of-scope)). WebRTC may require signaling and relay infrastructure; do not promise serverless cross-device synchronization without validation.

## Validation
Use the Chorus edition of William Byrd's Ave Verum Corpus, transcribed from the 1605 *Gradualia* print (see LICENSING), plus the synthetic SATB fixture in `research/stage0/fixtures`. Verify SATB parts, timing, lyrics, seeking, loops, independent gain and responsive rendering on Android, iOS and desktop. Add synthetic fixtures for rests, ties, repeats, tempo changes and polyphony. Establish latency and performance targets from measurements.
