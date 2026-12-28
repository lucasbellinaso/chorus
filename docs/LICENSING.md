# Licensing policy

## Software
The repository uses GNU GPL version 3 as provided in LICENSE. Do not add an 'or later' grant unless explicitly approved. Preserve copyright and license notices for reused code and comply with corresponding-source obligations when distributing covered builds, including browser bundles.

## Upstream code
MuseScore Studio is a potential source of reusable code. Audit the exact upstream revision, per-file terms, dependencies, Qt licensing and asset exceptions before importing or porting anything. A translation into TypeScript or compilation to WebAssembly does not automatically remove upstream obligations. Maintain a third-party notices inventory and source provenance. Review compatibility of each dependency before adoption.

## Musical content
Composition, edition/engraving, arrangement, lyrics/translation, recording, soundfont and synthesized voice assets can have different rights. Public-domain status varies by jurisdiction. Do not assume that a freely downloadable file is redistributable. Verify permissions before including scores from CPDL or elsewhere.

For each bundled score or asset, record title, composer/creator, editor/arranger where applicable, source URL, license or public-domain basis, attribution, modifications and verification date. Keep content licenses separate from software licensing. Do not bundle assets with unclear redistribution rights.

## Initial validation
William Byrd's Ave Verum Corpus is the test work. Decided on 2026-12-25: Chorus will make its own edition, transcribed from a public-domain source of the 1605 *Gradualia* print and published as MusicXML under CC0 1.0 (chosen by the maintainer on 2026-12-25), so choirs can copy, change and share it without having to credit the source. Record the source copy (library, shelfmark, URL, access date and any terms of use for the images), the editorial policy and every correction. The 2017 edition by Harry Boulton, whose notice allows the PDF to be "freely distributed, duplicated, performed or recorded" but does not mention modification, is used only as a checking reference and is not stored in the repository. No score or recording is included yet.

A notice that allows a file to be copied and distributed does not by itself allow publishing a modified or converted version (for example a MusicXML made from a PDF). Check that derivatives are allowed before converting.

## User-provided scores
The Trainer may open MusicXML files chosen by the user on their own device. Such files are processed locally, are not uploaded and are not added to the repository or library; responsibility for their rights stays with the user.

A score link carries the compressed MusicXML after `#` in the address. The fragment is not sent to the web server, so Chorus does not host, store or redistribute the score: it goes from the person who shares the link to the people who open it, through the messaging app they choose, as when they send a PDF. Responsibility for sharing it stays with the person who shares it, and the page says so next to the Share button.

## Privacy
No mandatory accounts or tracking. The optional vocal tuner uses the microphone only after the user enables it or taps a note or Play with the panel visible, subject to browser permission. Pitch analysis is local, never recorded or uploaded; disabling the tuner or leaving the page stops capture. A shared link alone cannot activate the microphone. Recorded-voice packages are deferred. Review any future external services separately.

## Recordings in `.chorus` packages
A recording belongs to the singers who made it. The package manifest records who recorded each part and their permission to share it with the choir, separately from the score's license.

This document is a project policy proposal, not a formal legal opinion.
