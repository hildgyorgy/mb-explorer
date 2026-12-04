import { setActiveLibrarySource } from "../core/librarySource.js";
import { isPhoneBrowser } from "../core/config.js";
import { matchNavidromeTrack, positiveInteger } from "./navidromeMatching.mjs";

import {
  createNavidromeClient, createNavidromeLogin, normalizeBaseUrl, normalizeHomeBaseUrl,
} from "./navidromeClient.js";

const PAGE_SIZE = 500;
const SAVED_PROFILE_KEY = "musicards.navidrome.profile";

let profile = null;
let client = null;
let catalog = [];
let albumInventory = [];
let albumsByRelease = new Map();
let tracksByRelease = new Map();
let navidromeError = "";

function resetConnection(nextProfile = null, nextClient = null) {
  profile = nextProfile;
  client = nextClient;
  catalog = [];
  albumInventory = [];
  albumsByRelease = new Map();
  tracksByRelease = new Map();
  navidromeError = "";
}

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

function savedConnection() {
  try {
    const saved = JSON.parse(localStorage.getItem(SAVED_PROFILE_KEY) || "null");
    return saved && typeof saved === "object" ? saved : null;
  } catch (error) {
    return null;
  }
}

function request(name, params = {}) {
  return client.request(profile.baseUrl, name, params);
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
  return client?.streamUrl(profile?.baseUrl, songId) || "";
}

export function rendererStreamUrl(songId) {
  return isPhoneBrowser() ? "" : (client?.streamUrl(profile?.homeBaseUrl, songId) || "");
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
        const result = await client.request(targetProfile.baseUrl, "search3", {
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

export function getSavedNavidromeSettings() {
  const saved = savedConnection();
  if (!saved) return null;
  return {
    serverUrl: saved.remoteBaseUrl || saved.baseUrl || "",
    homeServerUrl: saved.homeBaseUrl || "",
    username: saved.username || "",
    canRestore: !!(saved.token && saved.salt),
  };
}

export function getNavidromeAlbumInventory() {
  return albumInventory.map((album) => ({ ...album }));
}

export async function refreshNavidromeEndpoint() {
  if (!profile) return { changed: false, activeEndpoint: "" };
  const targetProfile = profile;
  try {
    const endpoint = await client.selectEndpoint(targetProfile);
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

export async function connectNavidrome({
  name, serverUrl, homeServerUrl = "", username, userPassword = "", preserveSavedHomeUrl = false,
}) {
  const remoteBaseUrl = normalizeBaseUrl(serverUrl);
  const saved = !userPassword || preserveSavedHomeUrl ? savedConnection() : null;
  if (preserveSavedHomeUrl) {
    const savedServerUrl = saved?.remoteBaseUrl || saved?.baseUrl;
    homeServerUrl = savedServerUrl && normalizeBaseUrl(savedServerUrl).href === remoteBaseUrl.href
      ? saved.homeBaseUrl : "";
  }
  const nextProfile = {
    name: String(name || "").trim() || "Navidrome",
    baseUrl: remoteBaseUrl,
    remoteBaseUrl,
    homeBaseUrl: normalizeHomeBaseUrl(homeServerUrl),
    activeEndpoint: "",
    username: String(username || "").trim(),
  };
  if (!nextProfile.username) throw new Error("A Navidrome username is required.");
  const reuseSavedLogin = !userPassword && matchesSavedConnection(saved, nextProfile);
  if (!userPassword && !reuseSavedLogin) {
    throw new Error(saved?.token
      ? "Re-enter your Navidrome password after changing the server address or username."
      : "Enter the Navidrome password.");
  }
  const login = reuseSavedLogin ? { token: saved.token, salt: saved.salt } : createNavidromeLogin(userPassword);
  const nextClient = createNavidromeClient({ username: nextProfile.username, ...login });
  resetConnection(nextProfile, nextClient);

  try {
    const endpoint = await nextClient.selectEndpoint(nextProfile);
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
        ...login,
      }));
    } catch (error) { /* storage may be unavailable */ }
    setActiveLibrarySource("navidrome");
    notifyLibraryState();
    return { profile, albumCount: catalog.length, totalAlbumCount: albumInventory.length };
  } catch (error) {
    if (profile !== nextProfile) return null;
    resetConnection();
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
  resetConnection();
  setActiveLibrarySource("local");
  notifyLibraryState();
}
