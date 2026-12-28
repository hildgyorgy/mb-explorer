import assert from "node:assert/strict";

const artistId = "e20747e7-55a4-452e-8766-7b985585082d";
const header = { innerHTML: "", textContent: "" };
const body = { innerHTML: "" };
const wikiSlot = { innerHTML: "" };
const discography = new EventTarget();
const scroll = { scrollTop: 0 };
let retry;
const slot = {
  _html: "",
  get innerHTML() { return this._html; },
  set innerHTML(value) { this._html = value; retry = new EventTarget(); },
  querySelector(selector) {
    if (selector === ".ap-disco-retry" && this._html.includes("ap-disco-retry")) return retry;
    if (selector === ".ap-disco-scroll" && this._html.includes("ap-disco-scroll")) return scroll;
    return null;
  },
  insertAdjacentHTML(_position, html) { this._html += html; },
};
const panel = {
  isConnected: true,
  focus() {},
  querySelector(selector) {
    if (selector === ".ap-header") return header;
    if (selector === ".ap-body") return body;
    if (selector === ".ap-wiki-slot") return wikiSlot;
    if (selector === ".ap-discography-slot") return slot;
    if (selector === ".ap-discography" && slot.innerHTML.includes("ap-discography")) return discography;
    return null;
  },
  querySelectorAll() { return []; },
  contains() { return false; },
};
const anchor = {
  firstChild: null,
  insertBefore(child) { assert.equal(child, panel); },
  querySelector() { return panel; },
};
globalThis.window = new EventTarget();
globalThis.document = {
  createElement() { return panel; },
  addEventListener() {},
  removeEventListener() {},
};
let secondPageRequests = 0;
globalThis.fetch = async (url) => {
  const target = String(url);
  if (target.includes("/artist/")) return { ok: true, json: async () => ({ id: artistId, name: "Frank Zappa", relations: [] }) };
  if (target.includes("/release-group?") && target.includes("offset=0")) {
    return { ok: true, json: async () => ({ "release-group-count": 101,
      "release-groups": Array.from({ length: 100 }, (_, index) => ({ id: `group-${index}`, title: `Album ${index}` })) }) };
  }
  if (target.includes("/release-group?") && target.includes("offset=100")) {
    secondPageRequests += 1;
    if (secondPageRequests <= 3) return { ok: false, status: 503, statusText: "Busy", headers: { get: () => null } };
    return { ok: true, json: async () => ({ "release-group-count": 101,
      "release-groups": [{ id: "last-group", title: "Final album" }] }) };
  }
  if (target.includes("/release?")) return { ok: true, json: async () => ({ releases: [] }) };
  throw new Error(`Unexpected request: ${url}`);
};
const until = async (predicate) => {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("Timed out waiting for artist discography");
};
const warning = console.warn;
console.warn = () => {};
try {
  const { openArtistPanel } = await import("../assets/js/features/artistPanel.js");
  await openArtistPanel(artistId, anchor, () => {});
  assert.match(slot.innerHTML, /Album 99/);
  assert.doesNotMatch(slot.innerHTML, /Final album/);
  await until(() => slot.innerHTML.includes("Only 100 of 101 release groups loaded"));
  assert.match(slot.innerHTML, /Album 99/);
  slot.querySelector(".ap-disco-retry").dispatchEvent(new Event("click"));
  await until(() => slot.innerHTML.includes("Final album"));
  assert.equal(secondPageRequests, 4);
  assert.doesNotMatch(slot.innerHTML, /Only 100 of 101/);
} finally { console.warn = warning; }
console.log("The first 100 release groups remain visible when the next page fails and retry completes the list.");
