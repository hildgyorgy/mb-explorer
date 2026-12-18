# Current status

The source versions are Explorer 1.10.0 and Bridge 0.3.0. Use these versions together for UPnP. Pair the Explorer to each Bridge and configure its permitted Navidrome URLs before first playback. The Bridge build bundles the webapp from the same commit. See [GitHub Releases](https://github.com/hildgyorgy/mb-explorer/releases) for published downloads.

## Working features

- MusicBrainz release search and exact MBID/URL loading, with local or Navidrome results when a library is connected.
- Release overview, track credits and work details, editions/versions, artist information and discography, artwork and external links. Physical releases show service links from the latest linked digital edition in their release group.
- Optional multi-folder local FLAC/M4A index creation and playback, Navidrome playback, system audio and desktop Navidrome-to-UPnP output through the Bridge.
- Full-viewport stereo peak meter with the shared mini-player for local files and Navidrome through System audio.
- Local and Navidrome compatibility reports, Focus/Desktop layout, Slate/Petrol glass palettes, light/dark modes and responsive controls.
- Minimal home screen with a logo-triggered guide, Settings for playback and appearance, and Help for the version and Support link.

## Current constraints

- The local index model expects one folder per MusicBrainz release and correctly tagged files. Only FLAC and M4A are indexed. Persistent folder access depends on browser support and permission policy.
- The hosted app is static. Local music is not uploaded; UPnP needs the separate Bridge and a reachable browser-to-Bridge address.
- The meter uses browser-decoded audio. Navidrome streams need CORS access for metering. UPnP streams go directly to the renderer.
- Bridge public DMGs are built and notarized locally. The end-to-end signed Actions release path remains unverified.
- The artist popup's playable-album markers depend on a separate release lookup, which starts after the release-group pages complete. A failed release-group page leaves a partial list and a Retry button. Release lookup still has a 1,000-release cap.

## Next session

Start with `AGENTS.md` and the documentation relevant to the task, then inspect the current Git status and code. The artist popup uses fresh, progressive 100-item discography loading with retry. Digital streaming links on physical release pages were verified on GitHub Pages with the Kurt Elling *Live In Chicago* CD and Digital Media releases. For release automation work, verify the `bridge-release` environment credentials and run the complete signing/notarization path before changing release instructions. See `ROADMAP.md` for candidate work and open decisions.
