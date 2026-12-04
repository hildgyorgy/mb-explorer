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
} finally {
  await rm(folder, { recursive: true, force: true });
}

console.log("Browser and Python indexers agree on FLAC and M4A metadata and reuse each other's index.");
