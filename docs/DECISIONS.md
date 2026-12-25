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

Now Playing is a full-screen listening view. It keeps two analog-inspired VU needles and their dBFS/full-scale markings, with a two-channel logarithmic frequency analyzer below. The spectrum covers 20 Hz–20 kHz, subject to the browser audio context's Nyquist limit, and uses a longer FFT window for better bass resolution. Rounded, muted bars and short frequency ticks keep it readable without crowding the gauges. The upper area stays open for future track details. The shared mini-player remains at the bottom, and its button opens or closes the view while playback continues. The VU needles currently extend through the spectrum; keep that appearance until a later visual review.

Slate is the default glass palette, with Petrol as an option. Both share the same grain and lighting across the release view, fixed search header and meter. Petrol pairs its glass tones with red-orange interface accents and coral meter needles. Header buttons, release links and tabs use the same subtle overlay as track highlights, with a stronger overlay and an accented label for the selected tab. Selected Settings buttons use a frosted surface with the palette accent on the label. The glass palette is independent of the light/dark preference.

The home logo uses the original blue artwork in Slate and a red-orange tint in Petrol. The getting-started guide, Help, Settings, Navidrome and UPnP renderer dialogs share a small close mark in the primary text color, centered on the upper-right corner radius. Help and Settings open directly to their content and retain accessible dialog names.
