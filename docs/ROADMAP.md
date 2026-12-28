# Development roadmap

Stages 0–2 are complete; the maintainer confirmed Flow Mode validation on 2026-12-28. The next approved work is Stage 3 (learning aids). Other future stages still need approval before they begin.

## 0 — Research and planning
Audit MuseScore reuse and dependencies; evaluate browser notation and audio libraries; verify licenses and a redistributable William Byrd Ave Verum Corpus score; define canonical model and acceptance tests. Findings and proposals: [RESEARCH-STAGE0.md](RESEARCH-STAGE0.md).

Decided on 2026-12-25: the validation score will be a Chorus edition transcribed from the 1605 *Gradualia* print and published as MusicXML under CC0 1.0, with documented provenance and editorial policy; the Harry Boulton 2017 edition is a checking reference only.

## 1 — Trainer MVP
Started on 2026-12-25. Import a supported MusicXML score; open a bundled score by URL; open a MusicXML or MXL file chosen from the user's device, processed locally and never uploaded; open a `.mscz` file by converting it to MusicXML with webmscore, loaded only when needed (gate checked on 2026-12-25: files saved by MuseScore 4.6 and 4.7 converted fully; files from versions that lose notes are refused, see ARCHITECTURE); share a score as a link that carries the compressed MusicXML after `#`, so a conductor can send it in a messaging app and singers open it directly (decided on 2026-12-25; the fragment never reaches the server, and long scores fall back to opening the file); render notation; play SATB simultaneously with independent gain, mute and solo; select and highlight a part; implement play/pause, seek, tempo and passage looping. Provide mobile-friendly PT/EN/ES UI.

Approved on 2026-12-25: OpenSheetMusicDisplay for notation (Verovio as fallback), highlighting the sounding note directly in the SVG; Tone.js on the Web Audio clock for playback.

Planned pull requests, each on its own branch and stacked on the previous one:
1. Project base: Vite, TypeScript, Vitest, centralized PT/EN/ES strings, CI and Pages workflow.
2. Canonical model, MusicXML/MXL importer and playback timeline, with the Stage 0 fixture tests.
3. Audio with Tone.js: transport, per-part volume, mute and solo.
4. Notation with OpenSheetMusicDisplay and highlighting of sounding notes.
5. Rehearsal controls: play/pause, seek, tempo, passage loop, voice selection, open file, bundled score by URL.
6. Score link: compressed MusicXML in the URL fragment, size limit and warning.
7. `.mscz` through on-demand webmscore conversion.
8. Follow-up after the first phone test (2026-12-25): when playback starts the page scrolls to the score, the score box fits above the transport bar and follows the notes; "Show only my voice" draws only the chosen part (the individual-part view of Stage 2, brought forward).

## 2 — Flow Mode (first public release requirement)
Started 2026-12-25 after the maintainer's phone test ("horizontal, like Guitar Hero", played notes lighter): one-line notation sliding under a fixed playhead as the default view, page view kept as an option; active note and syllable highlighting; played notes lighter; icon transport with previous/next bar buttons that move the score while paused. Follow-up after the phone test: audio unlocked inside the tap with a message when an in-app browser refuses it, smooth closed-loop motion without overshoot, no jump at barlines, `?debug=fps` diagnostics. Simpler screen for singers with conductor tools in a menu, and a "PDF" button next to the voices that downloads A4 pages of the chosen voice, made on the device (jsPDF + svg2pdf.js). Metronome (accented first beat, own volume; it clicks only when switched on, and play starts the music at once with no count-in, as the maintainer asked) and an A-B repeat button (tap at the start bar, tap at the end bar, tap to stop). Choir with accompaniment: instrumental parts (piano, organ, strings, others) are told apart from voices by name, staves, lyrics and MIDI program, play with an approximate sound for their family, and one "Instruments" button turns all of them on or off (sound, score and PDF). The chosen voice is heard with its own lead sound in the middle of the stereo picture and the other voices with a soft tone to the sides, all synthesized in the browser. Voice picker in two rows for older singers: the singer's voice on top (full names, shortened only when they do not fit, common names shown in the app's language), and below the controls "Destacar" (lead sound, others softer and dimmed; on by itself with the first voice chosen), "Só a minha" (only the chosen voices drawn and sung, instruments still heard), "Instrumentos" and "PDF". The share message puts the piece's name in WhatsApp bold above the link, since the link preview is the same page for every piece (the score after # is not read by previews). Conductor's "Transpose" in the ⋮ menu (half a tone at a time, ±12, with the resulting key and a one-tap way back): the MusicXML itself is transposed (src/import/transpose.ts), so the score, sound, PDF, MusicXML download and the link for singers all carry the new key; the link opens as if it were the original. Playback with recorded sounds from the MuseScore_General SoundFont (MIT): choir for the voices, clarinet for the highlighted voice (it holds long notes and stands apart from a piano accompaniment), piano, organ and strings for those accompaniments; only the files near the piece's range are downloaded, with the synthesized sound as a fallback. The maintainer accepted Stage 2 on 2026-12-28; further refinements and regression checks can follow as needed. Offline caching and the local song library are implemented.

Continuous horizontal notation, fixed playhead, active note/rest and lyric highlighting, selected voice emphasis, full-score and individual-part views. Verify visual/audio synchronization and mobile performance. Add offline caching and shareable rehearsal settings. Release only after core mobile rehearsal works reliably.

## 3 — Optional learning aids (approved 2026-12-28)

The maintainer chose to prioritize learning aids because score links already solve the choir's sharing needs.

### 3A — Note names
An off-by-default setting displays written note names underneath vocal notes in both Flow and page modes. Use Dó/Ré/Mi in Portuguese, Do/Re/Mi in Spanish and C/D/E in English, preserving accidentals and enharmonic spelling. Keep existing lyrics readable, highlight labels with the playing notes, update after transposition and language changes, and remember the preference locally. Labels are display-only; the original MusicXML and compressed score payload remain unchanged. Optionally attach rehearsal settings in the link query (before the score fragment): note labels, tempo, loop and a tuner panel request. The receiver can change these for the session; receiving a setting must not silently change device preferences. Existing links and short-link splitting remain supported. The tuner request never starts microphone capture or bypasses consent.

### 3B — Optional live vocal tuner
An off-by-default setting opens a narrow vertical tuner at the right of the score. With explicit microphone permission, estimate the singer's fundamental frequency locally and compare it with the sounding pitch of the currently selected vocal part. Show flat/sharp and cents from target, with a centered in-tune band and a clear no-signal state. Use the shared heard playback timeline for the target, handle rests and ambiguous multiple pitches without a misleading verdict, and support a paused target where unambiguous. Recommend headphones to avoid feedback from accompaniment; validate on real Android/iOS devices. Stop microphone tracks when disabled or leaving the page. No recording, upload, pitch correction, scoring or new dependency without approval. Implementation: a fixed 45 Hz–2.4 kHz outer filter (fourth-order Butterworth at each edge), three parallel adaptive sixth-order bandpasses centered on the target and adjacent octaves (nominal −3 dB at ±200 cents), independent YIN pitch estimates in the 60–2400 Hz range, broadband periodicity validation to distinguish fundamentals from octave harmonics, confidence/silence rejection, a median of five readings plus log-pitch low-pass and hysteresis, and a ±15-cent in-tune band (release at ±20 cents). A note an octave above or below is reported as a separate register indication, with cents relative to that octave; other wrong pitches remain errors. Capture requests browser echo cancellation and keeps accompaniment and metronome audible by default (headphones recommended); the user may silence them without stopping the score. Enabling the tuner in settings starts capture immediately, subject to browser permission; there is no separate microphone toggle. A link or saved preference can show the panel but capture begins only on the next explicit note tap or Play gesture. Leaving the page stops capture until the next explicit activation. Validate accuracy, latency and interaction with accompaniment on real phones before declaring Stage 3B validated.

Noise rejection: after the fixed outer filters, require broadband RMS ≥ 0.015 (approximately −36.5 dBFS) to acquire a pitch; once acquired, hold down to 0.010 (−40 dBFS) to avoid flicker. Each narrow branch uses 0.006/0.004 RMS after the broadband gate passes to preserve weaker fundamentals. Uncertain, out-of-band or quieter frames clear the indication immediately. Four subwindows reject short metronome-like transients; a clean half-window can retain a sustained vocal estimate. Reserve fixed-size status and octave rows so the pointer can move without shifting the monitor button. Recheck the threshold on real microphones; loud periodic ambient sounds can still be detected.

Paused-note practice: tapping an unambiguous pitched score event with or without the tuner selects its sounding pitch independent of voice selection, seeks to that event and plays an isolated 600 ms reference using the same sound (sample/synth fallback and voice timbre) as normal reproduction, without starting the song or metronome. When the tuner is enabled, the tap activates capture and suppresses pitch readings while the tone plays and until the capture/output tail clears. With the tuner disabled, the tap never requests microphone access. During playback, taps keep their existing seek behavior without an extra overlay. Ties and transposed pitches follow the shared timeline; rests and chords are not guessed.

### 3C — Practice scores
Bundle original, redistributable basic exercises (CC0): a slow scale with sustained notes for intonation, and simple five-note and arpeggio warm-ups with rests. Make them easy to open from the menu, adjustable with the existing transpose/tempo/loop controls, and usable with or without the tuner. Users choose a comfortable range; exercises are examples, not a prescribed vocal regimen.

## Deferred — Recorded voices and rehearsal packages
The maintainer deferred this work on 2026-12-28 because sharing by link is already effective. Retain the earlier design only for possible future reconsideration.

- **Recording:** each section records its own part inside Chorus while hearing the other parts and following the score. Recording is opt-in, asks for microphone permission explicitly and stays on the device. The recording must be aligned with the score by measuring and compensating the phone's microphone and output latency; this is the main technical risk and needs measurements on Android and iOS.
- **Package:** the conductor exports a `.chorus` file (a ZIP with the MusicXML, one audio file per part and a manifest with title, parts, license and provenance of the score and of each recording, and who recorded it) and sends it in a messaging app as a document. Singers open it with Chorus's Open button. Recordings play in the same mixer as the parts, with volume, mute and solo, and follow the rehearsal tempo only if time-stretching is added (SoundTouchJS, LGPL-2.1, is the Stage 0 candidate).
- **Link versus package:** the link with the score after `#` (Stage 1) keeps carrying only the score; audio does not fit in a link.
- **Rights:** the singers who record own their recordings; the package manifest records their permission to share it with the choir. Chorus does not host packages.

The deferred package design is separate from the optional live tuner.

## 4 — Library and compatibility
Expand legally redistributable repertoire with provenance metadata. Improve MusicXML coverage and MSCX/MSCZ support (native reading or the official MuseScore web build, if it gains a usable API). Add search and filters.

## 5 — Editor and advanced features
Incremental score editing and export (Smoosic, MIT, and MuseScore as references), conductor-led group synchronization feasibility study. No commitment to full MuseScore parity.

## Out of scope
No synthesized singing voice with lyrics, pitch correction, scored challenges or mandatory microphone use. The original exclusion of pitch detection was revised on 2026-12-28 only for the optional local tuner in Stage 3B. The Stage 0 analysis remains historical.

## Release policy
Prefer small PRs, tests and documented limitations. Avoid scope expansion before the first release is stable.
