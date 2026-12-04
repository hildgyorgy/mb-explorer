import assert from "node:assert/strict";
import { nextRemoteItem, parseClock, readRemoteState, remoteItem, remoteQueue } from "../assets/js/features/remotePlayback.js";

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
const later = { localTrack: { playbackUrl: "https://music.example/later", track: {} } };
const tracks = [entry, { title: "Unavailable" }, later];
const isPlayable = (track) => !!track?.localTrack?.playbackUrl;
const queue = remoteQueue(tracks, 0, isPlayable);
assert.deepEqual(queue.items.map((queued) => queued.uri), [entry.localTrack.playbackUrl, later.localTrack.playbackUrl]);
assert.equal(queue.current.uri, entry.localTrack.playbackUrl);
assert.equal(queue.next.uri, later.localTrack.playbackUrl);
assert.equal(nextRemoteItem(tracks, 2, isPlayable), null);
assert.deepEqual(readRemoteState({
  CurrentURI: entry.localTrack.playbackUrl,
  CurrentTransportState: "PLAYING",
  RelTime: "0:00:10",
  TrackDuration: "0:02:05",
}, [entry]), { playing: true, stopped: false, currentTime: 10, duration: 125, index: 0 });
assert.deepEqual(readRemoteState({ CurrentTransportState: "STOPPED" }, [entry]),
  { playing: false, stopped: true, currentTime: 0, duration: 0, index: -1 });

console.log("Remote playback item and clock regressions passed.");
