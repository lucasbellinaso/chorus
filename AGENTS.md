# Agent and contributor guidelines

- The maintainer authorized starting work on 2026-12-25, beginning with Stage 0 research. Follow the roadmap order and get approval before adopting dependencies or starting a new stage.
- Keep the initial scope focused on mobile choral rehearsal, not a full MuseScore replacement.
- Preserve static hosting, no mandatory backend, no registration and free core rehearsal features.
- Design for phones first, including landscape mode, touch controls and accessible color-independent playback cues.
- Support PT, EN and ES through centralized translation resources; avoid hardcoded UI strings.
- Keep score parsing, canonical music data, audio scheduling, notation rendering and UI separate.
- Use a shared musical timeline; never rely on UI animation timers for audio scheduling.
- Review dependency licenses and upstream notices before copying code or assets. Never assume a public-domain composition makes every edition or recording public domain.
- Prefer small reviewable PRs, deterministic fixtures and automated tests. Document assumptions and limitations. Do not claim untested features work.
- Avoid unnecessary dependencies, tracking, secrets and network services. The maintainer approved an optional local vocal tuner on 2026-12-28: microphone access must be opt-in, stop when disabled, and never record or upload audio. No pitch correction or synthesized singing voices. The maintainer approved a separate, optional pitch-training minigame on 2026-12-28; scoring must remain scoped to that game, never normal rehearsals. Recorded-voice packages are deferred.
- Update architecture and roadmap when decisions change. Obtain maintainer approval for major scope or architecture changes.
