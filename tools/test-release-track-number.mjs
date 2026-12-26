import assert from "node:assert/strict";
import { prepareReleaseView } from "../assets/js/features/releaseViewModel.js";
import { renderTracksView } from "../assets/js/ui/render.js";

const view = await prepareReleaseView({ rel: {
  id: "1c061b9c-0acb-4bb5-b66c-3a25da078fb9",
  title: "Vinyl",
  media: [{ position: 1, tracks: [
    { position: 1, number: "A1", title: "Side A", recording: { id: "11111111-1111-4111-8111-111111111111" } },
    { position: 2, number: "B1", title: "Side B", recording: { id: "22222222-2222-4222-8222-222222222222" } },
  ] }],
} });

assert.equal(view.flatTracks[0].pos, 1);
assert.equal(view.flatTracks[1].pos, 2);
const html = renderTracksView(view.mediaWithTracks);
assert.match(html, /<td class="num">A1<\/td>/);
assert.match(html, /<td class="num">B1<\/td>/);

console.log("Release track numbers display as printed while playback positions stay numeric.");
