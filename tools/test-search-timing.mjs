import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { CONFIG } from "../assets/js/core/config.js";
import { STATE } from "../assets/js/core/state.js";
import { buildReleaseSearchQuery } from "../assets/js/services/api.js";
import { createSearchController } from "../assets/js/ui/searchController.js";

const field = {
  value: "",
  dataset: {},
  classList: { remove() {} },
  listeners: {},
  addEventListener(name, listener) { this.listeners[name] = listener; },
};
const results = {
  addEventListener() {},
  querySelector() { return null; },
  querySelectorAll() { return []; },
  replaceChildren() { this.innerHTML = ""; },
};
globalThis.document = {
  getElementById(id) { return { omni: field, results }[id]; },
  addEventListener() {},
};

const requests = [];
globalThis.fetch = (url) => new Promise((resolve) => {
  requests.push({ query: new URL(url).searchParams.get("query"), startedAt: performance.now(), resolve });
});

const openedReleases = [];
const search = createSearchController({ onGoByMbid: (mbid) => openedReleases.push(mbid) });
search.init();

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

assert.match(buildReleaseSearchQuery("deutsche"), /release:.* OR artist:/);
assert.equal(buildReleaseSearchQuery(", deutsche"), 'release:"deutsche"');
assert.equal(buildReleaseSearchQuery("deutsche,"), 'artist:"deutsche"');
assert.equal(buildReleaseSearchQuery(", Deutsche Grammophon"),
  '(release:"Deutsche Grammophon"^4 OR (release:"Deutsche" AND release:"Grammophon"))');
assert.equal(buildReleaseSearchQuery("miles davis, kind of blue"),
  '(artist:"miles davis"^4 OR (artist:"miles" AND artist:"davis")) AND ' +
  '(release:"kind of blue"^4 OR (release:"kind" AND release:"of" AND release:"blue"))');

async function waitForRequests(count) {
  const deadline = performance.now() + 3000;
  while (requests.length < count && performance.now() < deadline) await delay(15);
  assert.equal(requests.length, count);
}

// An earlier failure cannot appear under a newly edited query.
type("deutsc");
await waitForRequests(1);
type("deutsch");
requests[0].resolve(unavailable);
await delay(0);
assert.match(results.innerHTML, /Searching…/);
await searchDelay();
assert.equal(requests.length, 1);
type("deutsche");
await waitForRequests(2);
assert.match(requests[1].query, /"deutsche"/);
assert.ok(requests[1].startedAt - requests[0].startedAt >= 1000);

// Different text with the same API query shares the in-flight request.
type("deutsche ");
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

// A transient error retries the current query once without editing the text.
type("miles davis");
await waitForRequests(3);
requests[2].resolve(unavailable);
await delay(0);
assert.match(results.innerHTML, /Searching…/);
await waitForRequests(4);
assert.equal(requests[2].query, requests[3].query);
assert.ok(requests[3].startedAt - requests[2].startedAt >= 1000);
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
await waitForRequests(5);
requests[4].resolve(release("Three letters"));
await delay(0);
assert.match(results.innerHTML, /Three letters/);

type("busy");
await waitForRequests(6);
requests[5].resolve(unavailable);
await waitForRequests(7);
requests[6].resolve(unavailable);
await delay(0);
assert.match(results.innerHTML, /MusicBrainz is busy/);

type("deutsche");
await searchDelay();
await press("Enter");
assert.deepEqual(openedReleases, ["release-id"]);
search.reset();
await press("Enter");
assert.deepEqual(openedReleases, ["release-id"]);
assert.deepEqual(STATE.search.items, []);

type("pending home reset");
await waitForRequests(8);
search.reset();
requests[7].resolve(release("Late release"));
await delay(0);
assert.equal(field.value, "");
assert.equal(results.hidden, true);
assert.equal(results.innerHTML, "");
assert.deepEqual(STATE.search.items, []);

console.log("Search timing regressions passed.");
