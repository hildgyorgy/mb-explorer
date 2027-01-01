# Design decisions

These are current project decisions whose intent is useful beyond the code. Revisit them when requirements change.

## Browsing before playback

MusicBrainz metadata browsing works without an account or connected music library. Playback is an optional layer over the release explorer. This keeps first use possible without granting access to personal files or configuring Navidrome. The home screen is deliberately minimal, but the pulsing logo is labelled and opens a separate getting-started guide; the gear remains for settings. Earlier on-page help was moved into the guide because it made the opening screen crowded.

## Search grammar and request pacing

A comma divides an artist query from a release-title query; an empty side is valid. Without a comma, the app searches across artist and release fields. The controller waits for enough letters and debounces input, while the MusicBrainz service layer spaces all MusicBrainz API requests by at least 1,100 ms; search discards stale results before or after a request. This balances useful feedback with MusicBrainz request limits. Library matches are shown before remote matches and deduplicated by release MBID.

## Fresh artist discography in the browser

The webapp can help check MusicBrainz edits, so opening an artist popup requests current artist and discography data instead of reusing an earlier download. Release groups use MusicBrainz's 100-item page limit. Show each page as it arrives; if a later page fails, preserve the visible results and let the user retry from that page. Keep the existing request spacing and discard results from a popup that has since closed or changed. Native MusiCards can make a different caching tradeoff for browsing and playback.

## MusicBrainz IDs as playback identity

The local index uses embedded MusicBrainz IDs rather than folder names as album identity. One album folder represents one release, and every source folder has its own `library.json`. Multiple connected source folders contribute to one release catalogue; a duplicate release appears once, while an available exact release-track match may come from any source. Track matching prefers the release-track MBID and falls back to a recording MBID only when release-track data is unavailable; a shared recording alone must not imply that another edition or medium is playable. Browser indexing and the Python indexer produce the same index/report roles, so users can choose the indexing method that fits their library.

## Local-first files and separate Bridge

The webapp is served as static files. Browser-authorized local files remain on the user's device; the app does not upload music or indexes. UPnP needs a separate local Bridge because renderers and audio sources are on a private network. The Bridge also bundles the current Explorer for a loopback setup, while hosted use can connect through HTTPS/Tailscale Serve. Public Mac DMGs are expected to be signed and notarized; unsigned Actions artifacts are test packages, not public releases.

## Now Playing display and glass appearance

Now Playing reads the release, artwork and current track from the playback queue so the display follows playback while browsing other releases. The header stacks the artist and release title and gives the track title the largest type. On desktop and landscape tablets the release year and right-aligned File heading share the credit heading row. The Creators column starts at the same centerline as the track title in the wide header. File uses the mini-player's source metadata and omits unavailable fields. The view reuses the release page's credit renderer. The cover and headings stay pinned while the three credit columns scroll together.

The modal keeps the browsing page at its current scroll position. The shared mini-player anchors to the dialog's bottom edge so both follow the same viewport height as mobile browser controls resize it. The controls center on the full viewport in both views so hiding the browsing scrollbar leaves them in place.

System audio starts on the browser's native media element output. Where media element capture works, opening Now Playing feeds a copy of the decoded signal to the meters and releases that capture on close. The audible output stays on the native route. Where capture is unavailable or fails on open, Now Playing automatically routes the playing element through Web Audio and requests the playback audio session category where supported. Closing the view replaces a routed element with a native one, carrying over the source, position and play/pause state. The meter button's glass tooltip identifies the toggle and mentions possible Web Audio routing. It appears after a 400 ms delay on hover or keyboard focus.

On phones in portrait, the left and right meters stack above the compact mini-player. Landscape shows both meters and the spectrum side by side above the mini-player. Tablet portrait keeps the header and credits without the cover, with the meters and spectrum below and the compact mini-player at the bottom. Tablet landscape uses the desktop arrangement with a smaller cover.

The analog needles show dBFS and full-scale amplitude markings. Classic clips them to the window and leaves a small gap between the spectrum baseline and the lower rim. The two-channel spectrum uses a fixed logarithmic scale of 10 Hz–22 kHz, with a tick at 20 Hz. The scale stays consistent across sources, and the browser audio context's Nyquist limit bounds the available data. Equal-width bars show band power from a 16,384-sample FFT. Where a bin overlaps multiple bands, its power is divided among them. Both channels use the same fixed height curve, which keeps weak signals close to the baseline.

Modern is the default Now Playing appearance and draws the meters directly on the textured metal surface. Classic adds a recessed window around the needles and spectrum, and places the mini-player controls on the continuous metal surround. In light mode the frame casts a deeper shadow along the top and left of the window, with softer shadows at the bottom and right. In dark mode the light is strongest along the Classic window's rim, in Slate blue or Olive green. Both appearances use the same meter geometry and scale so switching styles keeps the display in place.

Slate is the default glass palette, with Olive as an option. Both share the same grain and lighting across the release view, fixed search header and Modern meter. Olive pairs its glass tones with red-orange interface accents and coral needles in Modern. Header buttons, release links and tabs use the same subtle overlay as track highlights, with a stronger overlay and an accented label for the selected tab.

The Classic cover fills its recess up to the metal rim and shares the meter window's corner radius. In light mode a soft shadow from the top and left edges gives the recess depth. In dark mode the cover's rim uses the meter window's light color and fades inward over the artwork. In wide layouts the header rule reaches the meter window's outer edges. The cover uses the Modern width where space allows and centers between the left rim, Performers column, header rule and meter window.

Settings groups Layout, Theme and VU + Spectrum at the top, with extra space before the Source and Output controls. All five rows share the same label typography and aligned segmented controls. The tracks have inset shadows in both palettes, and selected buttons use a frosted surface with the palette accent on the label.

The home logo uses the original blue artwork in Slate and a red-orange tint in Olive. The getting-started guide, Help, Settings, Navidrome and UPnP renderer dialogs share a small close mark in the primary text color, centered on the upper-right corner radius. Help and Settings open directly to their content and retain accessible dialog names.
