import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { CONFIG } from "../assets/js/core/config.js";
import { STATE } from "../assets/js/core/state.js";
import { createSearchController } from "../assets/js/ui/searchController.js";

const field = {
  value: "",
  dataset: {},
  classList: { remove() {} },
  listeners: {},
  addEventListener(name, listener) { this.listeners[name] = listener; },
};
const results = { addEventListener() {} };
globalThis.document = {
  getElementById(id) { return { omni: field, results }[id]; },
  addEventListener() {},
};

const requests = [];
globalThis.fetch = (url) => new Promise((resolve) => {
  requests.push({ query: new URL(url).searchParams.get("query"), resolve });
});

const openedReleases = [];
createSearchController({ onGoByMbid: (mbid) => openedReleases.push(mbid) }).init();

function type(value) {
  field.value = value;
  field.listeners.input();
}

function press(key) {
  return field.listeners.keydown({ key, preventDefault() {} });
}

function release(title) {
  return { ok: true, json: async () => ({ releases: [{ id: "release-id", title }] }) };
}

const searchDelay = () => delay(CONFIG.SEARCH_DEBOUNCE_MS + 20);
const unavailable = { ok: false, status: 503, statusText: "Service Unavailable" };

// An earlier failure cannot appear under a newly edited query.
type("deutsc");
await searchDelay();
type("deutsche");
requests[0].resolve(unavailable);
await delay(0);
assert.match(results.innerHTML, /Searching…/);
await searchDelay();

// Different text with the same API query shares the in-flight request.
type(", deutsche");
await searchDelay();
assert.equal(requests.length, 2);
requests[1].resolve(release("Deutsche release"));
await delay(0);
assert.match(results.innerHTML, /Deutsche release/);

// Editing the field clears the previous selection immediately. Returning to
// the same successful query can reuse it without another MusicBrainz call.
type("deutsch");
await press("Enter");
assert.deepEqual(openedReleases, []);
assert.deepEqual(STATE.search.items, []);
type("deutsche");
await searchDelay();
assert.equal(requests.length, 2);
assert.match(results.innerHTML, /Deutsche release/);

// A failure for the current text can be retried.
type("kinda");
await searchDelay();
requests[2].resolve(unavailable);
await delay(0);
assert.match(results.innerHTML, /Search error/);
type(", kinda");
await searchDelay();
assert.equal(requests.length, 4);
assert.equal(requests[2].query, requests[3].query);
requests[3].resolve(release("After retry"));
await delay(0);
assert.match(results.innerHTML, /After retry/);

type("closing");
await press("Escape");
await searchDelay();
assert.equal(results.hidden, true);
assert.equal(requests.length, 4);

for (const query of ["á", "áb", ", á", "á, b", "a, 2", " , "]) {
  type(query);
  assert.match(results.innerHTML, /type 3 or more letters to start search/);
}
await searchDelay();
assert.equal(requests.length, 4);

type(", ábč");
assert.match(results.innerHTML, /Searching…/);
await searchDelay();
assert.equal(requests.length, 5);
requests[4].resolve(release("Three letters"));
await delay(0);
assert.match(results.innerHTML, /Three letters/);

console.log("Search timing regressions passed.");
