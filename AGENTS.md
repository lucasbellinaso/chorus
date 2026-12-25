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
- Avoid unnecessary dependencies, tracking, secrets and network services. Do not add microphone pitch detection or synthesized singing voices: the maintainer ruled them out on 2026-12-25. The planned recording feature (roadmap Stage 3) must be opt-in and keep recordings on the device unless the user exports them.
- Update architecture and roadmap when decisions change. Obtain maintainer approval for major scope or architecture changes.
