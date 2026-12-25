import assert from "node:assert/strict";

class Element extends EventTarget {
  constructor() {
    super();
    this.dataset = {};
    this.children = [];
    this.classList = { toggle() {}, remove() {} };
  }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  setAttribute(name, value) { this[name] = value; }
  focus() {}
  select() {}
  click() { this.dispatchEvent(new Event("click")); }
}
const nodes = new Map();
const root = {
  getElementById(id) {
    if (!nodes.has(id)) nodes.set(id, new Element());
    return nodes.get(id);
  },
  createElement() { return new Element(); },
};
globalThis.window = new EventTarget();
globalThis.localStorage = { getItem() { return null; }, setItem() {}, removeItem() {} };
const records = new Map();
globalThis.indexedDB = {
  open() {
    const request = { result: {
      transaction() {
        const transaction = { objectStore: () => ({
          get(key) {
            const read = { result: records.get(key) };
            queueMicrotask(() => read.onsuccess());
            return read;
          },
          put(value, key) { records.set(key, value); queueMicrotask(() => transaction.oncomplete()); },
          delete(key) { records.delete(key); queueMicrotask(() => transaction.oncomplete()); },
        }) };
        return transaction;
      },
      close() {},
    } };
    queueMicrotask(() => request.onsuccess());
    return request;
  },
};
const release = "32dd9da1-f858-4f1b-b7df-35b839e2f9ed";
const recordingA = "11111111-1111-4111-8111-111111111111";
const recordingB = "33333333-3333-4333-8333-333333333333";
const trackA = "22222222-2222-4222-8222-222222222222";
const trackB = "44444444-4444-4444-8444-444444444444";
const makeAlbum = (name, tracks) => ({ album_name: name, artist_name: "Artist", album_mbid: release, folder_path: ".", tracks });
const makeFiles = (folder, album, filenames) => [
  { name: "library.json", webkitRelativePath: `${folder}/library.json`, text: async () => JSON.stringify([album]) },
  ...filenames.map((name) => ({ name, webkitRelativePath: `${folder}/${name}`, text: async () => "" })),
  { name: "deleted.flac", webkitRelativePath: `${folder}/.Trashes/501/deleted.flac`, text: async () => "" },
];
const { bindLocalLibraryPicker, getLocalLibrary, getLocalTrack, searchLocalLibrary, getLocalLibrarySummary } =
  await import("../assets/js/services/localLibrary.js");
bindLocalLibraryPicker(root, { refresh() {}, show() {} });
const tick = () => new Promise(setImmediate);
await tick();
const input = root.getElementById("musicFolderInput");
async function choose(folder, album, filenames) {
  input.files = makeFiles(folder, album, filenames);
  input.dispatchEvent(new Event("change"));
  await tick();
}
await choose("CDs", makeAlbum("Release", [{ filename: "one.flac", track_mbid: recordingA, release_track_mbid: trackA }]), ["one.flac"]);
const firstFile = getLocalTrack(release, recordingA, trackA).file;
await choose("Bandcamp", makeAlbum("Release", [
  { filename: "one-copy.flac", track_mbid: recordingA, release_track_mbid: trackA },
  { filename: "two.flac", title: "Moonlight", track_mbid: recordingB, release_track_mbid: trackB },
]), ["one-copy.flac", "two.flac"]);
assert.equal(getLocalTrack(release, recordingA, trackA).file, firstFile);
assert.equal(getLocalTrack(release, recordingB, trackB).file.name, "two.flac");
assert.equal(getLocalLibrary().length, 1);
assert.equal(searchLocalLibrary("Release").length, 1);
assert.equal(searchLocalLibrary("Moonlight").length, 1);
assert.equal(getLocalLibrarySummary().detectedAlbumCount, 2);
assert.equal(root.getElementById("connectedMusicFolders").children.length, 2);
root.getElementById("connectedMusicFolders").children[0].children[2].click();
assert.equal(getLocalTrack(release, recordingA, trackA).file.name, "one-copy.flac");
assert.equal(root.getElementById("connectedMusicFolders").children.length, 1);
await choose("Bandcamp", makeAlbum("Updated", [{ filename: "two.flac", track_mbid: recordingB, release_track_mbid: trackB }]), ["two.flac"]);
assert.equal(root.getElementById("connectedMusicFolders").children.length, 1);
assert.equal(getLocalTrack(release, recordingA, trackA), null);
assert.equal(getLocalLibrary()[0].album_name, "Updated");
const handle = {
  name: "Server CDs",
  async isSameEntry(other) { return other === this; },
  async *entries() {
    for (const file of makeFiles("Server CDs", makeAlbum("Server", [
      { filename: "server.flac", track_mbid: recordingA, release_track_mbid: trackA },
    ]), ["server.flac"])) {
      yield [file.name, { kind: "file", getFile: async () => file }];
    }
  },
};
window.showDirectoryPicker = async () => handle;
root.getElementById("openMusicFolder").click();
await tick();
await tick();
assert.equal(root.getElementById("connectedMusicFolders").children.length, 2);
assert.equal(getLocalTrack(release, recordingA, trackA).file.name, "server.flac");
assert.equal(records.get("local-music-folders")?.length, 1);
const serverRow = root.getElementById("connectedMusicFolders").children[1];
assert.equal(serverRow.children[0].textContent, "../Server CDs");
assert.equal(serverRow.children[1].textContent, "1 indexed album");
root.getElementById("openMusicFolder").click();
await tick();
await tick();
assert.equal(root.getElementById("connectedMusicFolders").children.length, 2);
root.getElementById("connectedMusicFolders").children[1].children[2].click();
await tick();
assert.deepEqual(records.get("local-music-folders"), []);
let finishPicker;
window.showDirectoryPicker = () => new Promise((resolve) => { finishPicker = resolve; });
root.getElementById("openMusicFolder").click();
await choose("Soundtracks", makeAlbum("Latest", [
  { filename: "latest.flac", track_mbid: recordingA, release_track_mbid: trackA },
]), ["latest.flac"]);
finishPicker(handle);
await tick();
assert.equal(root.getElementById("connectedMusicFolders").children.length, 2);
assert.equal(getLocalTrack(release, recordingA, trackA).file.name, "latest.flac");
const nfcFilename = "Résumé.flac";
const nfdFilename = nfcFilename.normalize("NFD");
await choose("Bandcamp", makeAlbum("Unicode", [
  { filename: nfcFilename, track_mbid: recordingA, release_track_mbid: trackA },
]), [nfdFilename]);
assert.equal(getLocalTrack(release, recordingA, trackA).file.name, nfdFilename);
const readOnlyHandle = {
  name: "Read-only archive",
  async isSameEntry(other) { return other === this; },
  async *entries() {
    for (const file of makeFiles(this.name, makeAlbum("Archive", [
      { filename: "archive.flac", track_mbid: recordingA, release_track_mbid: trackA },
    ]), ["archive.flac"])) {
      yield [file.name, { kind: "file", getFile: async () => file }];
    }
  },
};
window.showDirectoryPicker = async () => readOnlyHandle;
root.getElementById("openMusicFolder").click();
await tick();
await tick();
const folderCountBeforeReindex = root.getElementById("connectedMusicFolders").children.length;
let indexPickerCalls = 0;
window.showDirectoryPicker = async ({ mode }) => {
  indexPickerCalls += 1;
  if (mode === "readwrite") throw new Error("read-only folder");
  return readOnlyHandle;
};
window.confirm = () => true;
window.showSaveFilePicker = async () => ({
  async createWritable() { return { async write() {}, async close() {} }; },
});
root.getElementById("createLibraryIndex").click();
for (let index = 0; index < 8; index += 1) await tick();
assert.equal(indexPickerCalls, 2);
assert.equal(root.getElementById("connectedMusicFolders").children.length, folderCountBeforeReindex);
assert.equal(records.get("local-music-folders")?.filter((source) => source.name === "Read-only archive").length, 1);
console.log("Multiple local sources, duplicate releases, track lookup, removal and refresh passed.");
