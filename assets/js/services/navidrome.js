import { getActiveLibrarySource, setActiveLibrarySource } from "../core/librarySource.js";
import { isIosSafari, isPhoneBrowser } from "../core/config.js";
import { matchNavidromeTrack, positiveInteger } from "./navidromeMatching.mjs";

const API_VERSION = "1.16.1";
const CLIENT_NAME = "MusicBrainzExplorer";
const PAGE_SIZE = 500;
const SAVED_PROFILE_KEY = "musicards.navidrome.profile";

class SafariTailscaleConnectionError extends Error {}

let profile = null;
let authToken = "";
let authSalt = "";
let catalog = [];
let albumInventory = [];
let albumsByRelease = new Map();
let tracksByRelease = new Map();
let navidromeError = "";

function notifyLibraryState() {
  window.dispatchEvent(new CustomEvent("music-library-state-change", { detail: { source: "navidrome" } }));
}

function key(value) {
  return String(value || "").trim().toLowerCase();
}

function canonicalMbid(value) {
  const text = String(value || "").trim().toLowerCase();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(text)
    ? text
    : "";
}

function randomSalt() {
  return crypto.getRandomValues(new Uint8Array(8)).reduce(
    (out, byte) => `${out}${byte.toString(16).padStart(2, "0")}`,
    ""
  );
}

function savedConnection() {
  try {
    const saved = JSON.parse(localStorage.getItem(SAVED_PROFILE_KEY) || "null");
    return saved && typeof saved === "object" ? saved : null;
  } catch (error) {
    return null;
  }
}

function isPrivateIpv4(host) {
  const parts = host.split(".");
  if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return false;
  const [first, second] = parts.map(Number);
  return first === 10 || (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168);
}

function isLocalHost(host) {
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]" ||
    host.endsWith(".local") || isPrivateIpv4(host);
}

function normalizeBaseUrl(value) {
  let text = String(value || "").trim();
  if (!text) throw new Error("Enter the Navidrome server URL.");
  if (!/^[a-z][a-z\d+.-]*:\/\//i.test(text)) text = `https://${text}`;
  const url = new URL(text);
  const localHost = isLocalHost(url.hostname.toLowerCase());
  if (url.protocol !== "https:" && !(url.protocol === "http:" && localHost)) {
    throw new Error("A remote Navidrome server must use HTTPS.");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("The Navidrome URL must not contain credentials or query parameters.");
  }
  url.pathname = url.pathname.replace(/\/+$/, "");
  return url;
}

function normalizeHomeBaseUrl(value) {
  let text = String(value || "").trim();
  if (!text) return null;
  if (!/^[a-z][a-z\d+.-]*:\/\//i.test(text)) text = `http://${text}`;
  const url = new URL(text);
  const host = url.hostname.toLowerCase();
  const localHost = isLocalHost(host) || !host.includes(".");
  if (!(["http:", "https:"].includes(url.protocol)) || (url.protocol === "http:" && !localHost)) {
    throw new Error("An HTTP home-network address must use a local hostname or private IP address.");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("The home-network URL must not contain credentials or query parameters.");
  }
  url.pathname = url.pathname.replace(/\/+$/, "");
  return url;
}

// OpenSubsonic authentication uses md5(password + salt). Web Crypto does not
// expose MD5, so this small implementation keeps the app dependency-free.
function md5(value) {
  const bytes = new TextEncoder().encode(value);
  const words = [];
  for (let i = 0; i < bytes.length; i += 1) words[i >> 2] |= bytes[i] << ((i % 4) * 8);
  words[bytes.length >> 2] |= 0x80 << ((bytes.length % 4) * 8);
  words[(((bytes.length + 8) >> 6) + 1) * 16 - 2] = bytes.length * 8;
  const rotate = (n, bits) => (n << bits) | (n >>> (32 - bits));
  const add = (a, b) => (a + b) | 0;
  let a0 = 0x67452301; let b0 = 0xefcdab89; let c0 = 0x98badcfe; let d0 = 0x10325476;
  const s = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  const k = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32));
  for (let offset = 0; offset < words.length; offset += 16) {
    let a = a0; let b = b0; let c = c0; let d = d0;
    for (let i = 0; i < 64; i += 1) {
      let f; let g;
      if (i < 16) { f = (b & c) | (~b & d); g = i; }
      else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
      else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
      else { f = c ^ (b | ~d); g = (7 * i) % 16; }
      const next = add(a, add(f, add(k[i], words[offset + g] || 0)));
      const shift = s[(i >> 4) * 4 + (i % 4)];
      const rotated = add(b, rotate(next, shift));
      a = d; d = c; c = b; b = rotated;
    }
    a0 = add(a0, a); b0 = add(b0, b); c0 = add(c0, c); d0 = add(d0, d);
  }
  return [a0, b0, c0, d0].map((word) => Array.from({ length: 4 }, (_, i) => (word >>> (i * 8)) & 255).map((n) => n.toString(16).padStart(2, "0")).join("")).join("");
}

function authParameters(format = "json") {
  return {
    u: profile.username,
    t: authToken,
    s: authSalt,
    v: API_VERSION,
    c: CLIENT_NAME,
    f: format,
  };
}

function endpoint(name, baseUrl = profile.baseUrl) {
  const base = baseUrl.toString().replace(/\/+$/, "");
  return `${base}/rest/${name}.view`;
}

async function requestAt(baseUrl, name, params = {}, timeoutMs = 0, auth = authParameters()) {
  const body = new URLSearchParams({ ...auth, ...params });
  const controller = timeoutMs > 0 ? new AbortController() : null;
  const timeout = controller ? window.setTimeout(() => controller.abort(), timeoutMs) : 0;
  try {
    const response = await fetch(endpoint(name, baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8", Accept: "application/json" },
      body,
      redirect: "error",
      signal: controller?.signal,
    });
    if (!response.ok) throw new Error(`Navidrome returned HTTP ${response.status}.`);
    const payload = await response.json();
    const result = payload?.["subsonic-response"];
    if (!result || result.status !== "ok") {
      const error = new Error(result?.error?.message || "Navidrome rejected the request.");
      error.subsonicCode = Number(result?.error?.code);
      throw error;
    }
    return result;
  } catch (error) {
    if (error?.name === "AbortError") throw new Error("Navidrome connection timed out.");
    throw error;
  } finally {
    if (timeout) window.clearTimeout(timeout);
  }
}

async function request(name, params = {}) {
  return requestAt(profile.baseUrl, name, params);
}

function endpointCandidates(targetProfile) {
  return [
    targetProfile.homeBaseUrl && !isPhoneBrowser() ? { kind: "local", url: targetProfile.homeBaseUrl } : null,
    { kind: "remote", url: targetProfile.remoteBaseUrl },
  ].filter(Boolean).filter(
    (item, index, items) => items.findIndex((candidate) => candidate.url.toString() === item.url.toString()) === index
  );
}

async function probeRemoteApi(baseUrl) {
  const params = new URLSearchParams({
    u: "connection-probe", t: "invalid", s: "probe",
    v: API_VERSION, c: CLIENT_NAME, f: "json",
  });
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 5000);
  try {
    await fetch(`${endpoint("ping", baseUrl)}?${params}`, {
      method: "GET", credentials: "omit", cache: "no-store", signal: controller.signal,
    });
    return true;
  } catch (error) {
    return false;
  } finally {
    window.clearTimeout(timeout);
  }
}

async function firstReachableEndpoint(targetProfile) {
  const errors = [];
  const auth = authParameters();
  let localHttpBlocked = false;
  for (const candidate of endpointCandidates(targetProfile)) {
    if (candidate.kind === "local" && candidate.url.protocol === "http:" && globalThis.location?.protocol === "https:") {
      localHttpBlocked = true;
      continue;
    }
    try {
      const ping = await requestAt(candidate.url, "ping", {}, 2500, auth);
      if (ping.openSubsonic !== true) {
        throw new Error("This server did not report OpenSubsonic support.");
      }
      return candidate;
    } catch (error) {
      errors.push({ kind: candidate.kind, error });
    }
  }
  const remoteError = errors.find((item) => item.kind === "remote")?.error;
  const authError = errors.find((item) => item.error?.subsonicCode === 40)?.error;
  if (authError) throw authError;
  if (localHttpBlocked) {
    throw new Error("The Remote / Tailscale URL could not be reached. This HTTPS page cannot connect directly to the HTTP local address. Check that Tailscale Serve is running, then try again.");
  }
  if (remoteError?.message && remoteError.message !== "Load failed" && remoteError.message !== "Failed to fetch") {
    throw remoteError;
  }
  const host = targetProfile.remoteBaseUrl.hostname;
  const simpleRequestWorks = await probeRemoteApi(targetProfile.remoteBaseUrl);
  if (simpleRequestWorks) {
    throw new Error(`The browser can reach ${host}, but the Navidrome POST request failed. Please report this message; it points to the API request rather than the network connection.`);
  }
  if (host.endsWith(".ts.net") && isIosSafari()) {
    throw new SafariTailscaleConnectionError(
      "Safari couldn’t reach Navidrome. Check that Tailscale is connected. If it is, try another browser or temporarily turn off iCloud Private Relay."
    );
  }
  throw new Error(`The browser could not fetch the Navidrome API at ${host} from this webapp. Opening the Navidrome page directly does not test cross-site API access. Please report this message.`);
}

function refreshMappedPlaybackUrls() {
  const tracks = new Set();
  [...catalog, ...albumsByRelease.values()].forEach((album) => {
    (album?.tracks || []).forEach((track) => tracks.add(track));
  });
  tracksByRelease.forEach((byRecording) => {
    byRecording.forEach((matches) => matches.forEach((track) => tracks.add(track)));
  });
  tracks.forEach((track) => {
    track.playbackUrl = streamUrl(track.providerItemId);
    track.rendererPlaybackUrl = rendererStreamUrl(track.providerItemId);
  });
}

function persistActiveEndpoint() {
  const saved = savedConnection();
  if (!saved || !profile) return;
  try {
    localStorage.setItem(SAVED_PROFILE_KEY, JSON.stringify({
      ...saved,
      baseUrl: profile.baseUrl.toString(),
      remoteBaseUrl: profile.remoteBaseUrl.toString(),
      homeBaseUrl: profile.homeBaseUrl?.toString() || "",
    }));
  } catch (error) { /* storage may be unavailable */ }
}

function albumFormat(album) {
  return [...new Set((album?.song || []).map((song) => String(song.suffix || "").toUpperCase()).filter(Boolean))].join("/");
}

function mapAlbum(album, songs = null) {
  const releaseMbid = canonicalMbid(album.musicBrainzId);
  if (!releaseMbid) return null;
  const albumSongs = songs || album.song || [];
  return {
    source: "navidrome",
    providerAlbumId: album.id,
    album_mbid: releaseMbid,
    album_name: album.name || album.title || "Untitled album",
    artist_name: album.artist || album.displayArtist || "Unknown artist",
    release_year: album.year || album.releaseDate?.year || null,
    media_format: albumFormat({ song: albumSongs }),
    detailsLoaded: Array.isArray(songs) || Array.isArray(album.song),
    tracks: albumSongs.map((song) => ({
      providerItemId: song.id,
      title: song.title || "Untitled track",
      track_mbid: canonicalMbid(song.musicBrainzId),
      discNumber: positiveInteger(song.discNumber),
      trackNumber: positiveInteger(song.track),
      release_track_mbid: null,
      codec: String(song.suffix || "").toUpperCase(),
      bit_depth: song.bitDepth,
      sample_rate: song.samplingRate,
      bitrate: song.bitRate ? Number(song.bitRate) * 1000 : null,
      channels: song.channelCount,
      duration: song.duration,
      contentType: song.contentType,
      playbackUrl: streamUrl(song.id),
      rendererPlaybackUrl: rendererStreamUrl(song.id),
    })),
  };
}

export function streamUrl(songId) {
  if (!profile || !authToken || !authSalt || !songId) return "";
  const params = new URLSearchParams({ ...authParameters("json"), id: songId, format: "raw", maxBitRate: "0" });
  return `${endpoint("stream")}?${params.toString()}`;
}

export function rendererStreamUrl(songId) {
  if (isPhoneBrowser() || !profile?.homeBaseUrl || !authToken || !authSalt || !songId) return "";
  const params = new URLSearchParams({ ...authParameters("json"), id: songId, format: "raw", maxBitRate: "0" });
  return `${endpoint("stream", profile.homeBaseUrl)}?${params.toString()}`;
}

export function getNavidromeAlbum(releaseMbid) {
  return albumsByRelease.get(key(releaseMbid)) || null;
}

export function isNavidromeReleasePlayable(releaseMbid) {
  const album = getNavidromeAlbum(releaseMbid);
  return !!profile && !!album?.detailsLoaded && (album.tracks || []).some(
    (track) => !!track.track_mbid && !!track.playbackUrl
  );
}

export function getNavidromeTrack(releaseMbid, recordingMbid, mediumPosition, trackPosition, uniqueRecording) {
  const candidates = tracksByRelease.get(key(releaseMbid))?.get(key(recordingMbid)) || [];
  const matched = matchNavidromeTrack(candidates, mediumPosition, trackPosition, uniqueRecording);
  if (!matched) return null;
  const album = getNavidromeAlbum(releaseMbid);
  return {
    album,
    track: matched,
    playbackUrl: matched.playbackUrl,
    rendererPlaybackUrl: matched.rendererPlaybackUrl,
  };
}

function normalizeText(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase();
}

export async function searchNavidromeLibrary(query, limit = 50) {
  const tokens = (text) => normalizeText(text).split(/\s+/).filter(Boolean);
  const includesAll = (text, words) => {
    const normalized = normalizeText(text);
    return words.every((word) => normalized.includes(word));
  };
  const comma = query.indexOf(",");
  let matches;
  if (comma === -1) {
    const words = tokens(query);
    if (!words.length) return [];
    matches = catalog.filter((album) => includesAll(
      [album.artist_name, album.album_name, ...album.tracks.map((track) => track.title)].join(" "),
      words,
    ));
  } else {
    const artistWords = tokens(query.slice(0, comma));
    const title = query.slice(comma + 1).trim();
    const titleWords = tokens(title);
    if (!artistWords.length && !titleWords.length) return [];

    const candidates = catalog.filter((album) => includesAll(album.artist_name, artistWords));
    const matchedAlbums = new Set(candidates.filter((album) =>
      includesAll(album.album_name, titleWords) ||
      album.tracks.some((track) => includesAll(track.title, titleWords))
    ));
    const targetProfile = profile;
    if (targetProfile && titleWords.length && matchedAlbums.size < limit &&
        candidates.some((album) => !matchedAlbums.has(album) && !album.detailsLoaded)) {
      try {
        const result = await requestAt(targetProfile.baseUrl, "search3", {
          query: title, songCount: 100, albumCount: 0, artistCount: 0,
        }, 2500);
        if (profile !== targetProfile) return [];
        const albumIds = new Set((result.searchResult3?.song || [])
          .filter((song) => includesAll(song.title, titleWords))
          .map((song) => song.albumId));
        candidates.forEach((album) => {
          if (albumIds.has(album.providerAlbumId)) matchedAlbums.add(album);
        });
      } catch {
        if (profile !== targetProfile) return [];
        // Keep catalogue matches if the server's track search is unavailable.
      }
    }
    matches = [...matchedAlbums];
  }
  return matches.slice(0, limit).map((album) => ({
    mbid: album.album_mbid,
    title: `${album.artist_name} — ${album.album_name}`,
    sub: [album.release_year, album.media_format, "NAVIDROME"].filter(Boolean).join(" · "),
    source: "navidrome",
  }));
}

export function isNavidromeConnected() {
  return !!profile;
}

export function getNavidromeStatus() {
  if (navidromeError) return navidromeError;
  if (!profile) return "Navidrome is not connected.";
  const route = profile.activeEndpoint === "local" ? " via the local network" : " via the remote address";
  return `Connected to ${profile.name}${route}. ${catalog.length.toLocaleString()} identified releases among ${albumInventory.length.toLocaleString()} albums.`;
}

export function getNavidromeSummary() {
  const remembered = savedConnection();
  return {
    connected: !!profile,
    remembered: !!remembered,
    name: profile?.name || remembered?.name || "Navidrome",
    serverUrl: profile?.remoteBaseUrl?.toString() || remembered?.remoteBaseUrl || remembered?.baseUrl || "",
    homeServerUrl: profile?.homeBaseUrl?.toString() || remembered?.homeBaseUrl || "",
    username: profile?.username || remembered?.username || "",
    activeEndpoint: profile?.activeEndpoint || "",
    identifiedAlbumCount: catalog.length,
    totalAlbumCount: albumInventory.length,
  };
}

export async function refreshNavidromeEndpoint() {
  if (!profile) return { changed: false, activeEndpoint: "" };
  const targetProfile = profile;
  try {
    const endpoint = await firstReachableEndpoint(targetProfile);
    if (profile !== targetProfile) return { changed: false, activeEndpoint: profile?.activeEndpoint || "" };
    const changed = profile.activeEndpoint !== endpoint.kind || profile.baseUrl.toString() !== endpoint.url.toString();
    profile.baseUrl = endpoint.url;
    profile.activeEndpoint = endpoint.kind;
    navidromeError = "";
    if (changed) {
      refreshMappedPlaybackUrls();
      persistActiveEndpoint();
      notifyLibraryState();
    }
    return { changed, activeEndpoint: endpoint.kind };
  } catch (error) {
    if (profile !== targetProfile) return { changed: false, activeEndpoint: profile?.activeEndpoint || "" };
    profile.activeEndpoint = "";
    navidromeError = error?.message || "Navidrome is not reachable.";
    notifyLibraryState();
    throw error;
  }
}

function matchesSavedConnection(saved, target) {
  if (!saved?.token || !saved?.salt || String(saved.username || "").trim() !== target.username) return false;
  try {
    return normalizeBaseUrl(saved.remoteBaseUrl || saved.baseUrl).href === target.remoteBaseUrl.href &&
      normalizeHomeBaseUrl(saved.homeBaseUrl)?.href === target.homeBaseUrl?.href;
  } catch {
    return false;
  }
}

export async function connectNavidrome({ name, serverUrl, homeServerUrl = "", username, userPassword = "" }) {
  const remoteBaseUrl = normalizeBaseUrl(serverUrl);
  const nextProfile = {
    name: String(name || "").trim() || "Navidrome",
    baseUrl: remoteBaseUrl,
    remoteBaseUrl,
    homeBaseUrl: normalizeHomeBaseUrl(homeServerUrl),
    activeEndpoint: "",
    username: String(username || "").trim(),
  };
  if (!nextProfile.username) throw new Error("A Navidrome username is required.");
  const saved = userPassword ? null : savedConnection();
  const reuseSavedLogin = matchesSavedConnection(saved, nextProfile);
  if (!userPassword && !reuseSavedLogin) {
    throw new Error(saved?.token
      ? "Re-enter your Navidrome password after changing the server address or username."
      : "Enter the Navidrome password.");
  }
  const nextSalt = reuseSavedLogin ? saved.salt : randomSalt();
  const nextToken = reuseSavedLogin ? saved.token : md5(String(userPassword) + nextSalt);
  profile = nextProfile;
  authToken = nextToken;
  authSalt = nextSalt;
  navidromeError = "";
  catalog = [];
  albumInventory = [];
  albumsByRelease = new Map();
  tracksByRelease = new Map();

  try {
    const endpoint = await firstReachableEndpoint(nextProfile);
    if (profile !== nextProfile) return null;
    nextProfile.baseUrl = endpoint.url;
    nextProfile.activeEndpoint = endpoint.kind;

    for (let offset = 0; ; offset += PAGE_SIZE) {
      const result = await request("getAlbumList2", { type: "alphabeticalByName", offset, size: PAGE_SIZE });
      if (profile !== nextProfile) return null;
      const albums = result.albumList2?.album || [];
      albums.forEach((album) => {
        albumInventory.push({
          artist: album.artist || album.displayArtist || "Unknown artist",
          title: album.name || album.title || "Untitled album",
          mbid: canonicalMbid(album.musicBrainzId),
        });
        const mapped = mapAlbum(album);
        if (mapped && !albumsByRelease.has(mapped.album_mbid)) albumsByRelease.set(mapped.album_mbid, mapped);
      });
      if (albums.length < PAGE_SIZE) break;
    }
    catalog = [...albumsByRelease.values()];
    try {
      localStorage.setItem(SAVED_PROFILE_KEY, JSON.stringify({
        name: nextProfile.name,
        baseUrl: nextProfile.baseUrl.toString(),
        remoteBaseUrl: nextProfile.remoteBaseUrl.toString(),
        homeBaseUrl: nextProfile.homeBaseUrl?.toString() || "",
        username: nextProfile.username,
        token: authToken,
        salt: authSalt,
      }));
    } catch (error) { /* storage may be unavailable */ }
    setActiveLibrarySource("navidrome");
    notifyLibraryState();
    return { profile, albumCount: catalog.length, totalAlbumCount: albumInventory.length };
  } catch (error) {
    if (profile !== nextProfile) return null;
    profile = null; authToken = ""; authSalt = ""; catalog = []; albumInventory = []; albumsByRelease = new Map(); tracksByRelease = new Map();
    notifyLibraryState();
    if (reuseSavedLogin && error.subsonicCode === 40) {
      throw new Error("Navidrome rejected the saved login. Re-enter your password.");
    }
    throw error;
  }
}

export async function prepareNavidromeRelease(releaseMbid) {
  const album = getNavidromeAlbum(releaseMbid);
  if (!album || !profile) return null;
  const targetProfile = profile;
  const detail = await request("getAlbum", { id: album.providerAlbumId });
  if (profile !== targetProfile) return null;
  const mapped = mapAlbum(detail.album || {}, detail.album?.song || []);
  if (!mapped) return album;
  albumsByRelease.set(key(releaseMbid), mapped);
  const byRecording = new Map();
  mapped.tracks.forEach((track) => {
    if (!track.track_mbid) return;
    if (!byRecording.has(track.track_mbid)) byRecording.set(track.track_mbid, []);
    byRecording.get(track.track_mbid).push(track);
  });
  tracksByRelease.set(key(releaseMbid), byRecording);
  return mapped;
}

export function disconnectNavidrome() {
  profile = null; authToken = ""; authSalt = ""; catalog = []; albumInventory = []; albumsByRelease = new Map(); tracksByRelease = new Map(); navidromeError = "";
  setActiveLibrarySource("local");
  notifyLibraryState();
}

export function bindNavidromePicker(root = document) {
  const dialog = root.getElementById("navidromeDialog");
  const form = root.getElementById("navidromeForm");
  const status = root.getElementById("navidromeStatus");
  const disconnectButton = root.getElementById("disconnectNavidrome");
  const inventoryButton = root.getElementById("showNavidromeInventory");
  const inventoryDialog = root.getElementById("navidromeInventoryDialog");
  const identifiedList = root.getElementById("navidromeIdentifiedAlbums");
  const untaggedList = root.getElementById("navidromeUntaggedAlbums");
  const homeActive = root.getElementById("navidromeHomeActive");
  const remoteActive = root.getElementById("navidromeRemoteActive");
  if (!dialog || !form || !status || form.dataset.bound === "1") return;
  form.dataset.bound = "1";
  const showConnectionError = (error, message) => {
    status.textContent = message;
    status.classList.add("err");
    if (error instanceof SafariTailscaleConnectionError) {
      const details = status.ownerDocument.createElement("span");
      const help = status.ownerDocument.createElement("a");
      help.href = "./support.html#iphone-private-relay";
      help.target = "_blank";
      help.rel = "noopener";
      help.textContent = "Safari setup help";
      details.append(message, " ", help);
      status.replaceChildren(details);
    }
  };
  const phone = isPhoneBrowser();
  const homeUrlField = form.elements.homeServerUrl;
  homeUrlField.disabled = phone;
  homeUrlField.closest(".navidrome-address-field")?.classList.toggle("is-disabled", phone);
  if (phone) {
    const help = root.getElementById("homeServerUrlHelp");
    if (help) help.textContent = "(Available for UPnP on desktop)";
  }
  const updateActiveBadges = () => {
    const summary = getNavidromeSummary();
    const bothConfigured = !!summary.homeServerUrl && !!summary.serverUrl;
    if (homeActive) homeActive.hidden = !bothConfigured || summary.activeEndpoint !== "local";
    if (remoteActive) remoteActive.hidden = !bothConfigured || summary.activeEndpoint !== "remote";
    status.classList.toggle("is-connected", !!profile);
  };
  let endpointRefreshTask = null;
  const refreshEndpointWhenOpen = () => {
    if (!dialog.open || !profile || endpointRefreshTask) return endpointRefreshTask;
    status.classList.remove("err");
    status.textContent = "Checking Navidrome connections…";
    endpointRefreshTask = refreshNavidromeEndpoint().then(() => {
      status.textContent = getNavidromeStatus();
      updateActiveBadges();
    }).catch((error) => {
      showConnectionError(error, error?.message || "Navidrome is not reachable.");
      updateActiveBadges();
    }).finally(() => { endpointRefreshTask = null; });
    return endpointRefreshTask;
  };
  const openObserver = new MutationObserver(() => {
    if (dialog.open) refreshEndpointWhenOpen();
  });
  openObserver.observe(dialog, { attributes: true, attributeFilter: ["open"] });
  let saved = savedConnection();
  if (saved) {
    form.elements.serverUrl.value = saved.remoteBaseUrl || saved.baseUrl || "";
    form.elements.homeServerUrl.value = saved.homeBaseUrl || "";
    form.elements.username.value = saved.username || "";
  }
  status.textContent = getNavidromeStatus();
  if (inventoryButton) inventoryButton.hidden = !profile;
  if (disconnectButton) disconnectButton.hidden = !profile;
  updateActiveBadges();
  inventoryButton?.addEventListener("click", () => {
    if (!profile || !inventoryDialog || !identifiedList || !untaggedList) return;
    const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
    const byArtistAndTitle = (a, b) => collator.compare(a.artist, b.artist)
      || collator.compare(a.title, b.title)
      || collator.compare(a.mbid, b.mbid);
    const identified = albumInventory.filter((album) => album.mbid).sort(byArtistAndTitle);
    const untagged = albumInventory.filter((album) => !album.mbid).sort(byArtistAndTitle);
    root.getElementById("navidromeIdentifiedCount").textContent = String(identified.length);
    root.getElementById("navidromeUntaggedCount").textContent = String(untagged.length);
    const addRows = (list, albums, linked) => {
      list.replaceChildren();
      for (const album of albums) {
        const item = root.createElement("li");
        const name = `${album.artist} — ${album.title}`;
        if (linked) {
          const link = root.createElement("a");
          link.href = `https://musicbrainz.org/release/${album.mbid}`;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.textContent = name;
          item.append(link);
        } else item.textContent = name;
        list.append(item);
      }
    };
    addRows(identifiedList, identified, true);
    addRows(untaggedList, untagged, false);
    inventoryButton.closest("dialog")?.close();
    inventoryDialog.showModal();
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = form.querySelector("button[type=submit]");
    if (submit.disabled) return;
    submit.disabled = true; status.textContent = "Connecting to Navidrome…";
    if (homeActive) homeActive.hidden = true;
    if (remoteActive) remoteActive.hidden = true;
    try {
      const data = new FormData(form);
      const enteredPassword = String(data.get("password") || "");
      const serverUrl = data.get("serverUrl");
      const savedServerUrl = saved?.remoteBaseUrl || saved?.baseUrl;
      const keepSavedHomeUrl = phone && savedServerUrl &&
        normalizeBaseUrl(savedServerUrl).href === normalizeBaseUrl(serverUrl).href;
      const result = await connectNavidrome({
        serverUrl,
        homeServerUrl: phone ? (keepSavedHomeUrl ? saved.homeBaseUrl : "") : data.get("homeServerUrl"),
        username: data.get("username"),
        userPassword: enteredPassword,
      });
      if (!result) return;
      status.classList.remove("err");
      status.textContent = getNavidromeStatus();
      if (inventoryButton) inventoryButton.hidden = false;
      if (disconnectButton) disconnectButton.hidden = false;
      saved = savedConnection();
      form.elements.password.value = "";
      updateActiveBadges();
    } catch (error) {
      navidromeError = error?.message || "Could not connect to Navidrome.";
      showConnectionError(error, navidromeError);
    } finally { submit.disabled = false; }
  });
  disconnectButton?.addEventListener("click", () => {
    disconnectNavidrome();
    status.classList.remove("err");
    status.textContent = getNavidromeStatus();
    disconnectButton.hidden = true;
    if (inventoryButton) inventoryButton.hidden = true;
    updateActiveBadges();
    dialog.querySelector(".search-help-close")?.click();
  });

  if (getActiveLibrarySource() === "navidrome" && saved?.token && saved?.salt) {
    status.textContent = "Restoring the saved Navidrome connection…";
    const submit = form.querySelector("button[type=submit]");
    submit.disabled = true;
    connectNavidrome({
      serverUrl: saved.remoteBaseUrl || saved.baseUrl,
      homeServerUrl: saved.homeBaseUrl || "",
      username: saved.username,
    }).then((result) => {
      if (!result) return;
      status.classList.remove("err");
      status.textContent = getNavidromeStatus();
      if (inventoryButton) inventoryButton.hidden = false;
      if (disconnectButton) disconnectButton.hidden = false;
      updateActiveBadges();
    }).catch((error) => {
      navidromeError = error?.message || "Could not restore Navidrome.";
      showConnectionError(error, navidromeError);
    }).finally(() => { submit.disabled = false; });
  }
}
