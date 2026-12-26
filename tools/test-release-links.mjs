import assert from "node:assert/strict";
import { artistCreditToLinks, artistPanelLink, mbRecordingLink } from "../assets/js/core/mbLinks.js";
import { digitalReleasesNewestFirst, discogsOnlyLinks, mergeDigitalStreamingLinks, pickStreamingLinksFromRelease } from "../assets/js/core/streamingLinks.js";
import { renderAnnotation, renderHeader, renderReleaseLevelCredits } from "../assets/js/ui/render.js";

const credit = artistCreditToLinks([{ name: "Artist", joinphrase: '<img src=x onerror="alert(1)">' }]);
assert.ok(!credit.includes("<img"));
assert.ok(credit.includes("&lt;img"));

const mbid = "1c061b9c-0acb-4bb5-b66c-3a25da078fb9";
const malformedId = `${mbid}/other`;
assert.equal(mbRecordingLink({ id: malformedId, title: "Test <recording>" }), "Test &lt;recording&gt;");
assert.equal(artistPanelLink({ id: malformedId, name: "Artist & guest" }), "Artist &amp; guest");
const panelLink = artistPanelLink({ id: mbid, name: 'Artist "Alias"' });
assert.ok(panelLink.includes(`data-artist-id="${mbid}"`));
assert.ok(panelLink.includes('aria-label="Show Artist &quot;Alias&quot; details"'));
const header = renderHeader({ title: "Release <title>", releaseId: mbid, label: "Label <name>", labelId: malformedId });
assert.ok(header.includes(`href="https://musicbrainz.org/release/${mbid}"`));
assert.ok(header.includes("Release &lt;title&gt;"));
assert.ok(header.includes("Label &lt;name&gt;"));
assert.ok(!header.includes("musicbrainz.org/label/"));
const annotation = renderAnnotation("A **bold** and *italic* note.\n- First item\n- [Official page](https://example.test/a?b=1&c=2)\nRaw <img src=x onerror=alert(1)> [bad](javascript:alert(1))");
assert.match(annotation, /<strong>bold<\/strong>/);
assert.match(annotation, /<em>italic<\/em>/);
assert.match(annotation, /<ul>[\s\S]*<li>First item<\/li>/);
assert.match(annotation, /href="https:\/\/example\.test\/a\?b=1&amp;c=2"/);
assert.match(annotation, /&lt;img src=x onerror=alert\(1\)&gt;/);
assert.doesNotMatch(annotation, /<img|href="javascript:/i);
const mbAnnotation = renderAnnotation("'''Bold''' and ''italic'' [https://example.com|label] [artist:11111111-1111-4111-8111-111111111111|Composer] [javascript:alert(1)]\n    * item [artist:11111111-1111-4111-8111-111111111111|Name]\n= Heading =\n&#91;literal&#93;");
assert.match(mbAnnotation, /<strong>Bold<\/strong>/);
assert.match(mbAnnotation, /<em>italic<\/em>/);
assert.match(mbAnnotation, /href="https:\/\/example\.com\/"[^>]*>label<\/a>/);
assert.match(mbAnnotation, /href="https:\/\/musicbrainz\.org\/artist\/11111111-1111-4111-8111-111111111111"[^>]*>Composer<\/a>/);
assert.match(mbAnnotation, /<li>item[\s\S]*>Name<\/a>/);
assert.match(mbAnnotation, /<h3>Heading<\/h3>/);
assert.match(mbAnnotation, /\[literal\]/);
assert.doesNotMatch(mbAnnotation, /href="javascript:/i);
const credits = renderReleaseLevelCredits({ relations: [
  { type: "recorded at", target_type: "place", place: { id: mbid, name: "Studio" } },
  { type: "performed by", target_type: "unknown", target: { id: mbid, name: "Guest <artist>" } },
] });
assert.ok(credits.includes(`href="https://musicbrainz.org/place/${mbid}"`));
assert.ok(credits.includes('<span class="rlc-value">Guest &lt;artist&gt;</span>'));
const attributedCredits = renderReleaseLevelCredits({ relations: [
  { type: "instrument", target_type: "artist", attributes: ["piano"], "attribute-credits": { piano: "fortepiano" }, artist: { id: mbid, name: "Pianist" }, "target-credit": "The Pianist" },
  { type: "instrument", target_type: "artist", attributes: ["violin"], artist: { id: malformedId, name: "Violinist" } },
  { type: "vocal", target_type: "artist", attributes: ["soprano vocals"], artist: { id: "2c1e0f2d-fb7e-41c4-8aa4-14518a6ea82a", name: "Singer" } },
  { type: "engineer", target_type: "artist", attributes: ["mastering"], artist: { id: "3c1e0f2d-fb7e-41c4-8aa4-14518a6ea82a", name: "Engineer" }, begin: "2015", end: "2017" },
  { type: "remaster", target_type: "release", direction: "forward", release: { id: "4c1e0f2d-fb7e-41c4-8aa4-14518a6ea82a", title: "Remaster target" } },
  { type: "remaster", target_type: "release", direction: "backward", release: { id: "5c1e0f2d-fb7e-41c4-8aa4-14518a6ea82a", title: "Original" } },
  { type: "part of", target_type: "series", series: { id: "6c1e0f2d-fb7e-41c4-8aa4-14518a6ea82a", name: "Series" } },
] });
assert.ok(attributedCredits.includes("fortepiano instrument"));
assert.ok(attributedCredits.includes(`href="https://musicbrainz.org/artist/${mbid}"`));
assert.ok(attributedCredits.includes("The Pianist"));
assert.ok(attributedCredits.includes("violin instrument"));
assert.ok(attributedCredits.includes("soprano vocals"));
assert.ok(attributedCredits.includes("mastering engineer"));
assert.ok(attributedCredits.includes("2015 → 2017"));
assert.ok(attributedCredits.includes("remaster →"));
assert.ok(attributedCredits.includes("← remaster"));
assert.ok(attributedCredits.includes("Series"));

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
const editions = digitalReleasesNewestFirst([
  { id: "cd", date: "2025", media: [{ format: "CD" }] },
  { id: "older", title: "Older", date: "2015", media: [{ format: "Digital Media" }] },
  { id: "newer", title: "Newer", date: "2022", media: [{ format: "Digital Media" }] },
]);
assert.deepEqual(editions.map(({ id }) => id), ["newer", "older"]);
let chosen = discogsOnlyLinks({ discogsUrl: "https://discogs.com/release/1", spotifyUrl: "https://open.spotify.com/album/old" });
chosen = mergeDigitalStreamingLinks(chosen, { spotifyUrl: "https://open.spotify.com/album/new" }, editions[0]);
chosen = mergeDigitalStreamingLinks(chosen, { spotifyUrl: "https://open.spotify.com/album/older", appleMusicUrl: "https://music.apple.com/album/older" }, editions[1]);
assert.equal(chosen.spotifyUrl, "https://open.spotify.com/album/new");
assert.equal(chosen.appleMusicUrl, "https://music.apple.com/album/older");
assert.equal(chosen.discogsUrl, "https://discogs.com/release/1");
assert.ok(renderHeader({ streaming: chosen }).includes('title="Spotify — Newer (2022)"'));
assert.ok(renderHeader({ streaming: chosen }).indexOf('aria-label="Discogs"') < renderHeader({ streaming: chosen }).indexOf('aria-label="Spotify'));
console.log("Release link safety checks passed.");
