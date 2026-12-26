import assert from "node:assert/strict";
import { loadAllReleaseVersions, loadArtistReleases, loadReleaseVersions } from "../assets/js/services/api.js";

const calls = [];
globalThis.fetch = async (input) => {
  const url = new URL(input);
  const group = url.searchParams.get("release-group");
  const artist = url.searchParams.get("artist");
  const offset = Number(url.searchParams.get("offset") || 0);
  calls.push({ group, artist, offset, at: performance.now() });
  if (group === "partial" && offset === 98) {
    return { ok: false, status: 500, statusText: "Fixture failure", headers: { get() { return null; } } };
  }

  const count = 230;
  const pageSize = offset === 0 ? 98 : offset === 98 ? 100 : 100;
  const remaining = count - offset;
  const size = Math.min(pageSize, remaining);
  return {
    ok: true,
    json: async () => ({
      "release-count": count,
      releases: Array.from({ length: size }, (_, index) => ({ id: `${group || artist}-${offset + index}` })),
    }),
  };
};

const versions = await loadReleaseVersions("big");
assert.equal(versions.length, 230);
assert.equal(versions.complete, true);
assert.deepEqual(calls.filter(({ group }) => group === "big").map(({ offset }) => offset), [0, 98, 198]);

const allVersions = await loadAllReleaseVersions("all-big");
assert.equal(allVersions.length, 230);
assert.equal(allVersions.complete, true);

const artistReleases = await loadArtistReleases("artist-big");
assert.equal(artistReleases.length, 230);
assert.equal(artistReleases.complete, true);
assert.deepEqual(calls.filter(({ artist }) => artist === "artist-big").map(({ offset }) => offset), [0, 98, 198]);

const partial = await loadReleaseVersions("partial");
assert.equal(partial.length, 98);
assert.equal(partial.complete, false);
assert.match(partial.error, /Fixture failure/);

for (let index = 1; index < calls.length; index += 1) {
  assert.ok(calls[index].at - calls[index - 1].at >= 1050, "paged MusicBrainz requests remain spaced");
}

console.log("Release versions and artist availability follow short pages and preserve partial results.");
