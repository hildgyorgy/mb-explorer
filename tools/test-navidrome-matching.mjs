import { matchNavidromeTrack, positiveInteger } from "../assets/js/services/navidromeMatching.mjs";
import { createNavidromeLibrary } from "../assets/js/services/navidromeLibrary.js";

function assertEqual(actual, expected) {
  if (actual !== expected) {
    throw new Error(`Expected ${String(expected)}, received ${String(actual)}.`);
  }
}

const sacd = { discNumber: 2, trackNumber: 1 };
assertEqual(matchNavidromeTrack([sacd], 1, 1, false), null);
assertEqual(matchNavidromeTrack([sacd], 1, 1, true), null);
assertEqual(matchNavidromeTrack([sacd], 2, 1, false), sacd);
assertEqual(matchNavidromeTrack([sacd], 2, 1, true), sacd);
assertEqual(matchNavidromeTrack([{ discNumber: null, trackNumber: null }], 1, 1, true)?.discNumber, null);
assertEqual(matchNavidromeTrack([sacd, { ...sacd }], 2, 1, false), null);
const mp3 = { discNumber: 1, trackNumber: 1, codec: "MP3", sample_rate: 44100, bitrate: 320000, providerItemId: "z-mp3" };
const flac = { discNumber: 1, trackNumber: 1, codec: "FLAC", sample_rate: 44100, bit_depth: 16, providerItemId: "a-flac" };
assertEqual(matchNavidromeTrack([mp3, flac], 1, 1, true), flac);
assertEqual(matchNavidromeTrack([flac, mp3], 1, 1, true), flac);
assertEqual(matchNavidromeTrack([
  { trackNumber: 1, codec: "MP3", bitrate: 320000, providerItemId: "z" },
  { trackNumber: 1, codec: "ALAC", sample_rate: 96000, bit_depth: 24, providerItemId: "a" },
], 1, 1, true)?.providerItemId, "a");
assertEqual(matchNavidromeTrack([{ discNumber: null, trackNumber: 1 }], 2, 1, false), null);
assertEqual(matchNavidromeTrack([{ discNumber: 2, trackNumber: null }], 2, 1, false), null);
assertEqual(matchNavidromeTrack([{ discNumber: 2, trackNumber: 1 }], 2, 2, true), null);
assertEqual(positiveInteger("2"), 2);
for (const invalid of [null, 0, -1, 1.5, "1.5", "2x", "", "0"]) {
  assertEqual(positiveInteger(invalid), null);
}

const timeoutCalls = [];
const releaseId = "11111111-1111-4111-8111-111111111111";
const library = createNavidromeLibrary({
  request: async (name, params, timeoutMs) => {
    timeoutCalls.push([name, timeoutMs]);
    if (name === "getAlbumList2") return { albumList2: { album: params.offset ? [] : [{ id: "album", musicBrainzId: releaseId }] } };
    return new Promise(() => {});
  },
  streamUrl: () => "https://music.example/stream",
  rendererStreamUrl: () => "",
  isCurrent: () => true,
});
await library.load();
void library.prepareRelease(releaseId);
await Promise.resolve();
assertEqual(timeoutCalls[0][1], 30_000);
assertEqual(timeoutCalls.at(-1)[1], 10_000);

const searchRequests = [];
const searchLibrary = createNavidromeLibrary({
  request: async (name, params, timeoutMs) => {
    searchRequests.push({ name, params, timeoutMs });
    if (name === "getAlbumList2") return { albumList2: { album: params.offset ? [] : [{
      id: "search-album", name: "Archive", artist: "Artist", musicBrainzId: releaseId,
    }] } };
    if (name === "search3") return { searchResult3: { song: [{ title: "Moonlight", albumId: "search-album" }] } };
    return { album: { id: "search-album", name: "Archive", artist: "Artist", musicBrainzId: releaseId,
      song: [{ id: "moonlight", title: "Moonlight", musicBrainzId: "33333333-3333-4333-8333-333333333333", discNumber: 1, track: 1 }] } };
  },
  streamUrl: (id) => `https://music.example/${id}`,
  rendererStreamUrl: () => "",
  isCurrent: () => true,
});
await searchLibrary.load();
assertEqual((await searchLibrary.search("Moonlight"))[0]?.mbid, releaseId);
assertEqual(searchRequests.find(({ name }) => name === "search3").timeoutMs, 2500);
await searchLibrary.prepareRelease(releaseId);
const searchCount = searchRequests.filter(({ name }) => name === "search3").length;
assertEqual((await searchLibrary.search("Moonlight"))[0]?.mbid, releaseId);
assertEqual(searchRequests.filter(({ name }) => name === "search3").length, searchCount);
assertEqual((await searchLibrary.search("Artist, Moonlight"))[0]?.mbid, releaseId);

const rankedAlbums = Array.from({ length: 120 }, (_, index) => ({
  id: `prefix-${index}`,
  name: `A Love Story ${String(index).padStart(3, "0")}`,
  artist: "Various Artists",
  musicBrainzId: `01234567-1234-4123-8123-${String(index).padStart(12, "0")}`,
}));
rankedAlbums.push({ id: "exact", name: "Love", artist: "Artist", musicBrainzId: "99999999-9999-4999-8999-999999999999" });
const rankingLibrary = createNavidromeLibrary({
  request: async (name, params) => {
    if (name === "getAlbumList2") return { albumList2: { album: params.offset ? [] : rankedAlbums } };
    return { searchResult3: { song: [] } };
  },
  streamUrl: () => "",
  rendererStreamUrl: () => "",
  isCurrent: () => true,
});
await rankingLibrary.load();
assertEqual((await rankingLibrary.search("love", 50))[0]?.title, "Artist — Love");

if (typeof console !== "undefined") console.log("Navidrome matching regressions passed.");
else if (typeof print === "function") print("Navidrome matching regressions passed.");
