# Project guidance

## Project continuity

- The repository is the authoritative source of project knowledge. Do not rely on earlier chats for essential context.
- Read only the documentation relevant to the task. Confirm implementation details in the source code before changing or documenting them.
- After a significant change, update the affected documentation in the same work. Revise or remove stale statements instead of adding a chronological log.
- Preserve design intentions and decisions that cannot be inferred from code. Keep documents short and avoid repeating user instructions from `README.md` or `support.html`.
- A new session should be able to resume work from the repository alone.

## Implementation

- The webapp is static HTML, CSS, and vanilla JavaScript ES modules. Keep its browser runtime free of build steps and external runtime dependencies unless a deliberate architecture change is made.
- Use the existing `core/`, `services/`, `features/`, and `ui/` responsibilities under `assets/js/`. Follow the existing naming style in each language.
- Keep MusicBrainz browsing usable without a connected library. Local files remain on the user's device; do not introduce uploads of library indexes or music files.
- Keep the minimal home screen and its discoverable guide, with playback configuration under Settings. Check both light/dark themes and narrow layouts when changing UI.
- Preserve the MusicBrainz search request spacing and stale-request handling when changing search behavior. Preserve the release-track-first matching rule when changing playback mapping.

## Verification and releases

- Run the focused regression scripts in `tools/` for affected behavior; run `git diff --check` for every change. Do not add tests that merely mirror a trivial edit.
- The `main` branch is the GitHub Pages source. The browser app version is `APP_VERSION` in `assets/js/core/config.js`; the Bridge has a separate version.
- Public Bridge DMGs should be Developer ID signed and Apple notarized. The macOS workflow may produce an ad-hoc test artifact when signing credentials are absent; do not present that artifact as a public signed release.
