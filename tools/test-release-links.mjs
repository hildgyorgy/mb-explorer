import assert from "node:assert/strict";
import { artistCreditToLinks } from "../assets/js/core/mbLinks.js";
import { pickStreamingLinksFromRelease } from "../assets/js/core/streamingLinks.js";

const credit = artistCreditToLinks([{ name: "Artist", joinphrase: '<img src=x onerror="alert(1)">' }]);
assert.ok(!credit.includes("<img"));
assert.ok(credit.includes("&lt;img"));

const relations = [
  "https://evil.example/?next=spotify.com",
  "https://spotify.com.evil.example/album/1",
  "http://open.spotify.com/album/1",
  "https://open.spotify.com/album/2?x=1&y=2",
  "https://evil.example/?next=tidal.com",
  "https://music.apple.com/album/3",
].map((resource) => ({ target_type: "url", url: { resource } }));
const links = pickStreamingLinksFromRelease({ relations });
assert.equal(links.spotifyUrl, "https://open.spotify.com/album/2?x=1&y=2");
assert.equal(links.appleMusicUrl, "https://music.apple.com/album/3");
assert.equal(links.tidalUrl, "");
console.log("Release link safety checks passed.");
