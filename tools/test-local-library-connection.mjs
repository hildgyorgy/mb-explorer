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

choose({
  "library.json": async () => '[{"album_name":"Newest","tracks":[]}]',
  "library-report.json": async () => '{"report_version":1,"albums":[{"title":"Newest"}]}',
});
await new Promise(setImmediate);
finishSave();
await new Promise(setImmediate);
assert.deepEqual(downloads, ["library-report.json"]);
assert.equal(getLocalLibrary()[0].album_name, "Newest");
assert.equal(getLocalLibraryReport().albums[0].title, "Newest");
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

console.log("Local folder selection supersedes pending reads, restore, and index activation.");
