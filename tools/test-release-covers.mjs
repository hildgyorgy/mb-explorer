import assert from "node:assert/strict";
import { loadRelease, loadReleaseCoverGallery } from "../assets/js/services/api.js";

const releaseId = "1c061b9c-0acb-4bb5-b66c-3a25da078fb9";
const release = { id: releaseId, title: "Test release" };
let coverResponse = { images: [
  null,
  { front: true, image: "file:///example.jpg" },
  { image: "https://cover.example/back.jpg", back: true },
  {
    front: true,
    types: ["Front", "Booklet"],
    image: "http://cover.example/front.jpg",
    thumbnails: { 250: "//covers.example/front-250.jpg", 500: "http://cover.example/front-500.jpg" },
    comment: " Front cover ",
  },
  {
    image: "https://user:password@cover.example/insert.jpg",
    thumbnails: { large: "https://[", 1200: "https://cover.example/insert-1200.jpg" },
  },
  {
    thumbnails: { 250: "relative.jpg", 500: "https://cover.example/booklet-500.jpg" },
  },
] };
const requests = [];
globalThis.fetch = async (input) => {
  requests.push(String(input));
  const url = new URL(input);
  return {
    ok: true,
    json: async () => url.hostname === "coverartarchive.org" ? coverResponse : release,
  };
};

const view = await loadRelease(releaseId);
assert.equal(view.rel, release);
assert.ok(requests.some((url) => ["place-rels", "area-rels", "event-rels", "series-rels"].every((include) => url.includes(include))));
assert.equal(view.cover, "https://cover.example/front-500.jpg");
assert.equal(view.coverStatus.state, "loaded");
assert.deepEqual(view.covers.map(({ full, large, thumb }) => [full, large, thumb]), [
  ["https://cover.example/back.jpg", "https://cover.example/back.jpg", "https://cover.example/back.jpg"],
  ["https://cover.example/front.jpg", "https://cover.example/front-500.jpg", "https://covers.example/front-250.jpg"],
  ["https://cover.example/insert-1200.jpg", "https://cover.example/insert-1200.jpg", "https://cover.example/insert-1200.jpg"],
  ["", "https://cover.example/booklet-500.jpg", "https://cover.example/booklet-500.jpg"],
]);
assert.equal(view.covers[1].comment, "Front cover");
assert.deepEqual(view.covers[1].types, ["Front", "Booklet"]);
const { front } = await loadReleaseCoverGallery(releaseId);
assert.equal(front.thumb, "https://covers.example/front-250.jpg");

coverResponse = { images: [{ image: "file:///example.jpg" }] };
assert.deepEqual(await loadReleaseCoverGallery(releaseId), { covers: [], front: null, coverStatus: { state: "unavailable", error: "" } });

globalThis.fetch = async (_input, options) => new Promise((_resolve, reject) => {
  options.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })), { once: true });
});
const timedOut = await loadReleaseCoverGallery(releaseId, 5);
assert.equal(timedOut.coverStatus.state, "error");
assert.match(timedOut.coverStatus.error, /timed out/);
console.log("Cover Art Archive URL normalization and fallback regressions passed.");
