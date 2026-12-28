# Chorus

**Read. Listen. Sing.**

Chorus is an open-source, browser-based platform for choral music and rehearsal. Its goal is to help singers learn their parts using interactive sheet music, synchronized playback and independent voice controls.

## Vision
A conductor shares a link; singers open it on their phones and rehearse without installation, registration or subscription.

## Planned modules
- **Library:** discover and share legally redistributable scores.
- **Trainer:** select a voice, mix parts, adjust tempo, loop passages and follow synchronized notation and lyrics.
- **Flow Mode:** continuous horizontal notation moving past a fixed playhead, with the active note and syllable highlighted.
- **Learning aids:** optional note names, a live local vocal tuner and bundled practice scores (next approved stage).
- **Recordings:** rehearsal packages with recorded parts are deferred; share links already meet the current need.
- **Editor:** progressive score editing and format compatibility, after the Trainer is stable.

## First release
Prioritize mobile-friendly SATB playback and Flow Mode, using William Byrd's *Ave Verum Corpus* as a validation case with a verified redistributable edition.

## Principles
Free and open source; mobile-first; static GitHub Pages hosting; no mandatory accounts or backend; progressive offline support; Portuguese, English and Spanish.

## Status
Stages 0 (research), 1 (Trainer MVP) and 2 (Flow Mode) are complete; the maintainer confirmed validation on 2026-12-28. Stage 3 prioritizes optional learning aids: note names and a local vocal tuner. See the [roadmap](docs/ROADMAP.md).

## Development
Requires Node.js 20 or later.

```sh
npm ci          # install the pinned development tools
npm run dev     # local server with hot reload
npm test        # automated tests (Vitest)
npm run build   # type check and static build into dist/
```

The build uses relative paths, so `dist/` can be served from GitHub Pages under `/chorus/` or from any static folder. Pushes to `main` deploy through `.github/workflows/pages.yml` once Pages is set to deploy from GitHub Actions in the repository settings.

Source layout: `src/i18n` holds every user-visible string in Portuguese, English and Spanish; `src/ui` holds the page. Later Stage 1 PRs add the importer, canonical model, playback timeline, audio and notation as separate folders, as described in [architecture](docs/ARCHITECTURE.md).

See [architecture](docs/ARCHITECTURE.md), [roadmap](docs/ROADMAP.md), [licensing](docs/LICENSING.md) and [agent guidelines](AGENTS.md).

## License
GNU GPL v3; see [LICENSE](LICENSE). Scores, recordings and sound assets may have separate licenses.
