# Roadmap and open questions

There is no committed feature schedule or open GitHub issue as of 2026-12-04. The items below are candidates or questions, not promised releases. Reprioritize them when a concrete task is chosen.

## Near term

- Verify the active CSP in configured Navidrome and Bridge setups, including the bundled local Explorer. Continue auditing dynamic HTML beyond the release links and artist-credit inputs.
- Continue separating local and remote playback state in `player.js`, and move Navidrome settings UI out of its service module, with focused regression coverage for each change.
- Verify the signed and notarized GitHub Actions Bridge release path end to end. The current 1.6.1 Bridge release exists, but its Actions run was cancelled before executing steps.
- Keep search and onboarding behavior under review with first-time users, especially result visibility and small-screen layouts. Recent changes improved both, but no follow-up acceptance criterion is recorded.

## Deferred or undecided

- Broader audio-format indexing and less restrictive folder-to-release mapping would require changes to both indexers and playback matching. No scope or priority is agreed.
- Cloud-storage connections are outside the current app scope; no provider, access model or implementation plan is selected.
- Browser differences in persistent folder access and Navidrome connectivity remain platform-dependent. A support matrix or targeted compatibility work could be defined if reported failures justify it.

## Questions to resolve before implementation

- Should signed Bridge packaging remain a manually controlled release, or become fully reproducible through the `bridge-release` Actions environment?
- Which user-reported workflow, if any, should drive the next functional milestone? The repository currently has no tracked issue or agreed feature priority.
