# Current status

Explorer 1.7.0 and Bridge 0.2.7 were released from `07ab4de` (2026-12-04). Explorer is available on GitHub Pages and as a source release. The Apple Silicon DMG bundles Explorer 1.7.0. It was signed with Developer ID, notarized by Apple and checked locally before publication.

The webapp source on `main` includes the response-body timeout fix for MusicBrainz, startup removal of the obsolete Navidrome login, and a release-header notice for failed Navidrome playback lookups. The published Bridge 0.2.7 DMG contains the Explorer snapshot from the release commit. Include these fixes in the next Bridge package.

## Working features

- MusicBrainz release search and exact MBID/URL loading, with local or Navidrome results when a library is connected.
- Release overview, track credits and work details, editions/versions, artist information and discography, artwork and external links.
- Optional multi-folder local FLAC/M4A index creation and playback, Navidrome playback, system audio and desktop Navidrome-to-UPnP output through the Bridge.
- Local and Navidrome compatibility reports, Focus/Desktop layout, light/dark themes and responsive controls.
- Minimal home screen with a logo-triggered getting-started guide; the gear opens playback and layout settings.

## Current constraints

- The local index model expects one folder per MusicBrainz release and correctly tagged files. Only FLAC and M4A are indexed. Persistent folder access depends on browser support and permission policy.
- The hosted app is static. Local music is not uploaded; UPnP needs the separate Bridge and a reachable browser-to-Bridge address.
- Bridge 0.2.7 was built and notarized locally. The end-to-end signed Actions release path remains unverified. The `bridge-release` environment had no signing secrets at release time.

## Next session

Start with `AGENTS.md` and the documentation relevant to the task, then inspect the current Git status and code. No active feature branch or open GitHub issue was found during this audit. For release automation work, verify the `bridge-release` environment credentials and run the complete signing/notarization path before changing release instructions. See `ROADMAP.md` for candidate work and open decisions.
