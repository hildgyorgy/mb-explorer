import assert from "node:assert/strict";
import { fetchJSON, loadRecording, loadRelease, loadReleaseVersions, loadWork, searchReleases } from "../assets/js/services/api.js";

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

const attempts = new Map();
const busy = { ok: false, status: 503, statusText: "Busy" };
globalThis.fetch = async (url) => {
  const parsed = new URL(url);
  if (parsed.hostname === "coverartarchive.org") return { ok: true, json: async () => ({ images: [] }) };
  const key = parsed.pathname + (parsed.searchParams.get("release-group") || "");
  const at = attempts.get(key) || [];
  at.push(performance.now());
  attempts.set(key, at);
  if (key.endsWith("missing")) return { ok: false, status: 404 };
  if (at.length < 3 || key.endsWith("exhausted")) return busy;
  return { ok: true, json: async () => ({ id: key, releases: [{ id: "version" }] }) };
};

const [release, versions, recording] = await Promise.all([
  loadRelease("recovered"),
  loadReleaseVersions("group"),
  loadRecording("recovered"),
]);
assert.equal(release.rel.id, "/ws/2/release/recovered");
assert.deepEqual(versions, [{ id: "version" }]);
assert.equal(recording.id, "/ws/2/recording/recovered");
for (const at of attempts.values()) {
  assert.equal(at.length, 3, "detail requests should recover after two busy responses");
  assert.ok(at[1] - at[0] >= 1450 && at[2] - at[1] >= 2950, "detail retries should back off");
}

await assert.rejects(loadRecording("missing"), { status: 404 });
assert.equal(attempts.get("/ws/2/recording/missing").length, 1, "permanent HTTP failures should not retry");
await assert.rejects(loadReleaseVersions("exhausted"), { status: 503 });
assert.equal(attempts.get("/ws/2/releaseexhausted").length, 3, "busy failures should have a retry limit");

let obsolete = false;
let obsoleteAttempts = 0;
globalThis.fetch = async () => {
  obsoleteAttempts += 1;
  realSetTimeout(() => { obsolete = true; }, 25);
  return busy;
};
assert.equal(await loadRelease("obsolete", () => !obsolete), null);
assert.equal(obsoleteAttempts, 1, "superseded release navigation should skip its retries");
console.log("MusicBrainz detail retries, backoff and cancellation regressions passed.");
