import assert from "node:assert/strict";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
};
globalThis.window = new EventTarget();

let finishRestore;
const savedHandle = {
  name: "Saved",
  async *entries() {
    await new Promise((resolve) => { finishRestore = resolve; });
    yield ["library.json", { getFile: async () => ({ text: async () => '[{"album_name":"Saved","tracks":[]}]' }) }];
  },
};
globalThis.indexedDB = {
  open() {
    const request = { result: {
      transaction: () => ({ objectStore: () => ({ get: () => {
        const read = { result: savedHandle };
        queueMicrotask(() => read.onsuccess());
        return read;
      } }) }),
      close() {},
    } };
    queueMicrotask(() => request.onsuccess());
    return request;
  },
};

const nodes = new Map();
const root = {
  getElementById(id) {
    if (!nodes.has(id)) {
      nodes.set(id, Object.assign(new EventTarget(), {
        dataset: {},
        classList: { toggle() {}, remove() {} },
      }));
    }
    return nodes.get(id);
  },
};
const { bindLocalLibraryPicker, getLocalFile, getLocalLibrary, getLocalLibraryReport } =
  await import("../assets/js/services/localLibrary.js");
bindLocalLibraryPicker(root, { refresh() {}, show() {} });
await new Promise(setImmediate);
assert.equal(typeof finishRestore, "function");

const input = root.getElementById("musicFolderInput");
function choose(files) {
  input.files = Object.entries(files).map(([name, text]) => ({
    name,
    webkitRelativePath: "Chosen/" + name,
    text,
  }));
  input.dispatchEvent(new Event("change"));
}

let finishOldReport;
choose({
  "library.json": async () => '[{"album_name":"Old","tracks":[]}]',
  "library-report.json": () => new Promise((resolve) => { finishOldReport = resolve; }),
});
await new Promise(setImmediate);
assert.equal(typeof finishOldReport, "function");
assert.equal(getLocalLibrary(), null);

let updates = 0;
window.addEventListener("music-library-state-change", () => { updates += 1; });
choose({
  "library.json": async () => '[{"album_name":"Chosen","tracks":[]}]',
  "library-report.json": async () => '{"report_version":1,"albums":[{"title":"Chosen"}]}',
  "song.flac": async () => "",
});
await new Promise(setImmediate);
finishOldReport('{"report_version":1,"albums":[{"title":"Old"}]}');
finishRestore();
await new Promise(setImmediate);
assert.equal(updates, 1);
assert.equal(getLocalLibrary()[0].album_name, "Chosen");
assert.equal(getLocalLibraryReport().albums[0].title, "Chosen");
assert.equal(getLocalFile("song.flac").name, "song.flac");
assert.match(root.getElementById("musicFolderStatus").textContent, /^Connected/);

console.log("Local folder selection supersedes pending folder reads and restore.");
