import assert from "node:assert/strict";
import { createBrowserAudioSource } from "../assets/js/features/browserAudioSource.js";

const calls = [];
const originalCreate = URL.createObjectURL;
const originalRevoke = URL.revokeObjectURL;
URL.createObjectURL = (file) => { calls.push(["create", file]); return `blob:${file.name}`; };
URL.revokeObjectURL = (url) => { calls.push(["revoke", url]); };

try {
  const audio = {
    src: "",
    pause() { calls.push(["pause"]); },
    removeAttribute(name) { calls.push(["remove", name]); this.src = ""; },
    load() { calls.push(["load"]); },
  };
  const source = createBrowserAudioSource(audio);
  const file = { name: "song.flac" };
  source.setSource({ kind: "file", value: file });
  assert.equal(audio.src, "blob:song.flac");
  source.prepare();
  source.setSource({ kind: "url", value: "https://music.example/song" });
  assert.equal(audio.src, "https://music.example/song");
  source.clear();
  assert.equal(audio.src, "");
  assert.deepEqual(calls, [
    ["create", file], ["pause"], ["revoke", "blob:song.flac"],
    ["pause"], ["remove", "src"], ["load"],
  ]);
} finally {
  URL.createObjectURL = originalCreate;
  URL.revokeObjectURL = originalRevoke;
}

console.log("Browser audio source lifecycle regressions passed.");
