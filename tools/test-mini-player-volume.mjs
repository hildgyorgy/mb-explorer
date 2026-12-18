import assert from "node:assert/strict";
import { discoverBridgeRenderers, selectBridgeRenderer } from "../assets/js/services/upnpRenderer.js";
import { bindMiniPlayerVolume } from "../assets/js/ui/miniPlayerVolume.js";

class Element {
  constructor() {
    this.children = new Map();
    this.events = new Map();
    this.hidden = false;
    this.disabled = false;
  }
  querySelector(selector) {
    if (!this.children.has(selector)) this.children.set(selector, new Element());
    return this.children.get(selector);
  }
  addEventListener(name, callback) { this.events.set(name, callback); }
  setAttribute(name, value) { this[name] = value; }
  contains(target) { return target === this; }
}

globalThis.document = { addEventListener() {} };
globalThis.window = { dispatchEvent() {} };
globalThis.fetch = async () => ({ ok: true, json: async () => ({ protocol: 2, renderers: [{ id: "renderer" }] }) });
await discoverBridgeRenderers("https://bridge.example", "test-pairing-code");
selectBridgeRenderer({ id: "renderer", renderingControlUrl: "https://renderer.example/control" }, "https://bridge.example", false);

let resolveVolume;
globalThis.fetch = () => new Promise((resolve) => { resolveVolume = resolve; });
const player = new Element();
const volume = player.querySelector(".mini-player-volume");
const button = volume.querySelector(".mini-player-volume-button");
const popover = volume.querySelector(".mini-player-volume-popover");
popover.hidden = true;
const value = volume.querySelector(".mini-player-volume-value");
const controller = bindMiniPlayerVolume(player);

controller.setAvailable(true);
button.events.get("click")();
assert.equal(popover.hidden, false);
controller.setAvailable(false);
assert.equal(popover.hidden, true);
resolveVolume({ ok: true, json: async () => ({ min: 0, max: 100, volume: 80 }) });
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(popover.hidden, true);
assert.equal(value.textContent, "—");
assert.equal(volume.hidden, true);

console.log("Mini-player volume stale-response regression passed.");
