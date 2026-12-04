let renderer = null;
let discoveredRenderers = [];
const DEFAULT_BRIDGE_URL = "http://127.0.0.1:9181";
const BRIDGE_URL_KEY = "musicbrainz-explorer.upnp.bridge-url";
const RENDERER_KEY = "musicbrainz-explorer.upnp.renderer";

function storageGet(key) {
  try { return localStorage.getItem(key); } catch (error) { return null; }
}

function storageSet(key, value) {
  try { localStorage.setItem(key, value); } catch (error) { /* storage may be unavailable */ }
}

function storageRemove(key) {
  try { localStorage.removeItem(key); } catch (error) { /* storage may be unavailable */ }
}

export function normalizeBridgeUrl(value) {
  const text = String(value || "").trim() || DEFAULT_BRIDGE_URL;
  const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  if (!["http:", "https:"].includes(url.protocol) || !url.hostname || url.username || url.password || url.search || url.hash) {
    throw new Error("Enter a complete HTTP(S) bridge address without credentials or query parameters.");
  }
  const loopback = ["localhost", "127.0.0.1", "::1"].includes(url.hostname.toLowerCase());
  if (url.protocol === "http:" && !loopback && globalThis.location?.protocol === "https:") {
    throw new Error("This HTTPS page needs an HTTPS bridge address. Use Tailscale Serve for an Umbrel bridge.");
  }
  url.pathname = url.pathname.replace(/\/+$/, "");
  return url.toString().replace(/\/$/, "");
}

export function getBridgeUrl() {
  try { return normalizeBridgeUrl(storageGet(BRIDGE_URL_KEY) || DEFAULT_BRIDGE_URL); }
  catch (error) { return DEFAULT_BRIDGE_URL; }
}

export function setBridgeUrl(value) {
  const next = normalizeBridgeUrl(value);
  if (next !== getBridgeUrl()) {
    renderer = null;
    storageRemove(RENDERER_KEY);
    window.dispatchEvent(new CustomEvent("playback-output-change"));
  }
  storageSet(BRIDGE_URL_KEY, next);
  return next;
}

export function getSavedRendererPreference() {
  try {
    const saved = JSON.parse(storageGet(RENDERER_KEY) || "null");
    return saved?.id && saved?.bridgeUrl ? saved : null;
  } catch (error) { return null; }
}

export async function loadBridgeRenderer(bridgeUrl = getBridgeUrl()) {
  const renderers = await discoverBridgeRenderers(bridgeUrl);
  return selectBridgeRenderer(renderers[0], bridgeUrl);
}

export async function discoverBridgeRenderers(bridgeUrl = getBridgeUrl()) {
  const normalized = normalizeBridgeUrl(bridgeUrl);
  let response;
  try {
    response = await fetch(`${normalized}/renderers`, {
      headers: { Accept: "application/json" },
    });
  } catch (error) {
    if (globalThis.location?.protocol === "https:" && normalized.startsWith("http://")) {
      throw new Error("This browser may block the HTTP bridge from this HTTPS page. Use an HTTPS Bridge URL (for example, Tailscale Serve).");
    }
    throw error;
  }
  if (!response.ok) throw new Error(`UPnP bridge returned HTTP ${response.status}.`);
  const payload = await response.json();
  discoveredRenderers = Array.isArray(payload.renderers) ? payload.renderers : [];
  if (!discoveredRenderers.length) throw new Error("The bridge found no UPnP renderer.");
  return discoveredRenderers;
}

export function selectBridgeRenderer(found, bridgeUrl = getBridgeUrl(), remember = true) {
  if (!found?.id) throw new Error("The selected renderer has no device identifier.");
  const normalized = normalizeBridgeUrl(bridgeUrl);
  renderer = { ...found, mode: "bridge", bridgeUrl: normalized };
  if (remember) {
    storageSet(BRIDGE_URL_KEY, normalized);
    storageSet(RENDERER_KEY, JSON.stringify({
      bridgeUrl: normalized,
      id: String(found.id),
      friendlyName: found.friendlyName || found.name || "UPnP renderer",
    }));
  }
  window.dispatchEvent(new CustomEvent("playback-output-change"));
  return renderer;
}

export async function restoreSavedRenderer() {
  const saved = getSavedRendererPreference();
  if (!saved) return null;
  const renderers = await discoverBridgeRenderers(saved.bridgeUrl);
  const found = renderers.find((candidate) => String(candidate.id) === String(saved.id));
  if (!found) throw new Error(`${saved.friendlyName || "The saved renderer"} was not found.`);
  return selectBridgeRenderer(found, saved.bridgeUrl, false);
}

async function bridgeRequest(target, path, options = {}, action = "Bridge request") {
  if (target?.mode !== "bridge") throw new Error("No UPnP renderer is connected.");
  const response = await fetch(
    `${target.bridgeUrl}/renderers/${encodeURIComponent(target.id)}/${path}`,
    options
  );
  if (!response.ok) throw new Error(`${action} returned HTTP ${response.status}.`);
  return response;
}

function postOptions(body = {}) {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

export async function callRenderer(action) {
  const actions = { Play: "play", Pause: "pause", Stop: "stop", Next: "next", Previous: "previous" };
  const bridgeAction = actions[action];
  if (!bridgeAction) throw new Error(`${action} is not supported by the bridge yet.`);
  return (await bridgeRequest(renderer, bridgeAction, postOptions(), action)).json();
}

function escapeXml(value) {
  return String(value || "").replace(/[<>&'\"]/g, (character) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" }[character]));
}

export function didlMetadata({ id, title, artist, album, mime = "audio/flac", duration = "" }, uri) {
  return `<?xml version="1.0" encoding="UTF-8"?><DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/"><item id="${escapeXml(id)}" parentID="0" restricted="1"><dc:title>${escapeXml(title)}</dc:title><upnp:artist>${escapeXml(artist)}</upnp:artist><upnp:album>${escapeXml(album)}</upnp:album><upnp:class>object.item.audioItem.musicTrack</upnp:class><res protocolInfo="http-get:*:${escapeXml(mime)}:*"${duration ? ` duration="${escapeXml(duration)}"` : ""}>${escapeXml(uri)}</res></item></DIDL-Lite>`;
}

export async function setCurrentAndNext(current, next, items = null) {
  return (await bridgeRequest(renderer, "queue",
    postOptions({ current, next, ...(items ? { items } : {}) }), "Queue")).json();
}

export async function setNext(next) {
  return (await bridgeRequest(renderer, "nexturi", postOptions({ next }), "Next queue")).json();
}

export async function playRenderer() {
  await callRenderer("Play");
}

export async function getRendererState() {
  return (await bridgeRequest(renderer, "state", {}, "Renderer state")).json();
}

export async function getRendererVolume(target) {
  if (target?.mode !== "bridge" || !target.renderingControlUrl) {
    throw new Error("This UPnP renderer has no volume control.");
  }
  return (await bridgeRequest(target, "volume", {}, "Volume")).json();
}

export async function setRendererVolume(target, volume) {
  if (target?.mode !== "bridge" || !target.renderingControlUrl) {
    throw new Error("This UPnP renderer has no volume control.");
  }
  return (await bridgeRequest(target, "volume", postOptions({ volume }), "Volume change")).json();
}

export async function stopBridgeRenderer(target) {
  if (target?.mode !== "bridge") return;
  await bridgeRequest(target, "stop", postOptions(), "Stop");
}

export function seekBridgeRenderer(target, seconds) {
  return bridgeRequest(target, "seek", postOptions({ seconds }), "Seek");
}

export function getRenderer() { return renderer; }

export function disconnectRenderer() {
  renderer = null;
  storageRemove(RENDERER_KEY);
  window.dispatchEvent(new CustomEvent("playback-output-change"));
}
