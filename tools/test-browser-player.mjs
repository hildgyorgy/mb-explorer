import assert from "node:assert/strict";

class Element {
  children = new Map();
  classList = { toggle() {} };
  dataset = {};
  style = { setProperty() {} };
  querySelector(selector) {
    if (!this.children.has(selector)) this.children.set(selector, new Element());
    return this.children.get(selector);
  }
  closest() { return null; }
  setAttribute() {}
  addEventListener(name, callback) { this[name] = callback; }
}

let audio;
const starts = [];
globalThis.Audio = class {
  paused = true;
  constructor() { audio = this; }
  addEventListener() {}
  pause() { this.paused = true; }
  play() {
    this.paused = false;
    return new Promise((resolve, reject) => starts.push({ resolve, reject }));
  }
  removeAttribute(name) { delete this[name]; }
  load() {}
};
const body = new Element();
body.appendChild = (element) => { body.player = element; element.isConnected = true; };
globalThis.document = { body, createElement: () => new Element(), addEventListener() {} };
globalThis.window = new EventTarget();

const { bindTrackPlayback } = await import("../assets/js/features/player.js");
const urls = ["https://music.example.test/first", "https://music.example.test/second"];
const tracks = urls.map((playbackUrl) => ({ localTrack: { playbackUrl, track: {} } }));
const button = new Element();
bindTrackPlayback({ querySelectorAll: () => [button] }, tracks);
function clickTrack(index) {
  button.dataset.playTrack = String(index);
  return button.click({ preventDefault() {}, stopPropagation() {} });
}

const toggle = body.player.querySelector('[data-player-action="toggle"]');
const first = toggle.click();
assert.equal(audio.src, urls[0]);
const second = clickTrack(1);
starts[1].resolve();
await second;
starts[0].reject(new DOMException("Playback interrupted by a new load", "AbortError"));
await first;
assert.equal(audio.src, urls[1]);
assert.equal(audio.paused, false);
const progress = body.player.querySelector(".mini-player-progress");
progress.value = "12.5";
progress.input();
assert.equal(audio.currentTime, 12.5);

await toggle.click();
const resume = toggle.click();
const warn = console.warn;
try {
  console.warn = () => {};
  starts[2].reject(new Error("Cannot resume"));
  await resume;
} finally {
  console.warn = warn;
}
assert.equal(audio.src, undefined);
console.log("Browser playback interruption and current failure regressions passed.");
