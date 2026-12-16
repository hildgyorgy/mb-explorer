import assert from "node:assert/strict";

const artistId = "e20747e7-55a4-452e-8766-7b985585082d";
const header = { innerHTML: "", textContent: "" };
const body = { innerHTML: "" };
const panel = {
  isConnected: true,
  querySelector(selector) {
    if (selector === ".ap-header") return header;
    if (selector === ".ap-body") return body;
    return null;
  },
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
globalThis.fetch = async (url) => {
  if (String(url).includes("/artist/")) {
    return { ok: true, json: async () => ({ id: artistId, name: "Frank Zappa", relations: [] }) };
  }
  if (String(url).includes("/release-group?")) {
    return { ok: false, status: 503, statusText: "Service Unavailable", headers: { get: () => null } };
  }
  throw new Error(`Unexpected request: ${url}`);
};
const warning = console.warn;
console.warn = () => {};
try {
  const { openArtistPanel } = await import("../assets/js/features/artistPanel.js");
  await openArtistPanel(artistId, anchor, () => {});
} finally { console.warn = warning; }
assert.match(header.innerHTML, /Frank Zappa/);
assert.match(body.innerHTML, /Discography temporarily unavailable/);
assert.doesNotMatch(body.innerHTML, /Could not load artist details/);
console.log("Artist details remain visible when MusicBrainz discography returns 503.");
