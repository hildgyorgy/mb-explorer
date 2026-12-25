import assert from "node:assert/strict";

class Element extends EventTarget {
  constructor() {
    super();
    this.dataset = {};
    this.children = [];
    this.classList = { toggle() {} };
  }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  setAttribute(name, value) { this[name] = value; }
  click() { this.dispatchEvent(new Event("click")); }
}

const nodes = new Map();
const root = {
  getElementById(id) { if (!nodes.has(id)) nodes.set(id, new Element()); return nodes.get(id); },
  createElement() { return new Element(); },
};
globalThis.window = Object.assign(new EventTarget(), { showDirectoryPicker: null });
globalThis.localStorage = { getItem() { return null; }, setItem() {}, removeItem() {} };
const persisted = [];
globalThis.indexedDB = {
  open() {
    const request = { result: {
      transaction() {
        const transaction = { objectStore: () => ({ get: () => {
          const read = { result: persisted };
          queueMicrotask(() => read.onsuccess());
          return read;
        } }) };
        return transaction;
      },
      close() {},
    } };
    queueMicrotask(() => request.onsuccess());
    return request;
  },
};

const album = {
  album_name: "Restored album",
  artist_name: "Restored artist",
  album_mbid: "11111111-1111-4111-8111-111111111111",
  folder_path: ".",
  tracks: [{ filename: "track.flac", track_mbid: "22222222-2222-4222-8222-222222222222" }],
};
function file(name, value = "") {
  return { name, size: value.length, lastModified: 1, text: async () => value };
}
function folderHandle(name, entries) {
  return { name, async *entries() { yield* await entries(); } };
}
function filesFor(name) {
  const contents = [file("library.json", JSON.stringify([album])), file("track.flac")];
  return folderHandle(name, async function* () {
    for (const value of contents) yield [value.name, { kind: "file", getFile: async () => value }];
  });
}
const tick = () => new Promise(setImmediate);
async function settle(count = 5) { for (let index = 0; index < count; index += 1) await tick(); }

const { bindLocalLibraryPicker, getLocalLibrary } = await import("../assets/js/services/localLibrary.js");
let reportRefreshes = 0;
bindLocalLibraryPicker(root, { refresh() { reportRefreshes += 1; }, show() {} });

const missing = folderHandle("Offline NAS", async function* () {
  throw new DOMException("The drive is unavailable", "NotFoundError");
});
const available = filesFor("Available NAS");
persisted.push({ id: "missing", name: missing.name, handle: missing },
  { id: "available", name: available.name, handle: available });
await settle();
const rows = root.getElementById("connectedMusicFolders").children;
assert.equal(rows.length, 2);
assert.match(rows[0].children[1].textContent, /drive is unavailable/i);
assert.match(rows[1].children[1].textContent, /1 indexed album/);
assert.equal(getLocalLibrary().length, 1);
assert.ok(reportRefreshes > 0);

const raceNodes = new Map();
const raceRoot = {
  getElementById(id) { if (!raceNodes.has(id)) raceNodes.set(id, new Element()); return raceNodes.get(id); },
  createElement() { return new Element(); },
};
let announceEntries;
const entriesStarted = new Promise((resolve) => { announceEntries = resolve; });
let continueEntries;
const entriesGate = new Promise((resolve) => { continueEntries = resolve; });
const delayed = {
  name: "Delayed NAS",
  async *entries() {
    announceEntries();
    await entriesGate;
    for (const value of [file("library.json", JSON.stringify([album])), file("track.flac")]) {
      yield [value.name, { kind: "file", getFile: async () => value }];
    }
  },
};
const afterCancel = filesFor("After cancel NAS");
persisted.splice(0, persisted.length,
  { id: "delayed", name: delayed.name, handle: delayed },
  { id: "after-cancel", name: afterCancel.name, handle: afterCancel });
const secondLocalLibrary = await import(`../assets/js/services/localLibrary.js?restore-race=${Date.now()}`);
secondLocalLibrary.bindLocalLibraryPicker(raceRoot, { refresh() {}, show() {} });
await entriesStarted;
window.showDirectoryPicker = async () => { throw new DOMException("Selection canceled", "AbortError"); };
raceRoot.getElementById("openMusicFolder").click();
await settle();
continueEntries();
await settle();
assert.equal(raceRoot.getElementById("connectedMusicFolders").children.length, 2);
assert.ok(raceRoot.getElementById("connectedMusicFolders").children.every((row) => /indexed album/.test(row.children[1].textContent)));
assert.equal(secondLocalLibrary.getLocalLibrary().length, 1);

console.log("Saved local folders restore independently after errors.");
