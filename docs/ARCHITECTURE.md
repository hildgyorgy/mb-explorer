# Architecture

MusicBrainz Explorer is a static browser app served from the repository root on GitHub Pages (`main`). `index.html` loads `assets/js/app.js`; `assets/styles.css` provides both themes and responsive layouts. The browser app has no build step or application server. `support.html` and `README.md` cover user setup. Both HTML pages enforce a meta Content Security Policy; see `docs/CSP.md` for its source allowances and limits.

[App Support's shared stylesheet](https://github.com/hildgyorgy/app-support/blob/main/assets/css/style.css) is the source for the support design. After editing it in App Support, copy it verbatim to `assets/support.css` in Explorer. With both repositories checked out next to each other, run `cp ../app-support/assets/css/style.css assets/support.css` from the Explorer root. Guide-specific rules live in `assets/support-guide.css`. Both versions of the guide load the two local files, including the copy bundled with the Bridge.

## Browser modules

| Area | Responsibility |
| --- | --- |
| `core/` | Shared configuration and UI state, MBID parsing, library source selection, metadata helpers and policies. |
| `services/api.js` | MusicBrainz release, recording, work and artist requests; Cover Art Archive requests; release search query construction and caching. |
| `services/navigation.js` | Release loading, `?mbid=` URL state and search-field state. |
| `services/localLibrary.js`, `browserIndexer.js`, `localLibraryReport.mjs` | Browser-authorized folder access, FLAC/M4A tag indexing, local lookup and compatibility report data. `ui/localLibraryReport.js` renders the report dialog. |
| Navidrome | `services/navidrome.js` owns the active connection. Each connection has its own catalogue in `navidromeLibrary.js`, which loads, searches and indexes albums and delegates track matching to `navidromeMatching.mjs`. `navidromeClient.js` validates URLs, chooses the endpoint and sends OpenSubsonic requests. `navidromeProfile.js` stores the reusable login, and `ui/navidromePicker.js` binds the settings and report dialogs. |
| `services/upnpRenderer.js` | Bridge discovery and renderer control, including queued playback, seek and volume requests. Browser code does not send SOAP directly to renderers. |
| `features/` | Release and track rendering, artist discography, versions and playback; `playbackTrack.js` defines source and current-track identity, `browserPlayback.js` owns the native audio element and temporary file URLs, `remotePlayback.js` prepares UPnP queue items and interprets renderer state, `remoteStatePoller.js` manages stale and overlapping state requests, and `mediaSession.js` handles system media controls. |
| `ui/` | Search results, dialogs/settings, layout, themes, gallery, tabs and responsive controls. `miniPlayer.js` and `trackPlaybackControls.js` render playback state and pass control actions to `player.js`. `miniPlayerVolume.js` handles the UPnP volume popover. |

`app.js` binds persistent dialogs and search controls, then injects release navigation callbacks into the search controller and release renderer. Selecting a result or opening `?mbid=...` loads a MusicBrainz release, renders it into `#out`, and hydrates track, artist, version and playback controls. Navigation uses a request generation so a late load or Navidrome lookup cannot overwrite a newer release. Returning home resets search and invalidates pending navigation without reloading the page.

## Search and metadata

The search controller queries the active library source and MusicBrainz, merges results by release MBID, and puts matching library results first. A pasted release MBID or release URL opens the exact release. Comma syntax sends text before the comma to the MusicBrainz artist field and text after it to the release field; without a comma, search considers both fields. Local and Navidrome searches can also match track titles. MusicBrainz requests start after three letters and a 250 ms debounce; `api.js` spaces all MusicBrainz API requests by at least 1,100 ms, applies a 15-second timeout through response-body consumption, and honors readable `Retry-After` headers on busy responses. Search requests retain their stale-response handling. Detail and search caches share concurrent requests for the same key; Cover Art Archive and Wikipedia requests are independent of the MusicBrainz queue.

Release, version, recording, work, artist, discography and digital link lookups retry HTTP 429 and 503 twice, waiting outside the shared queue before each retry. A superseded release navigation or closed artist popup drops its remaining attempts. Release, version and track detail views offer an explicit retry after a failed load. Track details retain any credits available from the release when the follow-up lookup fails.

Release pages use MusicBrainz metadata and Cover Art Archive images. Track details load recording/work relations as needed. Versions and artist discography load when opened or required by the desktop layout. The header shows the current release's Discogs link first. Digital Media releases show their own streaming URL relations. Other releases show, for each service, the link from the latest dated Digital Media release in the same release group that has one; these links use the active palette’s accent color and identify their source release in the tooltip. Temporary MusicBrainz busy responses are retried while looking up digital links. Only HTTPS links to expected service hosts are shown. If a Navidrome release lookup fails, the page still renders MusicBrainz data and the header shows that playback data could not be loaded.

The artist popup fetches fresh artist data and release groups each time it opens. Release groups arrive in 100-item pages and are shown as they arrive, even if artist details fail. Artist details and failed discography pages can be retried independently. A failed page leaves the groups already fetched visible with an incomplete-list notice. Artist and release-group responses are not retained across popup openings. Release availability is checked after the group list completes.

`releaseViewModel.js` prepares release metadata, artwork and playback matches. `releasePage.js` applies the result to the page and connects its controls after checking that the navigation request is still current.

On two-column release headers, long metadata adds space below the cover controls. Their gap from the artwork stays at 35 px in Focus and 26 px in the wide Desktop workspace. Mobile keeps the cover, metadata and controls in that order.

The MusicBrainz release response includes recording-to-work relationships and their composer credits. The tracklist uses the first movement's work credit for each classical group and repeats the composer heading when the composer changes or a new disc starts. This needs no separate composer requests.

## Library and playback data

Local indexing runs in the browser or through the standalone `generate_library.py`. Both create `library.json` (index format 2) and `library-report.json` from embedded FLAC/M4A tags. One album folder must identify a single valid release MBID across its readable files. Missing or invalid per-file tags are reported, and folders with multiple valid release IDs are excluded. Both indexers preserve the per-file tag as `release_tag` and rebuild older folders once on reindex to apply the updated rule. The browser keeps selected `File` objects in memory per source. `localFolderAccess.js` stores authorized directory handles in IndexedDB, migrating the former single handle. Browser directory handles do not reveal absolute paths; the `../` prefix in the folder list is only a visual label. File-input selections are session-only. Every source has its own index and report; the app combines releases by MBID and uses an available exact release-track match across sources before its recording fallback. Music files and indexes are not uploaded by the app.

Connecting a local folder or applying a newly saved index republishes the combined file registry, report and playback lookups. A new selection or removal invalidates publication from a pending read, automatic restore or index build. Each source retains its own relative paths, so identical paths in different folders do not collide.

Both indexers require matching file names and sizes and allow up to one millisecond of difference in modification time when reusing an album. This accounts for browser file timestamps in an index made by either tool.

`tools/test-indexer-parity.mjs` compares the browser and Python indexers against the same FLAC and M4A metadata fixtures, including report categories and index reuse in both directions.

Navidrome uses the OpenSubsonic API. Catalogue paging advances by the number of albums returned, stops at an empty page, and rejects repeated pages. It stores connection details locally but does not store the password; the browser selects a reachable remote or local endpoint for requests. The active source and Focus/Desktop layout preferences live in localStorage. Playback mapping prefers an exact MusicBrainz release-track MBID; recording MBID is a fallback when release-track data is unavailable. The player uses native browser audio for local or Navidrome streams and maintains a mini-player while browsing.

The saved Navidrome profile includes a reusable salted token in localStorage. Stream URLs carry the token and salt. Disconnect clears the active session and leaves the saved profile intact. Startup deletes the retired Musicards profile key from the current origin.

Explorer currently uses username and salted token authentication. [Navidrome documents API-key support](https://www.navidrome.org/docs/developers/subsonic-api/#api-keys) on the server side. A future client implementation should detect the `apiKeyAuthentication` extension via `getOpenSubsonicExtensions`, since deployments can run different versions.

Starting a track from a release captures that release's track list and cover for playback. Browsing to another release leaves the queue and its cover intact, even while the Bridge is preparing playback. A rejected browser play request clears playback only if it still belongs to the current request. Changing tracks or clearing playback invalidates older requests.

The mini-player is a full-width glass footer in Focus, Desktop and the stereo meter. Its centered controls and metadata are capped at 900 px so the seek track stays the same length as wide windows resize. At 640 px and below, the footer is taller and keeps the track title and artist/album labels left aligned while hiding source and output metadata. The control above the seek track opens a full-viewport peak meter for local files and Navidrome streams played through System audio when Web Audio is available. The dialog uses the same mini-player and renders dBFS and full-scale amplitude from the actual left and right channels. `browserPlayback.js` loads Navidrome media with anonymous CORS and starts the audio graph on demand. A stream that fails to load with CORS can fall back to a separate native audio element, and the meter indicates when the signal is unavailable. UPnP has no meter because the renderer receives the audio.

The main view, fixed search header and sticky Desktop workspace headers paint the same viewport-aligned gradients and grain, so they can cover scrolling content without distinct bands. The meter uses the same glass surface. Settings saves the Slate/Petrol palette locally, independently of light/dark mode. The mini-player, dialogs, search results, artist panel and volume popover share a tinted, blurred surface with an opaque fallback for reduced transparency. The Help dialog contains the app version, MusicBrainz attribution and Support link.

## Verification

Run `bash tools/run-tests.sh` with Node.js 24 and Python 3 to check browser module syntax and run the JavaScript and Python regression suites. The Tests GitHub Actions workflow runs the same command on pushes and pull requests using Python 3.12.

`tools/navidrome-probe.html` is a standalone browser diagnostic served by GitHub Pages from the same origin as Explorer. The bundled Bridge guide links to the hosted diagnostic so the probe can test the browser from the hosted Explorer's origin.

## Bridge and deployment

`remotePlaybackCommands.js` owns the active UPnP renderer, session and playback status. Queue, play, pause, seek and state requests target the renderer held by that session. Transport responses update the status only in the session that sent them. The module waits for pending transport writes before stopping a previous renderer. While a stop or queue write is pending, it keeps only the latest start and discards it if the output or library source changes. The player supplies the track list and renders the status.

Use the current Explorer and Bridge together. Explorer sends the playable tracks starting at the selected track in the queue request's `items` array. The Bridge prepares subsequent tracks and handles transport state transitions. Browser polling updates the player and system media controls. It cancels the outstanding status request when polling stops or a new playback session is polled.

During UPnP playback, Previous and Next use the same track eligibility as the Bridge queue. Next leaves the current track selected at the end of that queue. Selecting a browser-only track stops UPnP polling, schedules the previous renderer to stop and starts browser playback from the user's click. A subsequent UPnP start waits for the pending stop. `remotePlayback.js` keeps the renderer position separate from the slider preview and discards the preview when the renderer advances to another track.

When the browser exposes system media controls, play, pause and seek target the active output. UPnP playback state and position come from the renderer. Browser audio reports duration and playback rate changes even while paused. The player clears the reported position when the track changes or playback is cleared.

The optional Bridge is a Python HTTP/UPnP service (`tools/upnp-bridge/upnp_bridge.py`) with a Swift macOS menu-bar wrapper. It serves a bundled copy of the static Explorer, discovers and controls UPnP renderers, manages queued playback and can proxy audio when needed. The hosted Explorer reaches it through a configured HTTPS/Tailscale Serve address; the bundled local Explorer can use loopback. Renderer control requires a per-installation pairing code even through Tailscale Serve. Tailscale grants or ACLs govern reachability and browser origin checks provide an additional restriction. The installation allowlist covers both proxied and renderer-bound stream destinations. The proxy uses its own HTTP client with redirects disabled. The Bridge constructs renderer metadata from track fields and returns the browser-generated queue track identifier in renderer state. UPnP output is limited to the Navidrome source on desktop.

GitHub Pages publishes the repository root from `main`. The Bridge DMG build uses `tools/upnp-bridge/macos/build_macos.sh` and `.github/workflows/bridge-macos.yml`. Both use `release_metadata.py` to read the versions from the webapp config and Bridge service and derive the bundle and release names. The build copies the current `index.html`, `support.html`, icons and `assets/` into the app. A public release requires Developer ID signing and Apple notarization. See `tools/upnp-bridge/README.md` for build and deployment details.
