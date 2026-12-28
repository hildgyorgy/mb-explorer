import assert from "node:assert/strict";
import { SPECTRUM_MIN_HZ, SPECTRUM_MAX_HZ, SPECTRUM_BAR_COUNT } from "../assets/js/core/config.js";
import { createBrowserPlayback } from "../assets/js/features/browserPlayback.js";

const calls = [];
const originalCreate = URL.createObjectURL;
const originalRevoke = URL.revokeObjectURL;
URL.createObjectURL = (file) => { calls.push(["create", file]); return `blob:${file.name}`; };
URL.revokeObjectURL = (url) => { calls.push(["revoke", url]); };

try {
  let audioSrc = "";
  const audio = {
    get src() { return audioSrc; },
    set src(value) {
      if (value === "blob:rejected.flac") throw new Error("Cannot set source");
      calls.push(["source", value]);
      audioSrc = value;
    },
    pause() { calls.push(["pause"]); },
    removeAttribute(name) { calls.push(["remove", name]); audioSrc = ""; },
    load() { calls.push(["load"]); },
  };
  const source = createBrowserPlayback({ audio });
  const file = { name: "song.flac" };
  source.setSource({ kind: "file", value: file });
  assert.equal(audio.src, "blob:song.flac");
  const rejectedFile = { name: "rejected.flac" };
  assert.throws(() => source.setSource({ kind: "file", value: rejectedFile }), /Cannot set source/);
  assert.equal(audio.src, "blob:song.flac");
  assert.deepEqual(calls.filter(([action]) => action === "revoke"), [["revoke", "blob:rejected.flac"]]);

  source.setSource({ kind: "url", value: "https://music.example/song" });
  assert.equal(audio.src, "https://music.example/song");
  assert.deepEqual(calls.slice(-2), [["source", "https://music.example/song"], ["revoke", "blob:song.flac"]]);
  source.setSource({ kind: "file", value: file });
  source.clear();
  assert.equal(audio.src, "");
  assert.deepEqual(calls.slice(-3), [["remove", "src"], ["load"], ["revoke", "blob:song.flac"]]);
} finally {
  URL.createObjectURL = originalCreate;
  URL.revokeObjectURL = originalRevoke;
}

console.log("Browser audio source lifecycle regressions passed.");

const elements = [];
const captured = [];
const playbackChanges = [];
let rejectPendingStream;
const originalAudio = globalThis.Audio;
const originalContext = globalThis.AudioContext;
globalThis.Audio = class extends EventTarget {
  paused = true;
  currentTime = 0;
  playbackRate = 1;
  constructor() {
    super();
    elements.push(this);
  }
  play() {
    if (this.crossOrigin === "anonymous" && this.src?.endsWith("/pending")) {
      return new Promise((resolve, reject) => { rejectPendingStream = reject; });
    }
    if (this.crossOrigin === "anonymous" && this.src?.endsWith("/denied")) {
      return Promise.reject(new DOMException("Unsupported stream", "NotSupportedError"));
    }
    this.paused = false;
    this.dispatchEvent(new Event("play"));
  }
  pause() { this.paused = true; }
  removeAttribute(name) { delete this[name]; }
  load() {}
};
globalThis.AudioContext = class {
  state = "suspended";
  sampleRate = 44100;
  destination = {};
  resume() { this.state = "running"; }
  createChannelSplitter() {
    return { connect(analyser, index) { analyser.sample = index === 0 ? -.5 : .25; } };
  }
  createAnalyser() {
    return {
      get frequencyBinCount() { return this.fftSize / 2; },
      getFloatTimeDomainData(buffer) { buffer.fill(this.sample); },
      getFloatFrequencyData(buffer) {
        buffer.fill(-Infinity);
        const binWidth = 44100 / this.fftSize;
        buffer[Math.round(5 / binWidth)] = -10;
        buffer[Math.round((this.sample < 0 ? 13 : 19) / binWidth)] = -36;
      },
    };
  }
  createMediaElementSource(element) {
    captured.push(element);
    return { connect() {} };
  }
};

try {
  const playback = createBrowserPlayback({ onPlayingChange: (playing) => playbackChanges.push(playing) });
  const file = new Blob(["fixture"]);
  const peaks = [0, 0];
  playback.setSource({ kind: "file", value: file });
  playback.setPlaying(true);
  assert.equal(playback.canMeter, true);
  assert.deepEqual(captured, []);
  assert.equal(await playback.startMeter(), true);
  playback.readPeaks(peaks);
  assert.deepEqual(peaks, [.5, .25]);
  const spectrum = Array.from({ length: 2 }, () => new Float32Array(SPECTRUM_BAR_COUNT).fill(-100));
  playback.readSpectrum(spectrum);
  const expectedPower = 10 ** (-36 / 10) * 2 / .3046;
  for (const [channel, frequency] of [13, 19].entries()) {
    const bars = spectrum[channel];
    const total = bars.reduce((sum, db) => sum + (db > -100 ? 10 ** (db / 10) : 0), 0);
    assert.ok(Math.abs(total / expectedPower - 1) < .00001,
      "splitting a bin must conserve its power and exclude below-range bins");
    const active = bars.findIndex((db) => db > -100);
    const expected = Math.log(frequency / SPECTRUM_MIN_HZ) /
      Math.log(SPECTRUM_MAX_HZ / SPECTRUM_MIN_HZ) * bars.length;
    assert.ok(Math.abs(active - expected) < 3, "the signal must stay near its measured frequency");
  }
  assert.notEqual(spectrum[0].findIndex((db) => db > -100), spectrum[1].findIndex((db) => db > -100),
    "the two low frequencies must land in distinct parts of the spectrum");
  playback.setPlaying(false);
  playback.readSpectrum(spectrum);
  assert.ok(spectrum.every((channel) => channel.every((db) => db === -100)));

  const allowedStream = "https://music.example/stream";
  playback.setSource({ kind: "url", value: allowedStream });
  assert.equal(playback.canMeter, true);
  assert.equal(elements[0].src, allowedStream);
  assert.equal(elements[0].crossOrigin, "anonymous");
  await playback.setPlaying(true);
  assert.equal(await playback.startMeter(), true);
  playback.readPeaks(peaks);
  assert.deepEqual(peaks, [.5, .25]);

  const deniedStream = "https://music.example/denied";
  playback.setSource({ kind: "url", value: deniedStream });
  await playback.setPlaying(true);
  assert.equal(playback.canMeter, true);
  assert.equal(playback.hasMeterSignal, false);
  assert.equal(await playback.startMeter(), false);
  assert.equal(elements[1].src, deniedStream);
  assert.equal(elements[1].crossOrigin, undefined);
  assert.equal(elements[0].src, undefined);
  playback.readPeaks(peaks);
  assert.deepEqual(peaks, [0, 0]);
  assert.equal(playbackChanges.length, 3);
  let audioError = null;
  const errorPlayback = createBrowserPlayback({ onError: (error) => { audioError = error; } });
  errorPlayback.setSource({ kind: "url", value: "https://music.example/broken" });
  elements.at(-1).error = { code: 4 };
  elements.at(-1).dispatchEvent(new Event("error"));
  assert.deepEqual(audioError, { code: 4 });
  elements[0].dispatchEvent(new Event("pause"));
  assert.equal(playbackChanges.length, 3);

  playback.setSource({ kind: "url", value: "https://music.example/pending" });
  const pending = playback.setPlaying(true);
  playback.setSource({ kind: "file", value: file });
  rejectPendingStream(new DOMException("Unsupported stream", "NotSupportedError"));
  await pending;
  assert.equal(elements[1].src, undefined);
  playback.setPlaying(true);
  assert.equal(await playback.startMeter(), true);
  assert.deepEqual(captured, [elements[0]]);
  playback.readPeaks(peaks);
  assert.deepEqual(peaks, [.5, .25]);
  playback.clear();
  assert.equal(playback.canMeter, false);
} finally {
  globalThis.Audio = originalAudio;
  globalThis.AudioContext = originalContext;
}

console.log("Stereo peaks, stream fallback and superseded playback requests passed.");
