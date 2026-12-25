import assert from "node:assert/strict";
import { isSamePlaybackTrack } from "../assets/js/features/playbackTrack.js";

const file = {};
const anotherFile = {};
const local = { localTrack: { relativePath: "disc/01.flac", file } };
assert.equal(isSamePlaybackTrack(local,
  { localTrack: { relativePath: "disc/01.flac", file: anotherFile } }), true);
assert.equal(isSamePlaybackTrack(local,
  { localTrack: { relativePath: "disc/02.flac", file } }), false);
assert.equal(isSamePlaybackTrack(
  { localTrack: { sourceId: "folder-a", relativePath: "disc/01.flac" } },
  { localTrack: { sourceId: "folder-b", relativePath: "disc/01.flac" } },
), false);

const fileOnly = { localTrack: { file } };
assert.equal(isSamePlaybackTrack(fileOnly, { localTrack: { file } }), true);
assert.equal(isSamePlaybackTrack(fileOnly, { localTrack: { file: anotherFile } }), false);

const stream = { localTrack: { playbackUrl: "https://music.example/track/1" } };
assert.equal(isSamePlaybackTrack(stream,
  { localTrack: { playbackUrl: "https://music.example/track/1" } }), true);
assert.equal(isSamePlaybackTrack(stream,
  { localTrack: { playbackUrl: "https://music.example/track/2" } }), false);
assert.equal(isSamePlaybackTrack(
  { localTrack: { providerSourceId: "server|user", providerItemId: "song-1", playbackUrl: "https://old.example/stream" } },
  { localTrack: { providerSourceId: "server|user", providerItemId: "song-1", playbackUrl: "https://new.example/stream" } },
), true);
assert.equal(isSamePlaybackTrack(
  { localTrack: { providerSourceId: "server-a|user", providerItemId: "song-1" } },
  { localTrack: { providerSourceId: "server-b|user", providerItemId: "song-1" } },
), false);
assert.equal(isSamePlaybackTrack(null, stream), false);
console.log("Playback track identity regressions passed.");
