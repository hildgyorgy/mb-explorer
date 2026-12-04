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
globalThis.window = { dispatchEvent() {} };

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
upnp.selectBridgeRenderer({ id: "uuid:avm", friendlyName: "AVM Audio" }, remote);
assert.deepEqual(upnp.getSavedRendererPreference(), {
  bridgeUrl: remote,
  id: "uuid:avm",
  friendlyName: "AVM Audio",
});
const requests = [];
globalThis.fetch = async (url, options) => {
  requests.push({ path: new URL(url).pathname, options });
  return { ok: true, json: async () => ({ CurrentTransportState: "PLAYING" }) };
};
await upnp.seekBridgeRenderer(upnp.getRenderer(), 42);
assert.equal(requests[0].path, "/renderers/uuid%3Aavm/seek");
assert.deepEqual(JSON.parse(requests[0].options.body), { seconds: 42 });
assert.deepEqual(await upnp.getRendererState(), { CurrentTransportState: "PLAYING" });
assert.equal(requests[1].path, "/renderers/uuid%3Aavm/state");
upnp.disconnectRenderer();
assert.equal(upnp.getSavedRendererPreference(), null);

console.log("UPnP bridge configuration regressions passed.");
