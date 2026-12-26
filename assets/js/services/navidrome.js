import { setActiveLibrarySource } from "../core/librarySource.js";
import { isPhoneBrowser } from "../core/config.js";
import {
  createNavidromeClient, createNavidromeLogin, normalizeBaseUrl, normalizeHomeBaseUrl,
} from "./navidromeClient.js";
import { createNavidromeLibrary } from "./navidromeLibrary.js";
import { loadNavidromeProfile, removeNavidromeProfile, saveNavidromeProfile } from "./navidromeProfile.js";

let profile = null;
let client = null;
let library = null;
let navidromeError = "";
let connectionAttempt = 0;

function resetConnection(nextProfile = null, nextClient = null) {
  profile = nextProfile;
  client = nextClient;
  library = nextProfile ? createNavidromeLibrary({
    sourceIdentity: `${nextProfile.remoteBaseUrl?.href || nextProfile.baseUrl?.href || ""}|${nextProfile.username}`,
    request: (name, params, timeoutMs) => nextClient.request(nextProfile.baseUrl, name, params, timeoutMs),
    streamUrl: (songId) => nextClient.streamUrl(nextProfile.baseUrl, songId),
    rendererStreamUrl: (songId) => isPhoneBrowser() ? "" : nextClient.streamUrl(nextProfile.homeBaseUrl, songId),
    isCurrent: () => profile === nextProfile,
  }) : null;
  navidromeError = "";
}

function notifyLibraryState() {
  window.dispatchEvent(new CustomEvent("music-library-state-change", { detail: { source: "navidrome" } }));
}

function persistActiveEndpoint() {
  const saved = loadNavidromeProfile();
  if (!saved || !profile) return;
  saveNavidromeProfile({
    ...saved,
    baseUrl: profile.baseUrl.toString(),
    remoteBaseUrl: profile.remoteBaseUrl.toString(),
    homeBaseUrl: profile.homeBaseUrl?.toString() || "",
  });
}

export function streamUrl(songId) {
  return library?.streamUrl(songId) ?? "";
}

export function getNavidromeAlbum(releaseMbid) {
  return library?.getAlbum(releaseMbid) ?? null;
}

export function isNavidromeReleasePlayable(releaseMbid) {
  return library?.isReleasePlayable(releaseMbid) ?? false;
}

export function getNavidromeTrack(releaseMbid, recordingMbid, mediumPosition, trackPosition, uniqueRecording) {
  return library?.getTrack(releaseMbid, recordingMbid, mediumPosition, trackPosition, uniqueRecording) ?? null;
}

export async function searchNavidromeLibrary(query, limit = 50) {
  return library?.search(query, limit) ?? [];
}

export function isNavidromeConnected() {
  return !!profile;
}

export function getNavidromeStatus() {
  if (navidromeError) return navidromeError;
  if (!profile) return "Navidrome is not connected.";
  const route = profile.activeEndpoint === "local" ? " via the local network" : " via the remote address";
  const { albumCount, totalAlbumCount } = library;
  return `Connected to ${profile.name}${route}. ${albumCount.toLocaleString()} identified releases among ${totalAlbumCount.toLocaleString()} albums.`;
}

export function getNavidromeSummary() {
  const remembered = loadNavidromeProfile();
  return {
    connected: !!profile,
    remembered: !!remembered,
    name: profile?.name || remembered?.name || "Navidrome",
    serverUrl: profile?.remoteBaseUrl?.toString() || remembered?.remoteBaseUrl || remembered?.baseUrl || "",
    homeServerUrl: profile?.homeBaseUrl?.toString() || remembered?.homeBaseUrl || "",
    username: profile?.username || remembered?.username || "",
    activeEndpoint: profile?.activeEndpoint || "",
    identifiedAlbumCount: library?.albumCount ?? 0,
    totalAlbumCount: library?.totalAlbumCount ?? 0,
  };
}

export function getSavedNavidromeSettings() {
  const saved = loadNavidromeProfile();
  if (!saved) return null;
  return {
    serverUrl: saved.remoteBaseUrl || saved.baseUrl || "",
    homeServerUrl: saved.homeBaseUrl || "",
    username: saved.username || "",
    canRestore: !!(saved.token && saved.salt),
  };
}

export function getNavidromeAlbumInventory() {
  return library?.getAlbumInventory() ?? [];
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
      library.refreshPlaybackUrls();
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
  const attempt = ++connectionAttempt;
  const remoteBaseUrl = normalizeBaseUrl(serverUrl);
  const saved = !userPassword || preserveSavedHomeUrl ? loadNavidromeProfile() : null;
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
  const nextLibrary = createNavidromeLibrary({
    sourceIdentity: `${nextProfile.remoteBaseUrl.href}|${nextProfile.username}`,
    request: (name, params, timeoutMs) => nextClient.request(nextProfile.baseUrl, name, params, timeoutMs),
    streamUrl: (songId) => nextClient.streamUrl(nextProfile.baseUrl, songId),
    rendererStreamUrl: (songId) => isPhoneBrowser() ? "" : nextClient.streamUrl(nextProfile.homeBaseUrl, songId),
    isCurrent: () => connectionAttempt === attempt,
  });

  try {
    const endpoint = await nextClient.selectEndpoint(nextProfile);
    if (connectionAttempt !== attempt) return null;
    nextProfile.baseUrl = endpoint.url;
    nextProfile.activeEndpoint = endpoint.kind;

    await nextLibrary.load();
    if (connectionAttempt !== attempt) return null;
    profile = nextProfile;
    client = nextClient;
    library = nextLibrary;
    navidromeError = "";
    saveNavidromeProfile({
      name: nextProfile.name,
      baseUrl: nextProfile.baseUrl.toString(),
      remoteBaseUrl: nextProfile.remoteBaseUrl.toString(),
      homeBaseUrl: nextProfile.homeBaseUrl?.toString() || "",
      username: nextProfile.username,
      ...login,
    });
    setActiveLibrarySource("navidrome");
    notifyLibraryState();
    return { profile: nextProfile, albumCount: nextLibrary.albumCount, totalAlbumCount: nextLibrary.totalAlbumCount };
  } catch (error) {
    if (connectionAttempt !== attempt) return null;
    navidromeError = error?.message || "Navidrome is not reachable.";
    if (!profile) notifyLibraryState();
    if (reuseSavedLogin && error.subsonicCode === 40) {
      throw new Error("Navidrome rejected the saved login. Re-enter your password.");
    }
    throw error;
  }
}

export async function prepareNavidromeRelease(releaseMbid) {
  return library?.prepareRelease(releaseMbid) ?? null;
}

export function disconnectNavidrome() {
  connectionAttempt += 1;
  resetConnection();
  setActiveLibrarySource("local");
  notifyLibraryState();
}

export function forgetSavedNavidromeLogin() {
  disconnectNavidrome();
  removeNavidromeProfile();
}
