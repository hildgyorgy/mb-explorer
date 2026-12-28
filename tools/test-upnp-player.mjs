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

let audio;
globalThis.Audio = class extends EventTarget {
  currentTime = 0;
  paused = true;
  constructor() { super(); audio = this; }
  pause() { this.paused = true; }
  play() {
    this.paused = false;
    this.dispatchEvent(new Event("play"));
    return Promise.resolve();
  }
  removeAttribute(name) { delete this[name]; }
  load() {}
};
globalThis.AudioContext = class {};
const mediaActions = new Map();
let positionState;
globalThis.MediaMetadata = class {
  constructor(metadata) { Object.assign(this, metadata); }
};
Object.defineProperty(globalThis.navigator, "mediaSession", {
  value: {
    setActionHandler: (action, callback) => mediaActions.set(action, callback),
    setPositionState: (position) => { positionState = position; },
  },
});
const body = new Element();
body.appendChild = (element) => { body.player = element; element.isConnected = true; };
globalThis.document = { body, createElement: () => new Element(), addEventListener() {} };
let poll;
globalThis.window = Object.assign(new EventTarget(), {
  setInterval(callback) { poll = callback; return 1; },
  clearInterval() {},
});

const { setActiveLibrarySource } = await import("../assets/js/core/librarySource.js");
const { selectBridgeRenderer, disconnectRenderer, discoverBridgeRenderers, beginSavedRendererRestore, finishSavedRendererRestore } = await import("../assets/js/services/upnpRenderer.js");
const { remoteItem } = await import("../assets/js/features/remotePlayback.js");
const { bindTrackPlayback } = await import("../assets/js/features/player.js");
setActiveLibrarySource("navidrome");
globalThis.fetch = async () => ({ ok: true, json: async () => ({ protocol: 2, renderers: [{ id: "renderer" }] }) });
await discoverBridgeRenderers(undefined, "test-pairing-code");
selectBridgeRenderer({ id: "renderer" });

const writes = [];
const pendingResponses = new Map();
const targets = [];
const tracks = [1, 2, 3].map((id) => ({
  title: `Track ${id}`,
  localTrack: { playbackUrl: `https://music.example.test/track/${id}`, track: {} },
}));
let polledTrack = tracks[0];
let transportState = "PLAYING";
globalThis.fetch = async (url, options) => {
  const [, , target, action] = new URL(url).pathname.split("/");
  if (options?.method === "POST") {
    writes.push([action, JSON.parse(options.body)]);
    targets.push(target);
  }
  if (pendingResponses.has(action)) {
    await new Promise((resolve) => pendingResponses.set(action, resolve));
  }
  const result = url.endsWith("/state")
    ? { trackId: remoteItem(polledTrack).trackId, CurrentTransportState: transportState, RelTime: "0:00:10", TrackDuration: "0:02:00" }
    : { ok: true };
  return { ok: true, json: async () => result };
};
const play = new Element();
play.dataset.playTrack = "0";
const release = new Element();
release.querySelectorAll = () => [play];
play.closest = () => null;
bindTrackPlayback(release, tracks);
const clickTrack = () => play.events.get("click")({ preventDefault() {}, stopPropagation() {} });
await clickTrack();
assert.equal(writes.length, 0, "UPnP does not start without a direct Home URL");
assert.equal(audio.paused, false, "Navidrome falls back to System audio without a direct Home URL");
audio.pause();
tracks[0].localTrack.rendererPlaybackUrl = "http://music.local:4533/track/1";
for (const track of tracks) track.localTrack.rendererPlaybackUrl = `http://music.local:4533/track/${track.title.at(-1)}`;
await clickTrack();
const meterButton = body.player.querySelector(".mini-player-meter");
assert.equal(meterButton.hidden, true, "UPnP has no browser audio signal");
assert.deepEqual(Object.keys(writes[0][1]), ["items"]);
assert.deepEqual(writes[0][1].items.map((item) => item.uri), tracks.map((track) => track.localTrack.playbackUrl));
assert.deepEqual(writes[0][1].items.map((item) => item.rendererUri), tracks.map((track) => track.localTrack.rendererPlaybackUrl));
const progress = body.player.querySelector(".mini-player-progress");
progress.value = "80";
progress.events.get("input")();
await poll();
assert.equal(progress.value, "80");
assert.equal(positionState.position, 10);
polledTrack = tracks[1];
transportState = "STOPPED";
await poll();
assert.equal(progress.value, "10");
assert.deepEqual(writes.map(([action]) => action), ["queue", "play"]);
transportState = "PLAYING";
await poll();
pendingResponses.set("seek", null);
mediaActions.get("previoustrack")();
assert.deepEqual(writes.at(-1), ["seek", { seconds: 0 }]);
assert.equal(writes.length, 3);

pendingResponses.set("pause", null);
play.dataset.playTrack = "1";
const pause = clickTrack();
await new Promise(setImmediate);
assert.equal(writes.at(-1)[0], "pause");

selectBridgeRenderer({ id: "new-renderer" });
const supersededTrack = clickTrack();
play.dataset.playTrack = "2";
const startOnNewRenderer = clickTrack();
pendingResponses.get("pause")();
await pause;
await new Promise(setImmediate);
assert.deepEqual(writes.map(([action]) => action), ["queue", "play", "seek", "pause"]);

pendingResponses.get("seek")();
await Promise.all([supersededTrack, startOnNewRenderer]);
assert.deepEqual(writes.slice(4).map(([action]) => action), ["stop", "queue", "play"]);
assert.deepEqual(targets.slice(4), ["renderer", "new-renderer", "new-renderer"]);
assert.equal(writes[5][1].items[0].uri, tracks[2].localTrack.playbackUrl);

pendingResponses.set("stop", null);
selectBridgeRenderer({ id: "intermediate-renderer" });
play.dataset.playTrack = "0";
const abandonedOutput = clickTrack();
await new Promise(setImmediate);
assert.equal(writes.at(-1)[0], "stop");
selectBridgeRenderer({ id: "final-renderer" });
pendingResponses.get("stop")();
await abandonedOutput;
assert.deepEqual(writes.slice(7).map(([action]) => action), ["stop"]);

const beforeQueueRace = writes.length;
pendingResponses.set("queue", null);
const firstQueue = clickTrack();
await new Promise(setImmediate);
const finishFirstQueue = pendingResponses.get("queue");
assert.equal(typeof finishFirstQueue, "function");
play.dataset.playTrack = "1";
const supersededQueue = clickTrack();
play.dataset.playTrack = "2";
const latestQueue = clickTrack();
await new Promise(setImmediate);
assert.deepEqual(writes.slice(beforeQueueRace).map(([action]) => action), ["queue"]);

pendingResponses.delete("queue");
finishFirstQueue();
await Promise.all([firstQueue, supersededQueue, latestQueue]);
assert.deepEqual(writes.slice(beforeQueueRace).map(([action]) => action), ["queue", "queue", "play"]);
assert.equal(writes[beforeQueueRace + 1][1].items[0].uri, tracks[2].localTrack.playbackUrl);

const mixedTracks = [tracks[0], { title: "Browser-only track", localTrack: { file: new Blob() } }, tracks[2]];
bindTrackPlayback(release, mixedTracks);
play.dataset.playTrack = "0";
await clickTrack();
const beforeSkipping = writes.length;
mediaActions.get("nexttrack")();
await new Promise(setImmediate);
assert.equal(writes[beforeSkipping]?.[1].items[0].uri, tracks[2].localTrack.playbackUrl);
mediaActions.get("nexttrack")();
await new Promise(setImmediate);
assert.equal(writes.length, beforeSkipping + 2);
mediaActions.get("previoustrack")();
await new Promise(setImmediate);
assert.equal(writes[beforeSkipping + 2]?.[1].items[0].uri, tracks[0].localTrack.playbackUrl);

pendingResponses.delete("seek");
const beforeSlider = writes.length;
progress.value = "18.5";
progress.events.get("input")();
assert.equal(writes.length, beforeSlider);
progress.events.get("change")();
await new Promise(setImmediate);
assert.deepEqual(writes.slice(beforeSlider), [["seek", { seconds: 18.5 }]]);

pendingResponses.delete("pause");
await poll();
const beforeSystemControls = writes.length;
const session = navigator.mediaSession;
await mediaActions.get("pause")();
assert.equal(session.playbackState, "paused");
await mediaActions.get("play")();
assert.equal(session.playbackState, "playing");
await mediaActions.get("seekto")({ seekTime: 26 });
assert.deepEqual(writes.slice(beforeSystemControls), [["pause", {}], ["play", {}], ["seek", { seconds: 26 }]]);
assert.deepEqual(positionState, { duration: 120, playbackRate: 1, position: 26 });

play.dataset.playTrack = "2";
await clickTrack();
assert.equal(positionState, undefined, "A new track starts without the previous position");
await poll();
assert.equal(positionState.position, 10);
pendingResponses.delete("stop");
selectBridgeRenderer({ id: "another-renderer" });
assert.equal(positionState, undefined, "Changing output clears the reported position");
assert.equal(session.playbackState, "none");

await new Promise(setImmediate);
const beforeQueueSwitch = writes.length;
pendingResponses.set("queue", null);
const abandonedQueue = clickTrack();
await new Promise(setImmediate);
const finishAbandonedQueue = pendingResponses.get("queue");
assert.equal(typeof finishAbandonedQueue, "function");
selectBridgeRenderer({ id: "last-renderer" });
play.dataset.playTrack = "0";
const startAfterSwitch = clickTrack();
await new Promise(setImmediate);
assert.deepEqual(writes.slice(beforeQueueSwitch).map(([action]) => action), ["queue"]);

pendingResponses.delete("queue");
finishAbandonedQueue();
await Promise.all([abandonedQueue, startAfterSwitch]);
assert.deepEqual(writes.slice(beforeQueueSwitch).map(([action]) => action), ["queue", "stop", "queue", "play"]);
assert.deepEqual(targets.slice(beforeQueueSwitch), ["another-renderer", "another-renderer", "last-renderer", "last-renderer"]);

pendingResponses.set("seek", null);
const staleSeek = mediaActions.get("seekto")({ seekTime: 50 });
assert.deepEqual(writes.at(-1), ["seek", { seconds: 50 }]);
play.dataset.playTrack = "2";
await clickTrack();
assert.equal(positionState, undefined);
pendingResponses.get("seek")();
await staleSeek;
assert.equal(progress.value, "0", "A seek from the previous queue must not restore its position");
assert.equal(positionState, undefined);
polledTrack = tracks[2];
await poll();
assert.equal(positionState.position, 10);

const queuedCover = { full: "https://covers.example.test/queued.jpg" };
const viewedCover = { full: "https://covers.example.test/viewed.jpg" };
bindTrackPlayback(release, mixedTracks, queuedCover);
pendingResponses.set("queue", null);
play.dataset.playTrack = "0";
const startWhileBrowsing = clickTrack();
await new Promise(setImmediate);
const finishQueue = pendingResponses.get("queue");
assert.equal(typeof finishQueue, "function");
bindTrackPlayback(release, [tracks[1]], viewedCover);
pendingResponses.delete("queue");
finishQueue();
await startWhileBrowsing;
assert.equal(session.metadata.title, tracks[0].title);
assert.equal(session.metadata.artwork[0].src, queuedCover.full);

mediaActions.get("nexttrack")();
await new Promise(setImmediate);
assert.equal(session.metadata.title, tracks[2].title);
assert.equal(session.metadata.artwork[0].src, queuedCover.full);

bindTrackPlayback(release, mixedTracks, queuedCover);
pendingResponses.set("state", null);
const previousPoll = poll();
const finishPreviousPoll = pendingResponses.get("state");
assert.equal(typeof finishPreviousPoll, "function");
pendingResponses.set("stop", null);
const beforeBrowserHandoff = writes.length;
play.dataset.playTrack = "1";
const startInBrowser = clickTrack();
assert.match(audio.src, /^blob:/, "Browser audio starts directly from the click");
await startInBrowser;
assert.equal(session.metadata.title, mixedTracks[1].title);
await new Promise(setImmediate);
assert.deepEqual(writes.slice(beforeBrowserHandoff).map(([action]) => action), ["stop"]);
assert.equal(targets.at(-1), "last-renderer");

pendingResponses.delete("state");
finishPreviousPoll();
await previousPoll;
selectBridgeRenderer({ id: "last-renderer" });
assert.equal(session.metadata.title, mixedTracks[1].title);
assert.equal(audio.paused, false);

play.dataset.playTrack = "2";
const resumeOnBridge = clickTrack();
await new Promise(setImmediate);
assert.deepEqual(writes.slice(beforeBrowserHandoff).map(([action]) => action), ["stop"]);
const finishHandoffStop = pendingResponses.get("stop");
pendingResponses.delete("stop");
finishHandoffStop();
await resumeOnBridge;
assert.deepEqual(writes.slice(beforeBrowserHandoff).map(([action]) => action), ["stop", "queue", "play"]);
assert.equal(audio.src, undefined);
assert.equal(session.metadata.title, tracks[2].title);

disconnectRenderer();
bindTrackPlayback(release, tracks, queuedCover);
await clickTrack();
assert.equal(audio.src, tracks[2].localTrack.playbackUrl);
assert.equal(audio.crossOrigin, "anonymous");
assert.equal(meterButton.hidden, false, "Navidrome through System audio can open the meter");

const savedKey = "musicbrainz-explorer.upnp.renderer";
globalThis.localStorage = {
  getItem: (key) => key === savedKey ? JSON.stringify({ id: "saved", bridgeUrl: "https://bridge.test" }) : null,
  setItem() {},
  removeItem() {},
};
setActiveLibrarySource("local");
bindTrackPlayback(release, mixedTracks, queuedCover);
play.dataset.playTrack = "1";
const restoring = beginSavedRendererRestore();
await clickTrack();
assert.match(audio.src, /^blob:/, "A pending renderer restore does not block local playback");
finishSavedRendererRestore(restoring, false);
await clickTrack();
await clickTrack();
assert.equal(audio.paused, false, "A failed renderer restore does not block local playback");

setActiveLibrarySource("navidrome");
bindTrackPlayback(release, tracks, queuedCover);
play.dataset.playTrack = "0";
const writesBeforeFailure = writes.length;
await clickTrack();
assert.equal(audio.paused, true);
assert.equal(writes.length, writesBeforeFailure);
assert.match(body.player.querySelector(".mini-player-status").textContent, /saved renderer is unavailable/);

console.log("UPnP queue, track navigation, output switching, and system control regressions passed.");
