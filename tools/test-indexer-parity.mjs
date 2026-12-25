import assert from "node:assert/strict";
import { File } from "node:buffer";
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildLibraryIndex, collectDirectoryHandle } from "../assets/js/services/browserIndexer.js";

const fixtures = new URL("./fixtures/indexer/", import.meta.url);
const pythonIndexer = fileURLToPath(new URL("../generate_library.py", import.meta.url));
const expected = JSON.parse(await readFile(new URL("expected-library.json", fixtures), "utf8"));
const folder = await mkdtemp(join(tmpdir(), "mb-indexer-"));
const indexPath = join(folder, "library.json");
const reportPath = join(folder, "library-report.json");

function withoutFileTimestamps(library) {
  return library.map((album) => ({
    ...album,
    tracks: album.tracks.map(({ modified_ns, modified_at, ...track }) => track),
  }));
}

function runPythonIndexer() {
  return execFileSync("python3", ["-B", pythonIndexer, folder], { encoding: "utf8" });
}

try {
  const files = new Map();
  for (const relativePath of ["01 FLAC/track.flac", "02 M4A/track.m4a"]) {
    const path = join(folder, relativePath);
    await mkdir(dirname(path), { recursive: true });
    await copyFile(fileURLToPath(new URL(relativePath, fixtures)), path);
    const timestamp = new Date("2024-01-01T00:00:00.125Z");
    await utimes(path, timestamp, timestamp);
    files.set(relativePath, new File([await readFile(path)], basename(path), {
      lastModified: (await stat(path)).mtimeMs,
    }));
  }
  const hiddenBytes = Buffer.from(await readFile(fileURLToPath(new URL("01 FLAC/track.flac", fixtures))));
  const hiddenFile = new File([hiddenBytes], "._track.flac");
  await writeFile(join(folder, "01 FLAC", hiddenFile.name), hiddenBytes);
  files.set(`01 FLAC/${hiddenFile.name}`, hiddenFile);
  const deletedPath = join(folder, ".Trashes", "501", "deleted.flac");
  await mkdir(dirname(deletedPath), { recursive: true });
  await writeFile(deletedPath, hiddenBytes);
  files.set(".Trashes/501/deleted.flac", new File([hiddenBytes], "deleted.flac"));

  const visibleFile = new File([hiddenBytes], "track.flac");
  let hiddenRead = false;
  const walked = await collectDirectoryHandle({ async *entries() {
    yield [".Trashes", { kind: "directory", async *entries() { throw new Error("must not enter hidden directory"); } }];
    yield ["visible.flac", { kind: "file", getFile: async () => visibleFile }];
    yield ["._visible.flac", { kind: "file", getFile: async () => { hiddenRead = true; return visibleFile; } }];
  } });
  assert.deepEqual([...walked.keys()], ["visible.flac"]);
  assert.equal(hiddenRead, false);
  const partialWalk = await collectDirectoryHandle({ async *entries() {
    yield ["broken", { kind: "directory", async *entries() { throw new Error("offline share"); } }];
    yield ["unreadable.flac", { kind: "file", getFile: async () => { throw new Error("permission denied"); } }];
    yield ["visible.flac", { kind: "file", getFile: async () => visibleFile }];
  } });
  assert.deepEqual([...partialWalk.keys()], ["visible.flac"]);
  assert.equal(partialWalk.warnings.length, 2);
  await assert.rejects(collectDirectoryHandle({ entries() { throw new Error("root offline"); } }), /root offline/);
  const partialIndex = await buildLibraryIndex(partialWalk);
  assert.equal(partialIndex.warnings.length, 2);

  const browser = await buildLibraryIndex(files);
  assert.equal(browser.audioFileCount, 2);
  assert.ok(browser.library.every(({ folder_path }) => !folder_path.startsWith(".")));
  assert.deepEqual(browser.warnings, []);
  assert.deepEqual(withoutFileTimestamps(browser.library), expected);

  runPythonIndexer();
  assert.deepEqual(withoutFileTimestamps(JSON.parse(await readFile(indexPath, "utf8"))), expected);
  const pythonReport = JSON.parse(await readFile(reportPath, "utf8"));
  assert.equal(pythonReport.report_version, browser.report.report_version);
  assert.deepEqual(pythonReport.albums, browser.report.albums);
  assert.deepEqual(pythonReport.albums.map(({ category }) => category), ["ready", "ready"]);

  files.set("library.json", new File([await readFile(indexPath)], "library.json"));
  assert.equal((await buildLibraryIndex(files)).reusedAlbumCount, 2);

  await writeFile(indexPath, JSON.stringify(browser.library));
  assert.equal((runPythonIndexer().match(/Unchanged:/g) || []).length, 2);

  const oldIndex = browser.library.map((album) => ({
    ...album,
    tracks: album.tracks.map(({ release_tag, ...track }) => track),
  }));
  await writeFile(indexPath, JSON.stringify(oldIndex));
  files.set("library.json", new File([await readFile(indexPath)], "library.json"));
  assert.equal((await buildLibraryIndex(files)).reusedAlbumCount, 0);
  assert.doesNotMatch(runPythonIndexer(), /Unchanged:/);

  const fixture = Buffer.from(await files.get("01 FLAC/track.flac").arrayBuffer());
  const tag = Buffer.from("MUSICBRAINZ_ALBUMID=");
  const tagOffset = fixture.indexOf(tag);
  assert.ok(tagOffset >= 0);
  const untagged = Buffer.from(fixture);
  untagged[tagOffset] = 88; // Change the key without altering the FLAC block length.
  const conflicting = Buffer.from(fixture);
  conflicting.write(expected[1].album_mbid, tagOffset + tag.length, "ascii");

  for (const [name, first, last] of [
    ["Missing first", untagged, fixture],
    ["Missing last", fixture, untagged],
    ["Conflicting", fixture, conflicting],
  ]) {
    await mkdir(join(folder, name));
    for (const [basename, bytes] of [["a.flac", first], ["b.flac", last]]) {
      const path = join(folder, name, basename);
      await writeFile(path, bytes);
      files.set(`${name}/${basename}`, new File([bytes], basename, { lastModified: (await stat(path)).mtimeMs }));
    }
  }
  const mixed = await buildLibraryIndex(files);
  for (const name of ["Missing first", "Missing last"]) {
    const album = mixed.library.find(({ folder_path }) => folder_path === name);
    assert.equal(album.album_mbid, expected[0].album_mbid);
    assert.equal(album.tracks.length, 2);
  }
  assert.ok(!mixed.library.some(({ folder_path }) => folder_path === "Conflicting"));
  assert.ok(mixed.report.albums.some(({ issues }) => issues.includes("multiple Release MBIDs")));
  runPythonIndexer();
  assert.deepEqual(withoutFileTimestamps(JSON.parse(await readFile(indexPath, "utf8"))),
    withoutFileTimestamps(mixed.library));
  assert.deepEqual(JSON.parse(await readFile(reportPath, "utf8")).albums, mixed.report.albums);
  files.set("library.json", new File([await readFile(indexPath)], "library.json"));
  const reused = await buildLibraryIndex(files);
  assert.equal(reused.reusedAlbumCount, mixed.library.length);
  assert.deepEqual(reused.report.albums, mixed.report.albums);

  const normalizationRoot = join(folder, "path-normalization");
  await mkdir(normalizationRoot);
  const nfcFolder = "Café";
  const nfdFolder = nfcFolder.normalize("NFD");
  const nfcFilename = "Résumé.flac";
  const nfdFilename = nfcFilename.normalize("NFD");
  const physicalPath = join(normalizationRoot, nfdFolder, nfdFilename);
  await mkdir(dirname(physicalPath), { recursive: true });
  const normalizationBytes = Buffer.from(await readFile(fileURLToPath(new URL("01 FLAC/track.flac", fixtures))));
  await writeFile(physicalPath, normalizationBytes);
  const normalizationStat = await stat(physicalPath, { bigint: true });
  const existingTrack = {
    ...expected[0].tracks[0],
    filename: nfcFilename,
    file_size: Number(normalizationStat.size),
    modified_ns: Number(normalizationStat.mtimeNs),
  };
  const normalizationAlbum = { ...expected[0], folder_path: nfcFolder, tracks: [existingTrack] };
  const normalizationIndex = join(normalizationRoot, "library.json");
  await writeFile(normalizationIndex, JSON.stringify([normalizationAlbum]));
  const normalizationFiles = new Map([
    ["library.json", new File([await readFile(normalizationIndex)], "library.json")],
    [`${nfdFolder}/${nfdFilename}`, new File([normalizationBytes], nfdFilename, { lastModified: Number(normalizationStat.mtimeNs / 1000000n) })],
  ]);
  const normalizedBrowser = await buildLibraryIndex(normalizationFiles);
  assert.equal(normalizedBrowser.reusedAlbumCount, 1);
  assert.equal(normalizedBrowser.library[0].folder_path, nfcFolder);
  assert.equal(normalizedBrowser.library[0].tracks[0].filename, nfcFilename);
  const pythonOutput = execFileSync("python3", ["-B", pythonIndexer, normalizationRoot], { encoding: "utf8" });
  assert.match(pythonOutput, /Unchanged:/);
  const normalizedPython = JSON.parse(await readFile(normalizationIndex, "utf8"));
  assert.equal(normalizedPython[0].folder_path, nfcFolder);
  assert.equal(normalizedPython[0].tracks[0].filename, nfcFilename);
  await rm(normalizationRoot, { recursive: true, force: true });

  const replaceEqualLength = (bytes, before, after) => {
    assert.equal(before.length, after.length);
    const result = Buffer.from(bytes);
    const offset = result.indexOf(Buffer.from(before));
    assert.ok(offset >= 0, `Fixture contains ${before}`);
    result.write(after, offset, "ascii");
    return result;
  };
  const baseFlac = Buffer.from(await readFile(fileURLToPath(new URL("01 FLAC/track.flac", fixtures))));
  const withComment = (bytes, comment) => {
    let offset = 4;
    while (offset + 4 <= bytes.length) {
      const blockType = bytes[offset] & 0x7f;
      const blockSize = bytes[offset + 1] * 65536 + bytes[offset + 2] * 256 + bytes[offset + 3];
      if (blockType === 4) {
        const oldPayload = bytes.subarray(offset + 4, offset + 4 + blockSize);
        let cursor = 0;
        const vendorSize = oldPayload.readUInt32LE(cursor);
        cursor += 4;
        const vendor = oldPayload.subarray(cursor, cursor + vendorSize);
        cursor += vendorSize;
        const count = oldPayload.readUInt32LE(cursor);
        cursor += 4;
        const comments = [];
        for (let index = 0; index < count; index += 1) {
          const length = oldPayload.readUInt32LE(cursor);
          cursor += 4;
          comments.push(oldPayload.subarray(cursor, cursor + length));
          cursor += length;
        }
        const values = [...comments.filter((value) => !value.toString("utf8").toLowerCase().startsWith("albumartist=")), Buffer.from(comment)];
        const parts = [Buffer.alloc(4), vendor, Buffer.alloc(4)];
        parts[0].writeUInt32LE(vendor.length);
        parts[2].writeUInt32LE(values.length);
        for (const value of values) {
          const length = Buffer.alloc(4);
          length.writeUInt32LE(value.length);
          parts.push(length, value);
        }
        const payload = Buffer.concat(parts);
        const header = Buffer.from(bytes.subarray(offset, offset + 4));
        header[1] = (payload.length >> 16) & 255;
        header[2] = (payload.length >> 8) & 255;
        header[3] = payload.length & 255;
        return Buffer.concat([bytes.subarray(0, offset), header, payload, bytes.subarray(offset + 4 + blockSize)]);
      }
      offset += 4 + blockSize;
    }
    throw new Error("Fixture has no FLAC comment block");
  };
  const emptyAlbumArtist = withComment(baseFlac, "ALBUMARTIST=");
  const metadataCases = [
    ["Different artists", [
      replaceEqualLength(baseFlac, "Test Artist", "Artist One!"),
      replaceEqualLength(baseFlac, "Test Artist", "Artist Two!"),
    ], "album artist differs between files"],
    ["Different titles", [
      Buffer.from(baseFlac),
      replaceEqualLength(baseFlac, "FLAC fixture", "Other title!"),
    ], "album title differs between files"],
    ["Missing artists", [
      replaceEqualLength(baseFlac, "ARTIST", "XXXXXX"),
      replaceEqualLength(baseFlac, "ARTIST", "XXXXXX"),
    ], "album artist missing"],
    ["Empty album artist", [emptyAlbumArtist, emptyAlbumArtist], ""],
  ];
  for (const [name, tracks] of metadataCases) {
    for (const [index, bytes] of tracks.entries()) {
      const filename = `${String.fromCharCode(97 + index)}.flac`;
      const path = join(folder, name, filename);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, bytes);
      const timestamp = new Date("2024-01-02T00:00:00.125Z");
      await utimes(path, timestamp, timestamp);
      files.set(`${name}/${filename}`, new File([bytes], filename, { lastModified: (await stat(path)).mtimeMs }));
    }
  }
  const firstPass = await buildLibraryIndex(files);
  for (const [name, , expectedIssue] of metadataCases) {
    const report = firstPass.report.albums.find((entry) => entry.trackCount === 2 && (expectedIssue
      ? entry.issues.includes(expectedIssue)
      : entry.category === "ready" && entry.artist === "Test Artist" && entry.title === "FLAC fixture"));
    assert.ok(report, name);
    if (expectedIssue) assert.ok(report.issues.includes(expectedIssue), name);
    else {
      assert.equal(report.category, "ready", name);
      assert.equal(report.artist, "Test Artist", name);
    }
  }
  runPythonIndexer();
  const pythonFirstReport = JSON.parse(await readFile(reportPath, "utf8")).albums;
  assert.deepEqual(pythonFirstReport, firstPass.report.albums);
  files.set("library.json", new File([await readFile(indexPath)], "library.json"));
  const secondPass = await buildLibraryIndex(files);
  assert.equal(secondPass.reusedAlbumCount, firstPass.library.length);
  assert.deepEqual(secondPass.report.albums, firstPass.report.albums);
  await writeFile(indexPath, JSON.stringify(secondPass.library));
  runPythonIndexer();
  assert.deepEqual(JSON.parse(await readFile(reportPath, "utf8")).albums, firstPass.report.albums);
} finally {
  await rm(folder, { recursive: true, force: true });
}

console.log("Browser and Python indexers agree on FLAC and M4A metadata and reuse each other's index.");
