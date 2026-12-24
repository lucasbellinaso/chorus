# Proposed architecture

Status: preliminary design; no implementation or dependency selection approved.

## Deployment
Static HTML/CSS/JavaScript or compiled TypeScript on GitHub Pages. PWA manifest and service worker for explicitly cached scores and assets. No mandatory backend. Use relative paths compatible with repository-based hosting. Keep offline behavior and cache updates testable.

## Layers
1. Import adapters: MusicXML first; compressed MusicXML and MSCX/MSCZ later after format and license review.
2. Canonical score model: parts, staves, voices, measures, pitch, duration, rests, ties, lyrics, tempo, meter and repeat/navigation information. Stable IDs connect notation to playback events.
3. Playback timeline: expand supported repeats, resolve tempo changes and schedule events using a shared musical clock. Preserve independent voice rhythms and sustained notes.
4. Audio: Web Audio API, shared AudioContext, per-part gain/mute/solo and optional stereo panning. Start with simple licensed instrumental sounds; singing synthesis is not required.
5. Notation: evaluate OpenSheetMusicDisplay and VexFlow for rendering and event-to-glyph mapping. Score Mode and Flow Mode share the timeline. Flow Mode scrolls right-to-left past a fixed cursor; highlight active notes, rests and syllables, dim past notes and emphasize the selected voice. Support chords, ties and independent rhythms.
6. UI: responsive touch-first trainer, library and later editor. URL parameters encode score ID, voice, tempo and passage; never encode private microphone data.

## Synchronization
Use the audio clock as the playback authority and render visual position from it. Handle pause, seek, tempo changes, loops, backgrounding and audio output latency. Browser autoplay requires user interaction. Do not assume Bluetooth latency is uniform.

## Candidate technologies
Web Audio API, AudioWorklet, TypeScript, SVG, OpenSheetMusicDisplay, VexFlow, Tone.js and optional WebAssembly. These are candidates, not selected dependencies.

## MuseScore investigation
Review official MuseScore Studio modules, GPL terms, Qt dependencies, third-party notices, MSCX/MSCZ parsing, engraving and playback boundaries. Compare selective TypeScript ports, WebAssembly and independent standards-based implementations. Record upstream revisions, licenses and feasibility before reuse; a full port is not an MVP requirement.

## Future work
Local microphone pitch/rhythm feedback, singing synthesis, editor and group synchronization. WebRTC may require signaling and relay infrastructure; do not promise serverless cross-device synchronization without validation.

## Validation
Use a licensed edition of William Byrd's Ave Verum Corpus. Verify SATB parts, timing, lyrics, seeking, loops, independent gain and responsive rendering on Android, iOS and desktop. Add synthetic fixtures for rests, ties, repeats, tempo changes and polyphony. Establish latency and performance targets from measurements.
