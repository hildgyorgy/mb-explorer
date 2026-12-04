# Current status

Implementation reviewed at `0f1e4b8` (2026-12-04). Explorer 1.6.1 is published on GitHub Pages and as a source release. Bridge 0.2.6 with bundled Explorer 1.6.1 is published as an Apple Silicon DMG. The release description says it is Developer ID signed and Apple notarized.

## Working features

- MusicBrainz release search and exact MBID/URL loading, with local or Navidrome results when a library is connected.
- Release overview, track credits and work details, editions/versions, artist information and discography, artwork and external links.
- Optional local FLAC/M4A index creation and playback, Navidrome playback, system audio and desktop Navidrome-to-UPnP output through the Bridge.
- Local and Navidrome compatibility reports, Focus/Desktop layout, light/dark themes and responsive controls.
- Minimal home screen with a logo-triggered getting-started guide; the gear opens playback and layout settings.

## Current constraints

- The local index model expects one folder per MusicBrainz release and correctly tagged files. Only FLAC and M4A are indexed. Persistent folder access depends on browser support and permission policy.
- The hosted app is static. Local music is not uploaded; UPnP needs the separate Bridge and a reachable browser-to-Bridge address.
- The Bridge 0.2.6 + Explorer 1.6.1 GitHub release exists, but the workflow run at that commit was cancelled before any job step. The end-to-end signed Actions release path is therefore unverified. The release method cannot be inferred from the repository alone.

## Next session

Start with `AGENTS.md` and the documentation relevant to the task, then inspect the current Git status and code. No active feature branch or open GitHub issue was found during this audit. For release automation work, verify the `bridge-release` environment credentials and run the complete signing/notarization path before changing release instructions. See `ROADMAP.md` for candidate work and open decisions.
