import assert from "node:assert/strict";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = new EventTarget();

let finishRestore;
let restoreReads = 0;
const savedHandle = {
  name: "Saved",
  async *entries() {
    restoreReads += 1;
    await new Promise((resolve) => { finishRestore = resolve; });
    yield ["library.json", { getFile: async () => ({ text: async () => '[{"album_name":"Saved","tracks":[]}]' }) }];
  },
};
let storedHandle = savedHandle;
let holdNextWrite = false;
let finishHandleWrite;
globalThis.indexedDB = {
  open() {
    const request = { result: {
      transaction() {
        const transaction = { objectStore: () => ({
          get() {
            const read = { result: storedHandle };
            queueMicrotask(() => read.onsuccess());
            return read;
          },
          put(handle) {
            const complete = () => { storedHandle = handle; transaction.oncomplete(); };
            if (holdNextWrite) {
              holdNextWrite = false;
              finishHandleWrite = complete;
            } else queueMicrotask(complete);
          },
          delete() {
            queueMicrotask(() => { storedHandle = null; transaction.oncomplete(); });
          },
        }) };
        return transaction;
      },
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
const { bindLocalLibraryPicker, getLocalFile, getLocalLibrary, getLocalLibraryReport, getLocalTrack } =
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

let pickerOpens = 0;
input.click = () => { pickerOpens += 1; };
root.getElementById("openMusicFolder").dispatchEvent(new Event("click"));
await new Promise(setImmediate);
assert.equal(pickerOpens, 1);
assert.equal(restoreReads, 1);
assert.equal(storedHandle, null);
assert.equal(storage.get("musicbrainz-explorer.local-folder-name"), "Chosen");

const { loadDirectoryHandle, saveDirectoryHandle } = await import("../assets/js/services/localFolderAccess.js");
holdNextWrite = true;
const delayedHandleSave = saveDirectoryHandle(savedHandle);
await new Promise(setImmediate);
const clearAfterSave = saveDirectoryHandle(null);
finishHandleWrite();
await Promise.all([delayedHandleSave, clearAfterSave]);
assert.equal(await loadDirectoryHandle(), null);

let finishSave;
const written = [];
const downloads = [];
globalThis.document = {
  createElement() { return { click() { downloads.push(this.download); } }; },
};
window.confirm = () => true;
window.showSaveFilePicker = async () => ({
  createWritable: async () => ({
    write(json) {
      written.push(JSON.parse(json));
      return new Promise((resolve) => { finishSave = resolve; });
    },
    close() {},
  }),
});

const indexInput = root.getElementById("indexMusicFolderInput");
indexInput.files = [{ name: "notes.txt", webkitRelativePath: "Indexed/notes.txt" }];
indexInput.dispatchEvent(new Event("change"));
await new Promise(setImmediate);
assert.deepEqual(written, [[]]);
assert.equal(typeof finishSave, "function");

const releaseId = "32dd9da1-f858-4f1b-b7df-35b839e2f9ed";
const recordingId = "11111111-1111-4111-8111-111111111111";
const releaseTrackId = "22222222-2222-4222-8222-222222222222";
choose({
  "library.json": async () => JSON.stringify([{
    album_name: "Newest",
    album_mbid: releaseId,
    tracks: [
      { filename: "fallback.flac", track_mbid: recordingId },
      { filename: "exact.flac", track_mbid: recordingId, release_track_mbid: releaseTrackId },
    ],
  }]),
  "library-report.json": async () => '{"report_version":1,"albums":[{"title":"Newest"}]}',
  "fallback.flac": async () => "",
  "exact.flac": async () => "",
});
await new Promise(setImmediate);
finishSave();
await new Promise(setImmediate);
assert.deepEqual(downloads, ["library-report.json"]);
assert.equal(getLocalLibrary()[0].album_name, "Newest");
assert.equal(getLocalLibraryReport().albums[0].title, "Newest");
assert.equal(getLocalTrack(releaseId, recordingId, releaseTrackId).file, getLocalFile("exact.flac"));
assert.equal(root.getElementById("createLibraryIndex").disabled, false);
assert.equal(updates, 2);

const { saveLibraryIndexFiles } = await import("../assets/js/services/browserIndexer.js");
const directoryFiles = new Map();
const destination = {
  async getFileHandle(name, options) {
    assert.equal(options.create, true);
    return {
      async createWritable() {
        let contents;
        return {
          async write(json) { contents = JSON.parse(json); },
          async close() { directoryFiles.set(name, contents); },
        };
      },
    };
  },
};
const newest = { library: getLocalLibrary(), report: getLocalLibraryReport() };
assert.equal(await saveLibraryIndexFiles(newest, destination), "directory");
assert.deepEqual(directoryFiles, new Map([
  ["library.json", newest.library],
  ["library-report.json", newest.report],
]));

indexInput.files = [{ name: "notes.txt", webkitRelativePath: "Indexed/notes.txt" }];
indexInput.dispatchEvent(new Event("change"));
await new Promise(setImmediate);
assert.equal(written.length, 2);
finishSave();
await new Promise(setImmediate);
assert.equal(updates, 3);
assert.deepEqual(getLocalLibrary(), []);
assert.deepEqual(getLocalLibraryReport().albums, []);
assert.equal(getLocalTrack(releaseId, recordingId, releaseTrackId), null);

choose({
  "library.json": async () => JSON.stringify([{ album_mbid: releaseId, tracks: [null] }]),
});
await new Promise(setImmediate);
assert.equal(updates, 4);
assert.equal(getLocalLibrary(), null);
assert.match(root.getElementById("musicFolderStatus").textContent, /not a valid track entry/);

console.log("Local folder races, index activation, track lookup, and invalid index handling passed.");
