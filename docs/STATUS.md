# Current status

[GitHub Pages](https://hildgyorgy.github.io/mb-explorer/) serves Explorer 1.11.0 from `main`.

The latest published [Bridge 0.3.0 DMG](https://github.com/hildgyorgy/mb-explorer/releases/tag/bridge-v0.3.0-explorer-v1.10.0) is signed and notarized for Apple Silicon and bundles Explorer 1.10.0. Bridge fixes on `main` are awaiting a new DMG.

## Working features

- MusicBrainz release search and exact MBID/URL loading, with local or Navidrome results when a library is connected.
- Release overview, track credits and work details, editions/versions, artist information and discography, artwork and external links. Physical releases show service links from the latest linked digital edition in their release group.
- Optional multi-folder local FLAC/M4A index creation and playback, Navidrome playback, system audio and desktop Navidrome-to-UPnP output through the Bridge.
- Full-viewport Now Playing display with release artwork and credits for the active track, stereo peak meters, a two-channel frequency analyzer and the shared mini-player.
- Local and Navidrome compatibility reports, Focus/Desktop layout, Slate/Petrol glass palettes, light/dark modes and responsive controls.
- Minimal home screen with a logo-triggered guide, Settings for playback and appearance, and Help for the version and Support link.

## Current constraints

- The local index model expects one folder per MusicBrainz release and correctly tagged files. Only FLAC and M4A are indexed. Persistent folder access depends on browser support and permission policy.
- The hosted app is static. Local music is not uploaded; UPnP needs the separate Bridge and a reachable browser-to-Bridge address.
- The meter uses browser-decoded audio. Navidrome streams need CORS access for metering. UPnP streams go directly to the renderer.
- The published Bridge DMG was built and notarized locally. Direct Navidrome playback on a physical MusiRender was verified with the 0.3.1 candidate controlled through Tailscale Serve. The candidate awaits notarization.
- The artist popup's playable-album markers depend on a separate release lookup, which starts after the release-group pages complete. A failed release-group page leaves a partial list and a Retry button. Release lookup still has a 1,000-release cap.

## Next session

Start with `AGENTS.md` and the documentation relevant to the task. See `ROADMAP.md` for candidate work, including end-to-end verification of the signed Actions release path.
