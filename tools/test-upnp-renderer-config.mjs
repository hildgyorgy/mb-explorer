import assert from "node:assert/strict";

const values = new Map();
globalThis.localStorage = {
  getItem: (key) => values.get(key) ?? null,
  setItem: (key, value) => values.set(key, String(value)),
  removeItem: (key) => values.delete(key),
};
globalThis.location = { protocol: "https:" };
globalThis.CustomEvent = class CustomEvent {
  constructor(type) { this.type = type; }
};
globalThis.window = { addEventListener() {}, dispatchEvent() {} };

const upnp = await import("../assets/js/services/upnpRenderer.js");

assert.equal(upnp.normalizeBridgeUrl(""), "http://127.0.0.1:9181");
assert.equal(
  upnp.normalizeBridgeUrl("umbrel.example.ts.net/"),
  "https://umbrel.example.ts.net"
);
assert.throws(
  () => upnp.normalizeBridgeUrl("http://umbrel.local:9181"),
  /HTTPS bridge address/
);

const remote = upnp.setBridgeUrl("https://umbrel.example.ts.net");
assert.equal(upnp.getBridgeUrl(), remote);
await assert.rejects(upnp.discoverBridgeRenderers(remote), /pairing code/);
globalThis.fetch = async (url, options) => {
  assert.equal(url, `${remote}/renderers`);
  assert.equal(options.headers.Authorization, "Bearer fixture-code");
  assert.equal(options.redirect, "error");
  return { ok: true, json: async () => ({ protocol: 2, renderers: [{ id: "uuid:avm" }] }) };
};
await upnp.discoverBridgeRenderers(remote, "fixture-code");
const activeRenderer = upnp.selectBridgeRenderer({ id: "uuid:avm", friendlyName: "AVM Audio" }, remote);
assert.equal(upnp.getRendererRestoreState(), "renderer");
assert.deepEqual(upnp.getSavedRendererPreference(), {
  bridgeUrl: remote,
  id: "uuid:avm",
  friendlyName: "AVM Audio",
});
const requests = [];
globalThis.fetch = async (url, options) => {
  requests.push({ url: new URL(url), options });
  return { ok: true, json: async () => ({ CurrentTransportState: "PLAYING" }) };
};
// A selection change must not redirect requests for the active session.
upnp.selectBridgeRenderer({ id: "new-renderer" }, "https://another.example.ts.net");
assert.equal(upnp.getBridgePairingCode("https://another.example.ts.net"), "");
await upnp.seekBridgeRenderer(activeRenderer, 42);
assert.deepEqual(JSON.parse(requests[0].options.body), { seconds: 42 });
const controller = new AbortController();
assert.deepEqual(await upnp.getRendererState(activeRenderer, controller.signal), { CurrentTransportState: "PLAYING" });
assert.equal(requests[1].options.signal, controller.signal);
await upnp.setBridgePlayback(activeRenderer, true);
await upnp.setBridgePlayback(activeRenderer, false);
globalThis.fetch = async () => ({
  ok: false,
  status: 400,
  json: async () => ({ error: "Navidrome stream rejected https://music.example/rest/stream.view?token=secret" }),
});
await assert.rejects(upnp.setBridgeQueue(activeRenderer, []), (error) => {
  assert.match(error.message, /Navidrome stream rejected/);
  assert.doesNotMatch(error.message, /https:\/\/|token=secret/);
  return true;
});
assert.ok(requests.every(({ options }) => options.headers.Authorization === "Bearer fixture-code"));
assert.deepEqual(requests.map(({ url }) => url.href), [
  `${remote}/renderers/uuid%3Aavm/seek`,
  `${remote}/renderers/uuid%3Aavm/state`,
  `${remote}/renderers/uuid%3Aavm/play`,
  `${remote}/renderers/uuid%3Aavm/pause`,
]);
upnp.disconnectRenderer();
assert.equal(upnp.getSavedRendererPreference(), null);
const restoreGeneration = upnp.beginSavedRendererRestore();
const waitingForRestore = upnp.waitForSavedRendererRestore();
upnp.finishSavedRendererRestore(restoreGeneration, false);
assert.equal(await waitingForRestore, "failed");
const canceledGeneration = upnp.beginSavedRendererRestore();
const canceledRestore = upnp.waitForSavedRendererRestore();
upnp.disconnectRenderer();
assert.equal(await canceledRestore, "system");
upnp.finishSavedRendererRestore(canceledGeneration, false);
assert.equal(upnp.getRendererRestoreState(), "system");

const { bindPlaybackSetup } = await import("../assets/js/ui/playbackSetup.js");
const { setActiveLibrarySource } = await import("../assets/js/core/librarySource.js");
class Control {
  dataset = {};
  classList = { toggle() {}, add() {}, remove() {} };
  handlers = new Map();
  addEventListener(name, callback) { this.handlers.set(name, callback); }
  setAttribute() {}
  append() {}
  click() { return this.handlers.get("click")?.(); }
}
const controls = new Map([
  "homeSourceLocal", "homeSourceNavidrome", "homeOutputSystem", "homeOutputRenderer",
  "openCompatibilityReport", "discoverRenderers", "rendererStatus",
].map((id) => [id, new Control()]));
const root = {
  body: { dataset: {} },
  getElementById: (id) => controls.get(id) || null,
  querySelectorAll: () => [],
  createElement: () => new Control(),
};
const scans = [];
globalThis.fetch = () => new Promise((resolve, reject) => scans.push({ resolve, reject }));
const foundResponse = {
  ok: true, json: async () => ({ protocol: 2, renderers: [{ id: "uuid:saved" }] }),
};
const savedKey = "musicbrainz-explorer.upnp.renderer";
const savedPreference = { id: "uuid:saved", bridgeUrl: remote };
upnp.setBridgeUrl(remote);
values.set(savedKey, JSON.stringify(savedPreference));
setActiveLibrarySource("navidrome");
bindPlaybackSetup(root);
assert.equal(upnp.getRendererRestoreState(), "restoring");
const firstRestore = upnp.waitForSavedRendererRestore();
setActiveLibrarySource("local");
assert.equal(await firstRestore, "system");
assert.deepEqual(upnp.getSavedRendererPreference(), savedPreference);
setActiveLibrarySource("navidrome");
assert.equal(scans.length, 2, "Returning to Navidrome starts a fresh restore");
scans[0].resolve(foundResponse);
await new Promise(setImmediate);
assert.equal(upnp.getRenderer(), null, "Old discovery must not select a renderer");

const interruptedRestore = upnp.waitForSavedRendererRestore();
const manualScan = controls.get("discoverRenderers").click();
assert.equal(await interruptedRestore, "system");
scans[2].resolve(foundResponse);
await manualScan;
scans[1].reject(new Error("Late restore error"));
await new Promise(setImmediate);
assert.equal(upnp.getRendererRestoreState(), "system");
assert.equal(upnp.getRenderer(), null);
assert.deepEqual(upnp.getSavedRendererPreference(), savedPreference);

setActiveLibrarySource("local");
setActiveLibrarySource("navidrome");
const failedRestore = upnp.waitForSavedRendererRestore();
scans[3].reject(new Error("Bridge offline"));
assert.equal(await failedRestore, "failed");
assert.match(controls.get("rendererStatus").textContent, /Bridge offline/);
setActiveLibrarySource("local");
setActiveLibrarySource("navidrome");
const explicitSystemAudio = upnp.waitForSavedRendererRestore();
controls.get("homeOutputSystem").click();
assert.equal(await explicitSystemAudio, "system");
assert.equal(upnp.getSavedRendererPreference(), null);
scans[4].resolve(foundResponse);
await new Promise(setImmediate);
assert.equal(upnp.getRenderer(), null, "Explicit System audio wins over pending discovery");

console.log("UPnP bridge configuration regressions passed.");
