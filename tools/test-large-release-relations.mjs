import assert from "node:assert/strict";
import { loadRelease } from "../assets/js/services/api.js";
import { renderRecordingRelationsStatus } from "../assets/js/ui/render.js";

const makeRelease = (id) => ({
  id,
  title: "Large release",
  media: [{ position: 1, tracks: Array.from({ length: 501 }, (_, index) => ({
    position: index + 1,
    title: `Track ${index + 1}`,
    recording: { id: `10000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`, title: `Track ${index + 1}` },
  })) }],
});
const pageOffsets = new Map();
globalThis.fetch = async (input) => {
  const url = new URL(input);
  if (url.hostname === "coverartarchive.org") return { ok: true, json: async () => ({ images: [] }) };
  if (url.pathname.startsWith("/ws/2/release/")) {
    const id = url.pathname.split("/").at(-1);
    return { ok: true, json: async () => makeRelease(id) };
  }
  assert.equal(url.pathname, "/ws/2/recording");
  const releaseId = url.searchParams.get("release");
  const offset = Number(url.searchParams.get("offset"));
  if (!pageOffsets.has(releaseId)) pageOffsets.set(releaseId, []);
  pageOffsets.get(releaseId).push(offset);
  if (releaseId === "partial" && offset === 100) {
    return { ok: false, status: 500, statusText: "Fixture failure", headers: { get() { return null; } } };
  }
  const count = 501;
  const size = Math.min(100, count - offset);
  return {
    ok: true,
    json: async () => ({
      "recording-count": count,
      recordings: Array.from({ length: size }, (_, index) => {
        const trackNumber = offset + index + 1;
        return {
          id: `10000000-0000-4000-8000-${String(trackNumber).padStart(12, "0")}`,
          relations: [{ type: "performance", "target-type": "work", work: { id: `20000000-0000-4000-8000-${String(trackNumber).padStart(12, "0")}`, title: `Work ${trackNumber}` } }],
        };
      }),
    }),
  };
};

const release = await loadRelease("large");
assert.ok(release.recordingRelationsPromise);
assert.equal(release.rel.recordingRelationsStatus.state, "loading");
await release.recordingRelationsPromise;
assert.equal(release.rel.recordingRelationsStatus.state, "complete");
assert.deepEqual(pageOffsets.get("large"), [0, 100, 200, 300, 400, 500]);
assert.equal(release.rel.media[0].tracks[0].recording.relations[0].work.title, "Work 1");
assert.equal(release.rel.media[0].tracks[500].recording.relations[0].work.title, "Work 501");
assert.equal(renderRecordingRelationsStatus(release.rel), "");

const partial = await loadRelease("partial");
await partial.recordingRelationsPromise;
assert.equal(partial.rel.recordingRelationsStatus.state, "incomplete");
assert.match(renderRecordingRelationsStatus(partial.rel), /Some track credits could not be loaded/);
assert.equal(partial.rel.media[0].tracks[0].recording.relations[0].work.title, "Work 1");
assert.equal(partial.rel.media[0].tracks[150].recording.relations, undefined);

console.log("Large releases page recording relations and report partial hydration failures.");
