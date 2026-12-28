let renderer = null;
let rendererRestoreState = "system";
let rendererRestoreGeneration = 0;
let rendererRestorePromise = null;
let finishRendererRestore = null;
let discoveredRenderers = [];
const pairingCodes = new Map();
const DEFAULT_BRIDGE_URL = "http://127.0.0.1:9181";
const BRIDGE_URL_KEY = "musicbrainz-explorer.upnp.bridge-url";
const PAIRING_KEY_PREFIX = "musicbrainz-explorer.upnp.pairing:";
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
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname.toLowerCase());
  if (url.protocol === "http:" && !loopback) {
    throw new Error("Use an HTTPS bridge address for remote pairing.");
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

export function getBridgePairingCode(bridgeUrl = getBridgeUrl()) {
  return pairingCodes.get(bridgeUrl) || storageGet(PAIRING_KEY_PREFIX + bridgeUrl) || "";
}

export function forgetBridgePairingCode(bridgeUrl = getBridgeUrl()) {
  const normalized = normalizeBridgeUrl(bridgeUrl);
  pairingCodes.delete(normalized);
  storageRemove(PAIRING_KEY_PREFIX + normalized);
  if (renderer?.bridgeUrl === normalized) renderer = { ...renderer, pairingCode: "" };
  window.dispatchEvent(new CustomEvent("playback-output-change"));
}

function bridgeOptions(options, pairingCode) {
  if (!pairingCode) throw new Error("Enter the Bridge pairing code in Output settings.");
  return {
    ...options,
    redirect: "error",
    headers: { ...options.headers, Authorization: `Bearer ${pairingCode}` },
  };
}

async function checkBridgeResponse(response, action) {
  if (response.status === 401) throw new Error("The Bridge rejected the pairing code. Check Output settings.");
  if (!response.ok) {
    let message = "";
    try { message = String((await response.json())?.error || ""); } catch (error) { /* response may not contain JSON */ }
    message = message.replace(/https?:\/\/\S+/gi, "[address]").trim();
    throw new Error(message || `${action} returned HTTP ${response.status}.`);
  }
}

export async function discoverBridgeRenderers(bridgeUrl = getBridgeUrl(), pairingCode) {
  const normalized = normalizeBridgeUrl(bridgeUrl);
  const code = pairingCode === undefined ? getBridgePairingCode(normalized) : pairingCode.trim();
  if (code && !/^[A-Za-z0-9_-]+$/.test(code)) throw new Error("Enter a valid Bridge pairing code.");
  const options = bridgeOptions({ headers: { Accept: "application/json" } }, code);
  let response;
  try {
    response = await fetch(`${normalized}/renderers`, options);
  } catch (error) {
    if (globalThis.location?.protocol === "https:" && normalized.startsWith("http://")) {
      throw new Error("This browser may block the HTTP bridge from this HTTPS page. Use an HTTPS Bridge URL (for example, Tailscale Serve).");
    }
    throw error;
  }
  await checkBridgeResponse(response, "UPnP Bridge");
  const payload = await response.json();
  if (payload.protocol !== 2) throw new Error("Update the Bridge to use pairing and playback with this version of Explorer.");
  if (pairingCode !== undefined) {
    pairingCodes.set(normalized, code);
    storageSet(PAIRING_KEY_PREFIX + normalized, code);
  }
  discoveredRenderers = Array.isArray(payload.renderers) ? payload.renderers : [];
  if (!discoveredRenderers.length) throw new Error("The bridge found no UPnP renderer.");
  return discoveredRenderers;
}

export function selectBridgeRenderer(found, bridgeUrl = getBridgeUrl(), remember = true) {
  if (!found?.id) throw new Error("The selected renderer has no device identifier.");
  const normalized = normalizeBridgeUrl(bridgeUrl);
  renderer = { ...found, mode: "bridge", bridgeUrl: normalized, pairingCode: getBridgePairingCode(normalized) };
  finishSavedRendererRestore(rendererRestoreGeneration, true);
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
    bridgeOptions(options, target.pairingCode)
  );
  await checkBridgeResponse(response, action);
  return response;
}

function postOptions(body = {}) {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

export function setBridgeQueue(target, items) {
  return bridgeRequest(target, "queue", postOptions({ items }), "Queue");
}

export function setBridgePlayback(target, playing) {
  return bridgeRequest(target, playing ? "play" : "pause", postOptions(), playing ? "Play" : "Pause");
}

export async function getRendererState(target, signal) {
  return (await bridgeRequest(target, "state", { signal }, "Renderer state")).json();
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

export function beginSavedRendererRestore() {
  const generation = ++rendererRestoreGeneration;
  rendererRestoreState = "restoring";
  rendererRestorePromise = new Promise((resolve) => { finishRendererRestore = resolve; });
  return generation;
}

// A null outcome cancels the attempt without forgetting the saved output.
export function finishSavedRendererRestore(generation, success) {
  if (generation !== rendererRestoreGeneration) return;
  rendererRestoreState = success === null ? "system" : success ? "renderer" : "failed";
  const finish = finishRendererRestore;
  finishRendererRestore = null;
  rendererRestorePromise = null;
  finish?.(rendererRestoreState);
}

export async function waitForSavedRendererRestore() {
  const pending = rendererRestorePromise;
  if (pending) await pending;
  return rendererRestoreState;
}

export function getRendererRestoreState() { return rendererRestoreState; }

export function disconnectRenderer() {
  rendererRestoreGeneration += 1;
  rendererRestoreState = "system";
  const finish = finishRendererRestore;
  finishRendererRestore = null;
  rendererRestorePromise = null;
  finish?.("system");
  renderer = null;
  storageRemove(RENDERER_KEY);
  window.dispatchEvent(new CustomEvent("playback-output-change"));
}
