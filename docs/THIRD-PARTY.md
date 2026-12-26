# Third-party inventory

Every dependency, with its license, why it is used and whether it ships in the built site. Update this file in the same PR that adds, removes or upgrades a dependency. Licenses were read from each package's `package.json` on the date shown.

## Shipped in the built site

| Package | Version | License | Purpose | Loaded | Checked |
|---|---|---|---|---|---|
| opensheetmusicdisplay | 3.0.0 | BSD-3-Clause (© 2019 PhonicScore); bundles VexFlow 1.2.93 fork (MIT), JSZip 3.10.2 (MIT or GPL-3.0-or-later, used as MIT) and pako (MIT) | Draws the score as SVG | When a score is opened (separate chunk, about 386 KB gzipped) | 2026-12-25 |
| webmscore | 1.2.1 | GPL-3.0 (MuseScore 4.0, © MuseScore BVBA and others; fonts under the GNU FreeFont license with the font exception); source at LibreScore/webmscore tag v1.2.1 | Converts `.mscz` to MusicXML | Only when a `.mscz` is opened, about 17 MB uncompressed (about 7 MB gzipped), copied from `node_modules` into `vendor/webmscore` by `scripts/copy-webmscore.mjs` at build time | 2026-12-25 |
| LZMA-JS (npm `lzma`) | 2.3.2 | MIT (© 2016 Nathan Rugg) | Packs score links (about 7% shorter than deflate on long scores). Copied into `src/vendor/lzma` from `src/lzma_worker-min.js` with two changes: an ES module export, and a 64 KB dictionary at level 9 instead of 32 MB | Only when a link is made or opened (separate chunk, about 9 KB gzipped) | 2026-12-25 |
| tone | 15.1.22 | MIT (© 2014-2020 Yotam Mann) | Audio transport and synthesis on the Web Audio clock | On first press of Play (separate chunk, about 78 KB gzipped) | 2026-12-25 |
| jspdf + svg2pdf.js | 4.2.1 + 2.10.0 | MIT (© James Hall, yWorks GmbH, Vitaly Puzrin); include fflate, fast-png, iobuffer, pako (MIT and Zlib), @babel/runtime, cssesc, svgpath, specificity, all MIT | "PDF" button: turns OSMD's A4 SVG pages into a vector PDF on the device | Only when a PDF is made (about 155 KB gzipped together). jsPDF's optional html2canvas, canvg and DOMPurify are mapped to a stub in `vite.config.ts` and not shipped | 2026-12-25 |
| qrcode-generator | 2.0.4 | MIT (© 2009 Kazuhiko Arase) | "Folha com QR code" in the ⋮ menu: makes the QR codes of the score link, drawn as vector squares with jsPDF. Approved by the maintainer on 2026-12-26 | Only when a QR sheet is made (in the same chunk as jsPDF, about 10 KB gzipped) | 2026-12-26 |

## Sounds shipped in the built site

| Asset | License | Purpose | Loaded | Checked |
|---|---|---|---|---|
| `public/samples/` (piano, choir, organ, strings, clarinet; MP3, about 4.6 MB in all) | MIT. Rendered from MuseScore_General 0.2 ("MS Basic.sf3" in the MuseScore repository; FluidR3 © Frank Wen, FluidR3Mono © Michael Cowgill, adaptation © S. Christian Collins; piano from the public-domain "Splendid Grand" samples). License text in `public/samples/LICENSE.md` | Recorded sounds for playback: choir for the voices, clarinet for the voice being highlighted, piano, organ and strings for those accompaniments | On first Play, only the files near the piece's range (typically 20 to 40 files, a few hundred KB); kept by the browser's cache | 2026-12-25 |

Alternatives looked at: FluidR3_GM (MIT, the source of MuseScore_General, older piano) and Salamander Grand Piano (CC BY 3.0, larger). MuseScore_General was chosen because it is MIT, includes a better piano than FluidR3 and a choir sound, and is the SoundFont MuseScore itself ships. MuseScore's newer "Muse Sounds" are proprietary and were not used.

## Development only (not shipped)

| Package | Version | License | Purpose | Checked |
|---|---|---|---|---|
| vite | 8.4.6 | MIT | Dev server and static build | 2026-12-25 |
| vitest | 5.1.2 | MIT | Automated tests | 2026-12-25 |
| typescript | 7.1.2 | Apache-2.0 | Type checking | 2026-12-25 |
| jsdom | 31.3.0 | MIT | `DOMParser` for importer tests in Node | 2026-12-25 |
| @types/node | 22.20.8 | MIT | Types for test helpers that read fixtures | 2026-12-25 |

Their license texts ship with the site in `public/THIRD-PARTY-NOTICES.txt`; update that file when a shipped package changes.

Transitive development packages are listed in `package-lock.json`.
