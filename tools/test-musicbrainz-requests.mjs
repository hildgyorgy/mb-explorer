import assert from "node:assert/strict";
import { fetchJSON, loadRecording, loadWork, searchReleases } from "../assets/js/services/api.js";

const calls = [];
globalThis.fetch = async (url) => {
  calls.push({ url: String(url), at: performance.now() });
  return { ok: true, json: async () => ({}) };
};

await Promise.all([
  loadRecording("recording-a"),
  loadRecording("recording-a"),
  loadWork("work-b"),
]);
assert.equal(calls.length, 2, "identical recording requests should share one fetch");
assert.ok(calls[1].at - calls[0].at >= 1050, "MusicBrainz detail requests should be spaced");

let current = true;
const stale = searchReleases("stale query", 5, () => current);
const currentRequest = fetchJSON("https://musicbrainz.org/ws/2/artist/current?fmt=json");
current = false;
assert.deepEqual(await stale, []);
await currentRequest;
assert.equal(calls.length, 3, "stale search must not start a MusicBrainz fetch");

const beforeOtherService = performance.now();
await fetchJSON("https://coverartarchive.org/release/example");
assert.ok(performance.now() - beforeOtherService < 500,
  "Cover Art Archive requests should not wait in the MusicBrainz queue");

const beforeShared = calls.length;
const blocker = fetchJSON("https://musicbrainz.org/ws/2/blocker");
let firstConsumerCurrent = true;
const oldConsumer = searchReleases("shared query", 5, () => firstConsumerCurrent);
const newConsumer = searchReleases("shared query", 5, () => true);
firstConsumerCurrent = false;
await blocker;
assert.deepEqual(await oldConsumer, []);
assert.deepEqual(await newConsumer, []);
assert.equal(calls.length - beforeShared, 2,
  "a current consumer should keep a shared queued search alive");

globalThis.fetch = async (url) => {
  calls.push({ url: String(url), at: performance.now() });
  if (String(url).includes("/busy")) {
    return { ok: false, status: 429, statusText: "Busy",
      headers: { get: () => "2" } };
  }
  return { ok: true, json: async () => ({}) };
};
await assert.rejects(fetchJSON("https://musicbrainz.org/ws/2/busy"), { status: 429 });
const busyAt = calls.at(-1).at;
await fetchJSON("https://musicbrainz.org/ws/2/after-busy");
assert.ok(calls.at(-1).at - busyAt >= 1950, "Retry-After should delay the next request");

const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (callback, delay, ...args) =>
  realSetTimeout(callback, delay === 15000 ? 20 : delay, ...args);
globalThis.fetch = async (url, { signal }) => {
  if (!String(url).endsWith("/stalled-body")) return { ok: true, json: async () => ({ recovered: true }) };
  return {
    ok: true,
    json: () => new Promise((resolve, reject) => {
      const endBody = realSetTimeout(resolve, 200);
      signal.addEventListener("abort", () => {
        clearTimeout(endBody);
        reject(signal.reason);
      }, { once: true });
    }),
  };
};
try {
  const stalled = fetchJSON("https://musicbrainz.org/ws/2/stalled-body");
  const queued = fetchJSON("https://musicbrainz.org/ws/2/after-stall");
  await assert.rejects(stalled, /MusicBrainz request timed out/);
  assert.deepEqual(await queued, { recovered: true });
} finally {
  globalThis.setTimeout = realSetTimeout;
}

console.log("MusicBrainz request scheduling and response body timeout regressions passed.");
