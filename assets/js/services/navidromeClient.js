import { isIosSafari, isPhoneBrowser } from "../core/config.js";

const API_VERSION = "1.16.1";
const CLIENT_NAME = "MusicBrainzExplorer";

export class SafariTailscaleConnectionError extends Error {}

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

function isPrivateIpv6Literal(host) {
  if (!host.startsWith("[") || !host.endsWith("]")) return false;
  const address = host.slice(1, -1).toLowerCase();
  return address === "::1" || /^f[cd][0-9a-f]{2}:/i.test(address) || /^fe[89ab][0-9a-f]:/i.test(address);
}

export function normalizeBaseUrl(value) {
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

export function normalizeHomeBaseUrl(value) {
  let text = String(value || "").trim();
  if (!text) return null;
  if (!/^[a-z][a-z\d+.-]*:\/\//i.test(text)) text = `http://${text}`;
  const url = new URL(text);
  const host = url.hostname.toLowerCase();
  const ipv6Local = isPrivateIpv6Literal(host);
  const localHost = isLocalHost(host) || (host.includes(":") ? ipv6Local : !host.includes("."));
  if (!(["http:", "https:"].includes(url.protocol)) || (url.protocol === "http:" && !localHost)) {
    throw new Error("An HTTP home-network address must use a local hostname or private IP address.");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("The home-network URL must not contain credentials or query parameters.");
  }
  url.pathname = url.pathname.replace(/\/+$/, "");
  return url;
}

export function usesUnencryptedHomeEndpoint(value, pageProtocol = globalThis.location?.protocol || "https:") {
  try {
    const url = normalizeHomeBaseUrl(value);
    return !!url && url.protocol === "http:" && pageProtocol !== "https:" &&
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname.toLowerCase());
  } catch {
    return false;
  }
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

function endpoint(name, baseUrl) {
  const base = baseUrl.toString().replace(/\/+$/, "");
  return `${base}/rest/${name}.view`;
}

async function requestAt(baseUrl, name, params, timeoutMs, auth) {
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

async function firstReachableEndpoint(targetProfile, auth) {
  const errors = [];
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

function randomSalt() {
  return crypto.getRandomValues(new Uint8Array(8)).reduce(
    (out, byte) => `${out}${byte.toString(16).padStart(2, "0")}`,
    ""
  );
}

export function createNavidromeLogin(password) {
  const salt = randomSalt();
  return { token: md5(String(password) + salt), salt };
}

export function createNavidromeClient({ username, token, salt }) {
  const auth = { u: username, t: token, s: salt, v: API_VERSION, c: CLIENT_NAME, f: "json" };

  return {
    request(baseUrl, name, params = {}, timeoutMs = 0) {
      return requestAt(baseUrl, name, params, timeoutMs, auth);
    },
    selectEndpoint(profile) {
      return firstReachableEndpoint(profile, auth);
    },
    streamUrl(baseUrl, songId) {
      if (!baseUrl || !token || !salt || !songId) return "";
      const params = new URLSearchParams({ ...auth, id: songId, format: "raw", maxBitRate: "0" });
      return `${endpoint("stream", baseUrl)}?${params}`;
    },
  };
}
