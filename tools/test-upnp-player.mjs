import assert from "node:assert/strict";

class Element {
  constructor() {
    this.children = new Map();
    this.events = new Map();
    this.dataset = {};
    this.style = { setProperty() {} };
    this.classList = { toggle() {} };
  }
  querySelector(selector) {
    if (!this.children.has(selector)) this.children.set(selector, new Element());
    return this.children.get(selector);
  }
  querySelectorAll() { return []; }
  addEventListener(name, callback) { this.events.set(name, callback); }
  setAttribute() {}
}

globalThis.Audio = class {
  currentTime = 0;
  pause() {}
  addEventListener() {}
};
const mediaActions = new Map();
Object.defineProperty(globalThis.navigator, "mediaSession", {
  value: { setActionHandler: (action, callback) => mediaActions.set(action, callback) },
});
const body = new Element();
body.appendChild = (element) => { element.isConnected = true; };
globalThis.document = { body, createElement: () => new Element(), addEventListener() {} };
let poll;
globalThis.window = {
  addEventListener() {},
  dispatchEvent() {},
  setInterval(callback) { poll = callback; return 1; },
};

const { setActiveLibrarySource } = await import("../assets/js/core/librarySource.js");
const { selectBridgeRenderer } = await import("../assets/js/services/upnpRenderer.js");
const { bindTrackPlayback } = await import("../assets/js/features/player.js");
setActiveLibrarySource("navidrome");
selectBridgeRenderer({ id: "renderer" });

const writes = [];
const tracks = [1, 2, 3].map((id) => ({
  title: `Track ${id}`,
  localTrack: { playbackUrl: `https://music.example.test/track/${id}`, track: {} },
}));
globalThis.fetch = async (url, options) => {
  if (options?.method === "POST") writes.push([new URL(url).pathname.split("/").pop(), JSON.parse(options.body)]);
  const result = url.endsWith("/state")
    ? { CurrentURI: tracks[1].localTrack.playbackUrl, CurrentTransportState: "PLAYING", RelTime: "0:00:10" }
    : { bridgeManagesQueue: true };
  return { ok: true, json: async () => result };
};
const play = new Element();
play.dataset.playTrack = "0";
const release = new Element();
release.querySelectorAll = () => [play];
play.closest = () => null;
bindTrackPlayback(release, tracks);
await play.events.get("click")({ preventDefault() {}, stopPropagation() {} });
await poll();
assert.deepEqual(writes.map(([action]) => action), ["queue", "play"]);
mediaActions.get("previoustrack")();
assert.deepEqual(writes.at(-1), ["seek", { seconds: 0 }]);
assert.equal(writes.length, 3);

console.log("UPnP queue ownership and Previous regressions passed.");
