function normalizeQobuzToPlay(url) {
  const s = String(url || "").trim();
  if (!s) return "";
  let u;
  try { u = new URL(s); } catch { return ""; }
  const host = u.hostname.toLowerCase();
  if (host === "play.qobuz.com") return u.toString();
  if (host.endsWith("qobuz.com")) {
    const m = u.pathname.match(/\/album\/[^/]+\/([a-z0-9]+)$/i);
    if (m && m[1]) return `https://play.qobuz.com/album/${m[1]}`;
  }
  return u.toString();
}

function streamingUrl(value, domain) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:" &&
      (host === domain || host.endsWith(`.${domain}`)) ? url.toString() : "";
  } catch {
    return "";
  }
}

export function pickStreamingLinksFromRelease(rel) {
  const rels = Array.isArray(rel?.relations) ? rel.relations : [];

  let spotifyUrl = "";
  let appleMusicUrl = "";
  let tidalUrl = "";
  let qobuzUrl = "";
  let discogsUrl = "";

  for (const r of rels) {
    const tt = r.target_type ?? r["target-type"];
    if (tt !== "url") continue;
    const u = r.url?.resource || r.target?.resource || "";
    const url = String(u || "").trim();
    if (!url) continue;
    if (!spotifyUrl) spotifyUrl = streamingUrl(url, "spotify.com");
    if (!appleMusicUrl) appleMusicUrl = streamingUrl(url, "music.apple.com");
    if (!tidalUrl) tidalUrl = streamingUrl(url, "tidal.com");
    const qobuz = streamingUrl(url, "qobuz.com");
    if (qobuz) {
      if (new URL(qobuz).hostname === "play.qobuz.com") qobuzUrl = qobuz;
      else if (!qobuzUrl) qobuzUrl = qobuz;
    }
    if (!discogsUrl) discogsUrl = streamingUrl(url, "discogs.com");
    if (spotifyUrl && appleMusicUrl && tidalUrl && qobuzUrl && discogsUrl) break;
  }

  qobuzUrl = normalizeQobuzToPlay(qobuzUrl);
  return { spotifyUrl, appleMusicUrl, tidalUrl, qobuzUrl, discogsUrl };
}

export function isDigitalRelease(rel) {
  return Array.isArray(rel?.media) && rel.media.some((medium) => medium?.format === "Digital Media");
}

export function digitalReleasesNewestFirst(versions) {
  return versions.filter(isDigitalRelease).sort((a, b) =>
    String(b.date || "").localeCompare(String(a.date || "")) || String(a.id).localeCompare(String(b.id))
  );
}

export function mergeDigitalStreamingLinks(current, digital, release) {
  const result = { ...current, borrowed: { ...current.borrowed } };
  for (const key of ["spotifyUrl", "appleMusicUrl", "tidalUrl", "qobuzUrl"]) {
    if (digital[key] && !result[key]) {
      result[key] = digital[key];
      result.borrowed[key] = { title: release.title || "(untitled)", date: release.date || "" };
    }
  }
  return result;
}

export function discogsOnlyLinks(links) {
  return { discogsUrl: links.discogsUrl || "" };
}

