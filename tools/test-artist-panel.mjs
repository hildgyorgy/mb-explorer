import assert from "node:assert/strict";

const artistId = "e20747e7-55a4-452e-8766-7b985585082d";
const header = { innerHTML: "", textContent: "" };
const retry = new EventTarget();
const scroll = { scrollTop: 0 };
const slot = {
  innerHTML: "",
  querySelector(selector) {
    if (selector === ".ap-disco-retry" && this.innerHTML.includes("ap-disco-retry")) return retry;
    if (selector === ".ap-disco-scroll" && this.innerHTML.includes("ap-disco-scroll")) return scroll;
    return null;
  },
  insertAdjacentHTML(_position, html) { this.innerHTML += html; },
};
const discography = new EventTarget();
const body = { innerHTML: "" };
const wikiSlot = { innerHTML: "" };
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
let groupRequests = 0;
let artistRequests = 0;
globalThis.fetch = async (url) => {
  if (String(url).includes("/artist/")) {
    artistRequests += 1;
    if (artistRequests < 3) return { ok: false, status: 503, statusText: "Busy" };
    return { ok: true, json: async () => ({ id: artistId, name: "Frank Zappa", relations: [] }) };
  }
  if (String(url).includes("/release-group?")) {
    groupRequests += 1;
    if (groupRequests <= 3) {
      return { ok: false, status: 503, statusText: "Service Unavailable", headers: { get: () => null } };
    }
    return { ok: true, json: async () => ({ "release-group-count": 1,
      "release-groups": [{ id: "11111111-1111-4111-8111-111111111111", title: "Album" }] }) };
  }
  if (String(url).includes("/release?")) return { ok: true, json: async () => ({ releases: [] }) };
  throw new Error(`Unexpected request: ${url}`);
};
const warning = console.warn;
console.warn = () => {};
try {
  const { openArtistPanel } = await import("../assets/js/features/artistPanel.js");
  await openArtistPanel(artistId, anchor, () => {});
  assert.match(header.innerHTML, /Frank Zappa/);
  assert.match(slot.innerHTML, /Discography temporarily unavailable/);
  retry.dispatchEvent(new Event("click"));
  for (let attempt = 0; attempt < 100 && !slot.innerHTML.includes("Album"); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.match(slot.innerHTML, /Album/);
  assert.doesNotMatch(slot.innerHTML, /temporarily unavailable/);
  assert.equal(artistRequests, 3);
  assert.equal(groupRequests, 4);
} finally { console.warn = warning; }
console.log("Artist details remain visible after 503 and the 100-item discography page can be retried.");
