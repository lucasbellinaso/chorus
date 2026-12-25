# Test fixtures

Original test material written for Chorus (not anyone's published music), dedicated to the public domain under CC0 1.0.

- `satb-synthetic.musicxml`: copied from `research/stage0/fixtures`. 4 parts (S, A, T in treble-8 clef, B), 4 bars of 4/4 in G major, lyrics, a tenor tie across bars 2 and 3, five rests, a dotted rhythm, eighth notes, tempo 72 then 60 from bar 3.
- `satb-synthetic-32bars.musicxml`: the same 4 bars repeated 8 times, copied from `research/stage0/fixtures`.
- `satb-synthetic.mscz`: the same score saved as a MuseScore file (format 4.00) by webmscore 1.2.1.
- `satb-synthetic.mxl`: the same score as compressed MusicXML, written by `make_mxl.py` with Python's `zipfile` (byte-identical on each run).

Smaller cases (chords, voices, repeats, transposition) are written inline in the tests.
- `satb-piano-violin.musicxml`: the SATB fixture plus a violin (GM program 41, no lyrics) and a piano on two staves (GM program 1) with chords, two voices on the upper staff and a bass line, written by `make_accompanied.py`.
