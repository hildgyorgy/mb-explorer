import assert from "node:assert/strict";
import { parseClock, readRemoteState, remoteItem, remoteQueue } from "../assets/js/features/remotePlayback.js";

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
assert.equal(item.title, "A & B");
assert.equal(item.duration, "0:02:05");
assert.equal(parseClock("1:02:03"), 3723);
assert.equal(parseClock("bad"), 0);
const later = { localTrack: { playbackUrl: "https://music.example/later", track: {} } };
const tracks = [entry, { title: "Unavailable" }, later];
const isPlayable = (track) => !!track?.localTrack?.playbackUrl;
const queue = remoteQueue(tracks, 0, isPlayable);
assert.deepEqual(queue.map(({ trackId }) => trackId), [item.trackId, remoteItem(later).trackId]);
assert.deepEqual(queue.map((queued) => queued.uri), [entry.localTrack.playbackUrl, later.localTrack.playbackUrl]);
assert.deepEqual(remoteQueue(tracks, 2, isPlayable), [remoteItem(later)]);
assert.deepEqual(readRemoteState({
  trackId: item.trackId,
  CurrentTransportState: "PLAYING",
  RelTime: "0:00:10",
  TrackDuration: "0:02:05",
}, [entry]), { playing: true, currentTime: 10, duration: 125, index: 0 });
assert.deepEqual(readRemoteState({ CurrentTransportState: "STOPPED" }, [entry]),
  { playing: false, currentTime: 0, duration: 0, index: -1 });
assert.equal(readRemoteState({ trackId: remoteItem({ ...entry }).trackId }, tracks).index, -1);

console.log("Remote playback item and clock regressions passed.");
