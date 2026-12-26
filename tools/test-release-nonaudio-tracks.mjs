import assert from "node:assert/strict";
import { prepareReleaseView } from "../assets/js/features/releaseViewModel.js";
import { renderTracksView } from "../assets/js/ui/render.js";

const view = await prepareReleaseView({ rel: {
  id: "1c061b9c-0acb-4bb5-b66c-3a25da078fb9",
  title: "CD with extras",
  media: [{ position: 1, format: "CD", pregap: { number: "0", title: "Pregap audio", length: 3000 },
    tracks: [{ position: 1, number: "1", title: "First audio track", recording: { id: "11111111-1111-4111-8111-111111111111" } }],
    "data-tracks": [{ position: 2, number: "2", title: "Data session", length: 1000, recording: { id: "22222222-2222-4222-8222-222222222222" } }],
  }],
} });

assert.equal(view.flatTracks.length, 1);
assert.equal(view.header.totalTrackCount, 1);
assert.equal(view.mediaWithTracks[0].pregap.title, "Pregap audio");
assert.equal(view.mediaWithTracks[0].dataTracks.length, 1);
view.mediaWithTracks[0].tracks[0].isLocal = true;
const html = renderTracksView(view.mediaWithTracks);
assert.match(html, /non-audio-label">Pregap:<\/span> Pregap audio/);
assert.match(html, /non-audio-label">Data track:<\/span> Data session/);
assert.equal([...html.matchAll(/class="non-audio-track"/g)].length, 2);
assert.equal([...html.matchAll(/data-play-track=/g)].length, 1);
assert.ok(!html.includes('data-rec="22222222-2222-4222-8222-222222222222"'));

console.log("Pregap and data tracks render without changing playable track indexes.");
