import assert from "node:assert/strict";
import { prepareReleasePlayback, prepareReleaseView } from "../assets/js/features/releaseViewModel.js";
import { connectNavidrome, disconnectNavidrome } from "../assets/js/services/navidrome.js";
import { renderHeader } from "../assets/js/ui/render.js";

globalThis.window = Object.assign(new EventTarget(), { setTimeout, clearTimeout });
const releaseId = "1c061b9c-0acb-4bb5-b66c-3a25da078fb9";
const recording = { id: "a17f937b-ee70-411c-b01b-032be58d0e21" };
const release = {
  rel: {
    id: releaseId,
    title: "Test release",
    media: [{ position: 1, tracks: [{ position: 1, title: "Test track", recording }] }],
  },
  covers: [{ thumb: "back.jpg" }, { front: true, thumb: "front.jpg" }],
};
const album = { id: "album-1", musicBrainzId: releaseId };
const song = { id: "song-1", musicBrainzId: recording.id, discNumber: 1, track: 1 };
const navidromeNotice = /Couldn’t load playback data from Navidrome\./;
const response = (data) => ({
  ok: true,
  json: async () => ({ "subsonic-response": { status: "ok", ...data } }),
});
const publicView = await prepareReleaseView(release);
assert.equal(publicView.header.title, "Test release");
assert.equal(publicView.coverImages.thumb, "front.jpg");
assert.equal(publicView.flatTracks[0].isLocal, false);
assert.doesNotMatch(renderHeader(publicView.header), navidromeNotice);

let loadAlbum = async () => response({ album: { ...album, song: [song] } });
globalThis.fetch = async (url, options) => {
  const path = new URL(url).pathname;
  if (path.endsWith("/ping.view")) return response({ openSubsonic: true });
  if (path.endsWith("/getAlbumList2.view")) {
    return response({ albumList2: { album: Number(options.body.get("offset")) ? [] : [album] } });
  }
  assert.ok(path.endsWith("/getAlbum.view"));
  return loadAlbum();
};
await connectNavidrome({
  serverUrl: "https://music.example.test",
  username: "test",
  userPassword: "fixture",
});
const playable = await prepareReleaseView(release);
assert.equal(playable.viewState.localTrackCount, 1);
assert.equal(playable.flatTracks[0].localTrack.track.providerItemId, song.id);
loadAlbum = async () => response({ album: { ...album, song: [
  { ...song, suffix: "MP3", bitRate: 320 },
  { ...song, id: "song-lossless", suffix: "FLAC", bitDepth: 24, samplingRate: 96000 },
] } });
const duplicatedCopy = await prepareReleaseView(release);
assert.equal(duplicatedCopy.viewState.localTrackCount, 1);
assert.equal(duplicatedCopy.flatTracks[0].localTrack.track.providerItemId, "song-lossless");
const mergedRelease = await prepareReleaseView({
  ...release,
  requestedMbid: releaseId,
  rel: { ...release.rel, id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" },
});
assert.equal(mergedRelease.viewState.localTrackCount, 1);
assert.equal(mergedRelease.flatTracks[0].localTrack.track.providerItemId, "song-lossless");
loadAlbum = async () => response({ album: { ...album, song: [song] } });
loadAlbum = async () => { throw new Error("Offline"); };
const warn = console.warn;
try {
  console.warn = () => {};
  const fallback = await prepareReleaseView(release);
  assert.equal(fallback.header.title, "Test release");
  assert.equal(fallback.viewState.localRelease, false);
  assert.equal(fallback.flatTracks[0].localTrack, null);
  assert.match(renderHeader(fallback.header), navidromeNotice);

  const missing = await prepareReleaseView({ rel: { ...release.rel, id: "a17f937b-ee70-411c-b01b-032be58d0e21" } });
  assert.equal(missing.viewState.localRelease, false);
  assert.doesNotMatch(renderHeader(missing.header), navidromeNotice);
} finally {
  console.warn = warn;
}

let finishLoad;
loadAlbum = () => new Promise((resolve) => { finishLoad = resolve; });
let current = true;
const stale = prepareReleaseView(release, () => current);
current = false;
finishLoad(response({ album: { ...album, song: [song] } }));
assert.equal(await stale, null);
loadAlbum = async () => response({ album: { ...album, song: [song] } });
const disconnected = prepareReleasePlayback(release.rel, playable.flatTracks);
disconnectNavidrome();
const disconnectedResult = await disconnected;
assert.equal(disconnectedResult.localRelease, false);
assert.equal(disconnectedResult.localTrackCount, 0);
assert.equal(playable.flatTracks[0].isLocal, false);

console.log("Release view preparation handles playable, unavailable, and stale library data.");
