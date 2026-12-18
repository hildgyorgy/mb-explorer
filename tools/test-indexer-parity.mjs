import assert from "node:assert/strict";
import { File } from "node:buffer";
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildLibraryIndex } from "../assets/js/services/browserIndexer.js";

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

  const browser = await buildLibraryIndex(files);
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
} finally {
  await rm(folder, { recursive: true, force: true });
}

console.log("Browser and Python indexers agree on FLAC and M4A metadata and reuse each other's index.");
