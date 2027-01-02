import assert from "node:assert/strict";
import { formatArtistAlbum, formatSource, formatTime, volumePercent } from "../assets/js/ui/miniPlayer.js";

assert.equal(formatTime(125.9), "02:05");
assert.equal(formatTime(NaN), "00:00");
assert.equal(formatTime(6305), "105:05");
assert.equal(formatSource({ codec: "flac", bit_depth: 24, sample_rate: 96000, channels: 2 }, "local"),
  "LOCAL FILE • FLAC · 24-bit / 96 kHz • STEREO");
assert.equal(formatSource({ codec: "aac", bitrate: 256000, sample_rate: 44100, channels: 1 }, "navidrome"),
  "NAVIDROME • AAC · 256 kbps / 44.1 kHz • MONO");
assert.equal(formatArtistAlbum({ localTrack: { album: { artist_name: "Artist", album_name: "Album" } } }),
  "Artist: Album");
assert.equal(volumePercent(25, 0, 50), 50);

console.log("Mini-player formatting regressions passed.");
