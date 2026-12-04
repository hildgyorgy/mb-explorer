import assert from "node:assert/strict";
import { createMediaSessionController } from "../assets/js/features/mediaSession.js";

const actions = new Map();
const positions = [];
const session = {
  metadata: null,
  playbackState: "none",
  setActionHandler(action, handler) { actions.set(action, handler); },
  setPositionState(position) { positions.push(position); },
};
Object.defineProperty(globalThis.navigator, "mediaSession", { configurable: true, value: session });
globalThis.MediaMetadata = class {
  constructor(values) { Object.assign(this, values); }
};

let previous = 0;
let next = 0;
let plays = 0;
let pauses = 0;
const audio = {
  duration: 120,
  currentTime: 130,
  playbackRate: 1,
};
const controller = createMediaSessionController({
  onPlay: () => { plays += 1; },
  onPause: () => { pauses += 1; },
  onPrevious: () => { previous += 1; },
  onNext: () => { next += 1; },
  onSeek: (seconds) => { audio.currentTime = seconds; },
});

controller.bindActions();
controller.bindActions();
assert.equal(actions.size, 5);
actions.get("play")();
actions.get("pause")();
actions.get("previoustrack")();
actions.get("nexttrack")();
actions.get("seekto")({ seekTime: 30 });
assert.deepEqual([plays, pauses, previous, next, audio.currentTime], [1, 1, 1, 1, 30]);

controller.updateMetadata({ title: "Track", artist: "Artist", localTrack: { album: { album_name: "Album" } } }, {
  thumb: "https://cover.example/small.jpg",
  large: "https://cover.example/large.jpg",
  full: "https://cover.example/large.jpg",
});
assert.deepEqual(session.metadata.artwork.map((item) => item.src), [
  "https://cover.example/small.jpg", "https://cover.example/large.jpg",
]);
assert.equal(session.metadata.album, "Album");
controller.updatePositionState(audio);
assert.deepEqual(positions[0], { duration: 120, playbackRate: 1, position: 30 });
controller.updateMetadata({ title: "Next track" });
assert.deepEqual(positions, [{ duration: 120, playbackRate: 1, position: 30 }, undefined]);
controller.updatePositionState({ duration: 200, currentTime: 0 });
controller.setPlaybackState("playing");
assert.equal(session.playbackState, "playing");
controller.clearMetadata();
assert.equal(session.metadata, null);
assert.equal(positions.at(-1), undefined);
console.log("Media Session regressions passed.");
