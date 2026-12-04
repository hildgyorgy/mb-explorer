import assert from "node:assert/strict";
import { parseClock, remoteItem } from "../assets/js/features/remotePlayback.js";

const entry = {
  title: "A & B",
  localTrack: {
    playbackUrl: "https://music.example/track?a=1&b=2",
    rendererPlaybackUrl: "https://bridge.example/proxy/1",
    track: { providerItemId: "track-1", contentType: "audio/flac", duration: 125.4 },
    album: { artist_name: "Artist", album_name: "Album" },
  },
};
const item = remoteItem(entry);
assert.equal(item.uri, entry.localTrack.playbackUrl);
assert.equal(item.rendererUri, entry.localTrack.rendererPlaybackUrl);
assert.match(item.metadata, /<dc:title>A &amp; B<\/dc:title>/);
assert.match(item.metadata, /duration="0:02:05"/);
assert.match(item.metadata, /https:\/\/music\.example\/track\?a=1&amp;b=2/);
assert.equal(parseClock("1:02:03"), 3723);
assert.equal(parseClock("bad"), 0);

console.log("Remote playback item and clock regressions passed.");
