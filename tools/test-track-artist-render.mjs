import assert from "node:assert/strict";
import { prepareReleaseView } from "../assets/js/features/releaseViewModel.js";
import { renderTracksView } from "../assets/js/ui/render.js";

const artistCredit = (name) => [{ name, artist: { name } }];
const view = await prepareReleaseView({ rel: {
  id: "1c061b9c-0acb-4bb5-b66c-3a25da078fb9",
  title: "Compilation",
  "artist-credit": artistCredit("Various Artists"),
  media: [{ position: 1, tracks: [
    { position: 1, title: "Guest song", "artist-credit": artistCredit("Guest Artist"), recording: { id: "11111111-1111-4111-8111-111111111111" } },
    { position: 2, title: "House song", recording: { id: "22222222-2222-4222-8222-222222222222", "artist-credit": artistCredit("Various Artists") } },
    { position: 3, title: "Unsafe <song>", recording: { id: "33333333-3333-4333-8333-333333333333", "artist-credit": artistCredit("Guest <Artist>") } },
  ] }],
} });

assert.equal(view.mediaWithTracks[0].tracks[0].artist, "Guest Artist");
assert.equal(view.mediaWithTracks[0].tracks[1].artist, "");
assert.equal(view.mediaWithTracks[0].tracks[2].artist, "Guest <Artist>");
const html = renderTracksView(view.mediaWithTracks);
assert.match(html, /class="trk-artist">Guest Artist<\/div>/);
assert.match(html, /class="trk-artist">Guest &lt;Artist&gt;<\/div>/);
assert.doesNotMatch(html, /class="trk-artist">Various Artists<\/div>/);

console.log("Track-level artist credits render for compilation tracks without repeating the release artist.");
