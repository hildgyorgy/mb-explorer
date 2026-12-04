import assert from "node:assert/strict";
import { createBrowserAudioSource } from "../assets/js/features/browserAudioSource.js";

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
  const source = createBrowserAudioSource(audio);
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
