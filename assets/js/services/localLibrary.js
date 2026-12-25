/* ============================================================
   Local library: user-approved folder access and file registry
   ============================================================ */

import {
  buildLibraryIndex,
  chooseWritableMusicFolder,
  collectDirectoryHandle,
  collectInputFiles,
  saveLibraryIndexFiles,
} from "./browserIndexer.js";
import { directoryPermission, loadDirectoryHandles, saveDirectoryHandles } from "./localFolderAccess.js";
import { validateLocalLibraryReport } from "./localLibraryReport.mjs";
import { setActiveLibrarySource } from "../core/librarySource.js";

let selectedFilesByPath = new Map();
let sources = [];
let selectedLibrary = null;
let searchableLocalAlbums = [];
let localLibraryReport = null;
let libraryError = "";
let localAlbumsByMbid = new Map();
let localTracksByRelease = new Map();
const SUPPORTED_AUDIO_EXTENSIONS = [".flac", ".m4a"];
const newSourceId = () => crypto.randomUUID();
function saveSources() {
  return saveDirectoryHandles(sources.filter((source) => source.handle).map(({ id, name, handle }) => ({ id, name, handle })));
}

function selectedFolderName(files) {
  return String(files[0]?.webkitRelativePath || "").split("/").filter(Boolean)[0] || "";
}

function notifyLibraryState() {
  window.dispatchEvent(new CustomEvent("music-library-state-change", { detail: { source: "local" } }));
}

function mbidKey(value) {
  return String(value || "").trim().toLowerCase();
}

function relativeTrackPath(album, track) {
  const folderPath = album?.folder_path === "." ? "" : album?.folder_path;
  return [folderPath, track?.filename].filter(Boolean).join("/");
}

function buildLocalLookups(sourceList) {
  const albumsByMbid = new Map();
  const tracksByRelease = new Map();

  for (const source of sourceList) for (const album of source.library || []) {
    const releaseKey = mbidKey(album.album_mbid);
    if (!releaseKey) continue;

    if (!albumsByMbid.has(releaseKey)) albumsByMbid.set(releaseKey, album);
    if (!tracksByRelease.has(releaseKey)) tracksByRelease.set(releaseKey, { tracksByReleaseTrack: new Map(), tracksByRecording: new Map() });
    const { tracksByRecording, tracksByReleaseTrack } = tracksByRelease.get(releaseKey);

    for (const track of album.tracks || []) {
      const recordingKey = mbidKey(track.track_mbid);
      const relativePath = relativeTrackPath(album, track);
      const localTrack = {
        album,
        track,
        sourceId: source.id,
        relativePath,
        file: source.filesByPath.get(relativePath) || null,
      };

      const releaseTrackKey = mbidKey(track.release_track_mbid);
      if (releaseTrackKey) {
        if (!tracksByReleaseTrack.has(releaseTrackKey)) tracksByReleaseTrack.set(releaseTrackKey, []);
        tracksByReleaseTrack.get(releaseTrackKey).push(localTrack);
      }
      if (recordingKey) {
        if (!tracksByRecording.has(recordingKey)) tracksByRecording.set(recordingKey, []);
        tracksByRecording.get(recordingKey).push(localTrack);
      }
    }

  }
  return { albumsByMbid, tracksByRelease };
}

function publishSources(activate = true) {
  const ready = sources.filter((source) => source.library);
  const { albumsByMbid, tracksByRelease } = buildLocalLookups(ready);
  selectedFilesByPath = new Map(ready.flatMap((source) => [...source.filesByPath].map(([path, file]) => [`${source.id}/${path}`, file])));
  selectedLibrary = ready.length ? [...albumsByMbid.values()] : null;
  searchableLocalAlbums = ready.flatMap((source) => source.library || []);
  localLibraryReport = ready.some((source) => source.report)
    ? { report_version: 1, albums: ready.flatMap((source) => source.report?.albums || []) }
    : null;
  localAlbumsByMbid = albumsByMbid;
  localTracksByRelease = tracksByRelease;
  libraryError = "";
  if (activate && ready.length) setActiveLibrarySource("local");
  notifyLibraryState();
}

function detectedAlbumFolderCount() {
  const folders = new Set();

  for (const [relativePath, file] of selectedFilesByPath) {
    const name = String(file?.name || relativePath).toLowerCase();
    if (!SUPPORTED_AUDIO_EXTENSIONS.some((extension) => name.endsWith(extension))) continue;
    const sourceSeparator = relativePath.indexOf("/");
    const sourceId = sourceSeparator < 0 ? "" : relativePath.slice(0, sourceSeparator);
    const sourcePath = relativePath.slice(sourceSeparator + 1);
    if (sourcePath.split("/").some((part) => part.startsWith("."))) continue;

    const slash = sourcePath.lastIndexOf("/");
    folders.add(`${sourceId}/${slash === -1 ? "." : sourcePath.slice(0, slash)}`);
  }

  return folders.size;
}

function playableAlbumCount() {
  return (selectedLibrary || []).reduce((count, album) => {
    const lookup = localTracksByRelease.get(mbidKey(album.album_mbid));
    const hasPlayableTrack = [...(lookup?.tracksByReleaseTrack.values() || [])].some((tracks) => tracks.some((track) => track.file)) ||
      [...(lookup?.tracksByRecording.values() || [])].some((tracks) => tracks.some((track) => track.file));
    return count + (hasPlayableTrack ? 1 : 0);
  }, 0);
}

function validateLibrary(data) {
  if (!Array.isArray(data)) {
    throw new Error("library.json must contain an array of albums.");
  }

  const invalidAlbum = data.some(
    (album) => !album || typeof album !== "object" || !Array.isArray(album.tracks)
  );
  if (invalidAlbum) {
    throw new Error("At least one album in library.json has no valid tracks list.");
  }
  if (data.some((album) => album.tracks.some((track) => !track || typeof track !== "object" || Array.isArray(track)))) {
    throw new Error("At least one track in library.json is not a valid track entry.");
  }

  return data;
}

async function loadLibraryJson(filesByPath) {
  const file = filesByPath.get("library.json");
  if (!file) throw new Error("No library.json found in the selected folder.");

  let data;
  try {
    data = JSON.parse(await file.text());
  } catch {
    throw new Error("library.json is not valid JSON.");
  }

  return validateLibrary(data);
}

async function loadLibraryReport(filesByPath) {
  const file = filesByPath.get("library-report.json");
  if (!file) return null;
  try {
    return validateLocalLibraryReport(JSON.parse(await file.text()));
  } catch (error) {
    console.warn("Could not read library-report.json:", error);
    return null;
  }
}

async function connectLocalFolder(source, filesByPath, { activate, isCurrent }) {
  let library = null;
  let report = null;
  let errorMessage = "";
  try {
    library = await loadLibraryJson(filesByPath);
    if (!isCurrent()) return false;
    report = await loadLibraryReport(filesByPath);
  } catch (error) {
    errorMessage = error?.message || "Could not read library.json.";
  }
  if (!isCurrent()) return false;

  Object.assign(source, { filesByPath, library, report, errorMessage });
  publishSources(activate);
  return true;
}

function statusText() {
  if (!selectedLibrary) {
    return sources.length ? "No music folders are currently available." : "Your Music folders are not connected.";
  }

  const detectedCount = detectedAlbumFolderCount();
  const playableCount = playableAlbumCount();
  const connectedCount = sources.filter((source) => source.library).length;

  if (!detectedCount) {
    return `${connectedCount} music folders connected. No FLAC/M4A album folders found.`;
  }
  return `${connectedCount} music folders connected. ${playableCount.toLocaleString()} playable releases across ${detectedCount.toLocaleString()} album folders.`;
}

export function getLocalFile(relativePath) {
  return selectedFilesByPath.get(String(relativePath || "")) || null;
}

export function getLocalLibrary() {
  return selectedLibrary;
}

export function getLocalLibraryReport() {
  return localLibraryReport;
}

export function getLocalLibrarySummary() {
  const reportCounts = { ready: 0, partial: 0, untagged: 0, incomplete: 0 };
  for (const album of localLibraryReport?.albums || []) {
    if (Object.hasOwn(reportCounts, album.category)) reportCounts[album.category] += 1;
  }
  return {
    connected: !!selectedLibrary,
    identifiedAlbumCount: selectedLibrary?.length || 0,
    detectedAlbumCount: detectedAlbumFolderCount(),
    playableAlbumCount: playableAlbumCount(),
    remembered: sources.some((source) => !!source.handle),
    hasReport: !!localLibraryReport,
    reportCounts,
  };
}

export function getLocalAlbum(releaseMbid) {
  return localAlbumsByMbid.get(mbidKey(releaseMbid)) || null;
}

export function isLocalReleasePlayable(releaseMbid) {
  const tracks = localTracksByRelease.get(mbidKey(releaseMbid));
  if (!tracks) return false;
  return [...tracks.tracksByReleaseTrack.values(), ...tracks.tracksByRecording.values()]
    .some((candidates) => candidates.some((candidate) => !!candidate.file));
}

export function getLocalTrack(releaseMbid, recordingMbid, releaseTrackMbid = "") {
  const tracks = localTracksByRelease.get(mbidKey(releaseMbid));
  if (!tracks) return null;

  const releaseTrackKey = mbidKey(releaseTrackMbid);
  if (releaseTrackKey) {
    const exactTracks = tracks.tracksByReleaseTrack.get(releaseTrackKey);
    const availableExact = exactTracks?.find((candidate) => candidate.file);
    if (availableExact) return availableExact;
    if (exactTracks?.length) return exactTracks[0];
  }

  const recordingCandidates =
    tracks.tracksByRecording.get(mbidKey(recordingMbid)) || [];

  if (!releaseTrackKey) return recordingCandidates.find((candidate) => candidate.file) || recordingCandidates[0] || null;

  // A known but different release-track MBID identifies another physical
  // track/medium (for example the CD layer of a hybrid SACD). Recording MBID
  // fallback is only safe when the indexed candidate has no release-track ID.
  const fallback = recordingCandidates.filter((candidate) => !mbidKey(candidate.track?.release_track_mbid));
  return fallback.find((candidate) => candidate.file) || fallback[0] || null;
}

function normalizeSearchText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function searchTokens(value) {
  return normalizeSearchText(value).split(" ").filter(Boolean);
}

function includesEvery(haystack, tokens) {
  return tokens.length > 0 && tokens.every((token) => haystack.includes(token));
}

function scoreLocalAlbum(album, query) {
  const artist = normalizeSearchText(album.artist_name);
  const title = normalizeSearchText(album.album_name);
  const tracks = (album.tracks || []).map((track) => ({
    title: String(track?.title || track?.filename || ""),
    normalized: normalizeSearchText(track?.title || track?.filename),
  }));

  const commaIndex = query.indexOf(",");
  let matches = false;

  if (commaIndex !== -1) {
    const artistTokens = searchTokens(query.slice(0, commaIndex));
    const releaseTokens = searchTokens(query.slice(commaIndex + 1));
    const artistMatches = !artistTokens.length || includesEvery(artist, artistTokens);
    const releaseMatches =
      !releaseTokens.length ||
      includesEvery(title, releaseTokens) ||
      tracks.some((track) => includesEvery(track.normalized, releaseTokens));

    matches = artistMatches && releaseMatches && (artistTokens.length > 0 || releaseTokens.length > 0);
  } else {
    const tokens = searchTokens(query);
    const allText = `${artist} ${title} ${tracks.map((track) => track.normalized).join(" ")}`;
    matches = includesEvery(allText, tokens);
  }

  if (!matches) return null;

  const normalizedQuery = normalizeSearchText(query.replace(",", " "));
  let score = 10;
  if (title === normalizedQuery) score += 100;
  if (artist === normalizedQuery) score += 80;
  if (title.startsWith(normalizedQuery)) score += 40;
  if (artist.startsWith(normalizedQuery)) score += 30;

  const trackNeedle = normalizeSearchText(
    commaIndex !== -1 ? query.slice(commaIndex + 1) : query
  );
  const matchingTrack = trackNeedle
    ? tracks.find((track) => track.normalized.includes(trackNeedle))
    : null;
  if (matchingTrack) score += 20;

  return { score, matchingTrack: matchingTrack?.title || "" };
}

export function searchLocalLibrary(query, limit = 50) {
  if (!selectedLibrary) return [];
  const bestByMbid = new Map();
  for (const album of searchableLocalAlbums) {
    if (!album?.album_mbid) continue;
    const match = scoreLocalAlbum(album, String(query || "").trim());
    if (!match) continue;
    const previous = bestByMbid.get(mbidKey(album.album_mbid));
    if (!previous || match.score > previous.match.score) bestByMbid.set(mbidKey(album.album_mbid), { album, match });
  }

  return [...bestByMbid.values()]
    .sort((a, b) => b.match.score - a.match.score)
    .slice(0, limit)
    .map(({ album }) => {
      const artist = String(album.artist_name || "Unknown artist");
      const title = String(album.album_name || "Untitled album");
      const metadata = [
        album.release_year,
        album.country,
        album.label,
        album.media_format,
      ].filter(Boolean);

      return {
        mbid: album.album_mbid,
        title: `${artist} — ${title}`,
        sub: metadata.join(" · "),
        source: "local",
      };
    });
}

export function bindLocalLibraryPicker(root, reportView) {
  const button = root.getElementById("openMusicFolder");
  const indexButton = root.getElementById("createLibraryIndex");
  const input = root.getElementById("musicFolderInput");
  const indexInput = root.getElementById("indexMusicFolderInput");
  const status = root.getElementById("musicFolderStatus");
  const list = root.getElementById("connectedMusicFolders");
  if (!button || !indexButton || !input || !indexInput || !status || !list || button.dataset.bound === "1") return;
  button.dataset.bound = "1";
  let requestGeneration = 0;
  const current = (generation) => generation === requestGeneration;

  function render() {
    status.textContent = libraryError || statusText();
    status.classList.toggle("err", !!libraryError);
    list.replaceChildren();
    for (const source of sources) {
      const item = root.createElement("li");
      item.className = "connected-music-folder";
      const title = root.createElement("strong");
      title.textContent = `../${source.name}`;
      title.title = title.textContent;
      const state = root.createElement("small");
      state.textContent = source.errorMessage || (source.library
        ? `${source.library.length.toLocaleString()} indexed album${source.library.length === 1 ? "" : "s"}`
        : "Access needed — select this folder again to reconnect");
      state.title = state.textContent;
      const remove = root.createElement("button");
      remove.type = "button";
      remove.textContent = "Remove";
      remove.setAttribute("aria-label", `Remove ${source.name}`);
      remove.addEventListener("click", () => {
        requestGeneration += 1;
        sources = sources.filter((entry) => entry.id !== source.id);
        void saveSources();
        publishSources(false);
        render();
        reportView.refresh();
      });
      item.append(title, state, remove);
      list.append(item);
    }
  }

  async function matchingSource(name, handle) {
    if (handle?.isSameEntry) {
      for (const source of sources) {
        if (source.handle && await handle.isSameEntry(source.handle)) return source;
      }
    }
    // File-input browsers expose only the folder name, so reselecting it
    // refreshes that source instead of silently creating a duplicate.
    if (!handle) return sources.find((source) => !source.handle && source.name === name) || null;
    return null;
  }

  async function addFolder(name, filesByPath, handle, generation) {
    const source = await matchingSource(name, handle) || {
      id: newSourceId(), name, handle: null, filesByPath: new Map(), library: null, report: null, errorMessage: "",
    };
    if (!current(generation)) return;
    if (!sources.includes(source)) sources.push(source);
    source.restoreGeneration = (source.restoreGeneration || 0) + 1;
    source.name = name;
    source.handle = handle;
    await connectLocalFolder(source, filesByPath, { activate: true, isCurrent: () => current(generation) });
    if (!current(generation)) return;
    void saveSources();
    render();
    reportView.refresh();
  }

  button.addEventListener("click", async () => {
    const generation = ++requestGeneration;
    if (typeof window.showDirectoryPicker !== "function") { input.click(); return; }
    try {
      const handle = await window.showDirectoryPicker({ id: "musicbrainz-explorer-music", mode: "read", startIn: "music" });
      if (!current(generation)) return;
      status.textContent = `Reading ${handle.name}…`;
      await addFolder(handle.name, await collectDirectoryHandle(handle), handle, generation);
    } catch (error) {
      if (current(generation) && error?.name !== "AbortError") {
        libraryError = error?.message || "Could not open the Music folder.";
        render();
      }
    }
  });
  input.addEventListener("change", async () => {
    if (!input.files?.length) return;
    const generation = ++requestGeneration;
    const name = selectedFolderName(input.files);
    await addFolder(name, collectInputFiles(input.files), null, generation);
    input.value = "";
  });

  async function createIndex(filesByPath, generation, { directoryHandle = null, folderName = "" } = {}) {
    libraryError = "";
    indexButton.disabled = true;
    try {
      const result = await buildLibraryIndex(filesByPath, (done, total) => {
        if (current(generation)) status.textContent = `Indexing ${done.toLocaleString()} of ${total.toLocaleString()} audio files…`;
      });
      if (!current(generation)) return;
      const summary = `${result.library.length.toLocaleString()} albums and ${result.audioFileCount.toLocaleString()} audio files indexed in ${result.elapsedSeconds.toFixed(2)} seconds.`;
      if (!window.confirm(`${summary}\n\nSave library.json now?`)) {
        status.textContent = `Index created but not saved.\n${summary}`;
        return;
      }
      const savedTo = await saveLibraryIndexFiles(result, directoryHandle);
      if (!current(generation)) return;
      const name = directoryHandle?.name || folderName;
      const existing = await matchingSource(name, directoryHandle);
      if (!current(generation)) return;
      if (existing) {
        existing.restoreGeneration = (existing.restoreGeneration || 0) + 1;
        existing.filesByPath = filesByPath;
        existing.library = validateLibrary(result.library);
        existing.report = result.report;
        existing.errorMessage = "";
        publishSources();
      } else {
        sources.push({ id: newSourceId(), name, handle: directoryHandle,
          filesByPath, library: validateLibrary(result.library), report: result.report, errorMessage: "" });
        void saveSources();
        publishSources();
      }
      if (result.warnings.length) console.warn("Library index warnings:", result.warnings);
      render();
      status.textContent = savedTo === "directory"
        ? `library.json and library-report.json saved in ${name}.\n${summary}`
        : `Place library.json and library-report.json in ${name} for future connections.\n${summary}`;
      reportView.refresh();
      reportView.show();
    } catch (error) {
      if (current(generation) && error?.name !== "AbortError") {
        libraryError = error?.message || "Could not create library.json.";
        render();
      }
    } finally { indexButton.disabled = false; indexInput.value = ""; }
  }
  indexButton.addEventListener("click", async () => {
    if (indexButton.disabled) return;
    if (typeof window.showDirectoryPicker !== "function") { indexInput.click(); return; }
    const generation = ++requestGeneration;
    try {
      const selected = await chooseWritableMusicFolder();
      if (current(generation) && selected) await createIndex(selected.filesByPath, generation, { directoryHandle: selected.directoryHandle });
    } catch (error) {
      if (current(generation) && error?.name !== "AbortError") {
        // A read-only share can still be indexed; the JSON files must then
        // be saved elsewhere and placed in the source folder separately.
        try {
          const handle = await window.showDirectoryPicker({ id: "musicbrainz-explorer-music", mode: "read", startIn: "music" });
          if (current(generation)) await createIndex(await collectDirectoryHandle(handle), generation, { folderName: handle.name });
        } catch (readError) {
          if (current(generation) && readError?.name !== "AbortError") {
            libraryError = readError?.message || "Could not open the Music folder.";
            render();
          }
        }
      }
    }
  });
  indexInput.addEventListener("change", async () => {
    if (!indexInput.files?.length || indexButton.disabled) return;
    const generation = ++requestGeneration;
    await createIndex(collectInputFiles(indexInput.files), generation, { folderName: selectedFolderName(indexInput.files) });
  });

  (async () => {
    try {
      const remembered = await loadDirectoryHandles();
      if (sources.length) return;
      sources = remembered.map(({ id, name, handle }) => ({ id, name, handle, filesByPath: new Map(), library: null, report: null, errorMessage: "", restoreGeneration: 0 }));
      render();
      for (const source of sources) {
        const restoreGeneration = source.restoreGeneration;
        const isCurrentRestore = () => sources.includes(source) && source.restoreGeneration === restoreGeneration;
        if (!isCurrentRestore()) continue;
        try {
          const permission = await directoryPermission(source.handle);
          if (!isCurrentRestore() || permission !== "granted") continue;
          const files = await collectDirectoryHandle(source.handle);
          if (!isCurrentRestore()) continue;
          await connectLocalFolder(source, files, { activate: false, isCurrent: isCurrentRestore });
        } catch (error) {
          if (!isCurrentRestore()) continue;
          source.errorMessage = error?.message || "Could not restore this folder.";
        }
        if (isCurrentRestore()) {
          render();
          reportView.refresh();
        }
      }
    } catch (error) { console.warn("Could not restore Music folders:", error); }
  })();
  render();
}
