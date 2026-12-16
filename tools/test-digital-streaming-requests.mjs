import assert from "node:assert/strict";
import { loadReleaseUrlRelations } from "../assets/js/services/api.js";

let calls = 0;
globalThis.fetch = async () => {
  calls += 1;
  if (calls === 1) return { ok: false, status: 503, statusText: "Busy", headers: { get: () => "0" } };
  return { ok: true, json: async () => ({ relations: [{ target_type: "url", url: { resource: "https://open.spotify.com/album/example" } }] }) };
};
const release = await loadReleaseUrlRelations("digital-release");
assert.equal(calls, 2, "temporary MusicBrainz failure should be retried");
assert.equal(release.relations[0].url.resource, "https://open.spotify.com/album/example");

let current = false;
assert.equal(await loadReleaseUrlRelations("stale-release", () => current), null);
assert.equal(calls, 2, "stale release should not start a MusicBrainz request");

console.log("Digital streaming relation retries and stale requests passed.");
