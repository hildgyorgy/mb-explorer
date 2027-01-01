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
    addEventListener() {},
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
const capturedStreams = [];
const disconnectedStreams = [];
const playbackChanges = [];
let rejectPendingStream;
const originalAudio = globalThis.Audio;
const originalContext = globalThis.AudioContext;
const originalStream = globalThis.MediaStream;
const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
const audioSession = { type: "auto" };
Object.defineProperty(globalThis, "navigator", { value: { audioSession }, configurable: true });
globalThis.MediaStream = class extends EventTarget {
  constructor(tracks) { super(); this.tracks = tracks; }
  getAudioTracks() { return this.tracks; }
  getTracks() { return this.tracks; }
};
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
  async close() { this.state = "closed"; }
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
    assert.equal(audioSession.type, "playback", "set the playback category before routing audio through Web Audio");
    captured.push(element);
    return { connect() {} };
  }
  createMediaStreamSource(stream) {
    capturedStreams.push(stream);
    return {
      connect: (destination) => assert.notEqual(destination, this.destination,
        "the captured audio feeds only the meters"),
      disconnect() { disconnectedStreams.push(stream); },
    };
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
  assert.equal(audioSession.type, "auto");
  assert.equal(await playback.startMeter(), "active");
  assert.deepEqual(captured, [elements[0]], "opening automatically routes Web Audio when capture is unavailable");
  assert.equal(playback.playing, true);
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
  assert.equal(await playback.startMeter(), "active");
  playback.readPeaks(peaks);
  assert.deepEqual(peaks, [.5, .25]);

  const deniedStream = "https://music.example/denied";
  playback.setSource({ kind: "url", value: deniedStream });
  await playback.setPlaying(true);
  assert.equal(playback.canMeter, true);
  assert.equal(playback.hasMeterSignal, false);
  assert.equal(await playback.startMeter(), "unavailable");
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
  assert.equal(await playback.startMeter(), "active");
  assert.deepEqual(captured, [elements[0]]);
  playback.readPeaks(peaks);
  assert.deepEqual(peaks, [.5, .25]);
  playback.clear();
  assert.equal(playback.canMeter, false);

  const handoffAudio = new Audio();
  const handoff = createBrowserPlayback({ audio: handoffAudio });
  handoff.setSource({ kind: "file", value: file });
  handoff.setPlaying(true);
  handoff.seek(31);
  handoffAudio.playbackRate = 1.25;
  assert.equal(await handoff.startMeter(), "active");
  assert.equal(handoffAudio.paused, false);
  assert.equal(handoff.position.currentTime, 31);
  const playingSrc = handoffAudio.src;
  handoff.stopMeter();
  const nativeAudio = elements.at(-1);
  assert.equal(nativeAudio.src, playingSrc, "reuse the current local source");
  assert.equal(handoffAudio.src, undefined, "retire the routed element");
  assert.equal(handoff.position.currentTime, 31);
  assert.equal(nativeAudio.playbackRate, 1.25);
  assert.equal(handoff.playing, true);
  assert.equal(await handoff.startMeter(), "active", "reopening starts the meters immediately");
  handoff.setSource({ kind: "url", value: allowedStream });
  handoff.seek(24);
  assert.equal(await handoff.startMeter(), "active");
  handoff.stopMeter();
  assert.equal(elements.at(-1).src, allowedStream);
  assert.equal(handoff.position.currentTime, 24);
  assert.equal(handoff.playing, false, "closing keeps a paused track paused");
  const routed = [...captured];

  const captureAudio = new Audio();
  const liveTrack = () => ({ readyState: "live", stop() { this.readyState = "ended"; } });
  const oldTrack = liveTrack();
  const nextTrack = liveTrack();
  const streams = [new MediaStream([oldTrack]), new MediaStream([nextTrack])];
  captureAudio.captureStream = () => streams.shift();
  const nativePlayback = createBrowserPlayback({ audio: captureAudio });
  nativePlayback.setSource({ kind: "file", value: file });
  nativePlayback.setPlaying(true);
  audioSession.type = "auto";
  assert.equal(await nativePlayback.startMeter(), "active");
  assert.equal(audioSession.type, "auto");
  assert.deepEqual(captured, routed, "capture must leave the native audio route alone");
  assert.deepEqual(capturedStreams[0].getAudioTracks(), [oldTrack]);
  nativePlayback.readPeaks(peaks);
  assert.deepEqual(peaks, [.5, .25]);

  nativePlayback.setSource({ kind: "file", value: file });
  assert.equal(oldTrack.readyState, "ended");
  captureAudio.dispatchEvent(new Event("playing"));
  assert.deepEqual(disconnectedStreams, [capturedStreams[0]]);
  assert.deepEqual(capturedStreams[1].getAudioTracks(), [nextTrack]);
  nativePlayback.setPlaying(true);
  nativePlayback.stopMeter();
  assert.equal(nextTrack.readyState, "ended");
  assert.equal(captureAudio.paused, false, "closing the meters leaves native playback running");
  nativePlayback.readPeaks(peaks);
  assert.deepEqual(peaks, [0, 0]);
} finally {
  globalThis.Audio = originalAudio;
  globalThis.AudioContext = originalContext;
  globalThis.MediaStream = originalStream;
  if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
  else delete globalThis.navigator;
}

console.log("Stereo peaks, stream fallback and superseded playback requests passed.");
