# Licensing policy

## Software
The repository uses GNU GPL version 3 as provided in LICENSE. Do not add an 'or later' grant unless explicitly approved. Preserve copyright and license notices for reused code and comply with corresponding-source obligations when distributing covered builds, including browser bundles.

## Upstream code
MuseScore Studio is a potential source of reusable code. Audit the exact upstream revision, per-file terms, dependencies, Qt licensing and asset exceptions before importing or porting anything. A translation into TypeScript or compilation to WebAssembly does not automatically remove upstream obligations. Maintain a third-party notices inventory and source provenance. Review compatibility of each dependency before adoption.

## Musical content
Composition, edition/engraving, arrangement, lyrics/translation, recording, soundfont and synthesized voice assets can have different rights. Public-domain status varies by jurisdiction. Do not assume that a freely downloadable file is redistributable. Verify permissions before including scores from CPDL or elsewhere.

For each bundled score or asset, record title, composer/creator, editor/arranger where applicable, source URL, license or public-domain basis, attribution, modifications and verification date. Keep content licenses separate from software licensing. Do not bundle assets with unclear redistribution rights.

## Initial validation
William Byrd's Ave Verum Corpus is the proposed test work. Select and document a legally redistributable edition before adding the score; no score or recording is included by this planning commit.

## Privacy
No mandatory accounts or tracking. Future microphone features should process audio locally by default, request permission explicitly and avoid uploading recordings. Review any future external services separately.

This document is a project policy proposal, not a formal legal opinion.
