import { artistCreditToText } from "../core/util.js";

const MB_API = "https://musicbrainz.org/ws/2";
const COVER_API = "https://coverartarchive.org";
const MB_REQUEST_INTERVAL_MS = 1100;
const MB_REQUEST_TIMEOUT_MS = 15000;
const MB_RETRY_DELAYS_MS = [1500, 3000];
let nextMbRequestAt = 0;
let mbRequestSlot = Promise.resolve();

function retryAfterMs(value) {
  if (!value) return 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : 0;
}

async function requestJSON(url, musicBrainz, timeoutMs = MB_REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!res.ok) {
      if (musicBrainz && (res.status === 429 || res.status === 503)) {
        nextMbRequestAt = Math.max(nextMbRequestAt,
          performance.now() + retryAfterMs(res.headers?.get?.("Retry-After")));
      }
      throw Object.assign(new Error(`HTTP ${res.status} ${res.statusText}`), { status: res.status });
    }
    return await res.json();
  } catch (error) {
    if (error?.name === "AbortError") throw new Error(musicBrainz ? "MusicBrainz request timed out." : "Cover Art Archive request timed out.");
    throw error;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

export async function fetchJSON(url, isCurrent = () => true) {
  if (!String(url).startsWith(`${MB_API}/`)) return requestJSON(url, false);

  const previous = mbRequestSlot;
  let releaseSlot;
  mbRequestSlot = new Promise((resolve) => { releaseSlot = resolve; });
  await previous;
  try {
    const wait = nextMbRequestAt - performance.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    if (!isCurrent()) return null;
    nextMbRequestAt = performance.now() + MB_REQUEST_INTERVAL_MS;
    return await requestJSON(url, true);
  } finally {
    releaseSlot();
  }
}

async function fetchMbWithRetry(url, isCurrent = () => true) {
  for (let attempt = 0; isCurrent(); attempt += 1) {
    try {
      return await fetchJSON(url, isCurrent);
    } catch (error) {
      if (!isCurrent()) return null;
      const delay = MB_RETRY_DELAYS_MS[attempt];
      if (!delay || (error?.status !== 429 && error?.status !== 503)) throw error;
      // Wait outside the shared queue. The next attempt still observes its spacing and Retry-After.
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  return null;
}

async function withCache(map, key, loader) {
  if (!key) return null;
  if (map.has(key)) return map.get(key);

  const request = Promise.resolve().then(loader);
  map.set(key, request);
  try {
    return await request;
  } catch (error) {
    if (map.get(key) === request) map.delete(key);
    throw error;
  }
}

const recordingCache = new Map();
export async function loadRecording(recId) {
  return withCache(recordingCache, recId, async () =>
    fetchMbWithRetry(
      `${MB_API}/recording/${recId}?fmt=json&inc=` +
      `artist-credits+artist-rels+work-rels+place-rels+recording-rels+url-rels`
    )
  );
}

const workCache = new Map();
export async function loadWork(workId) {
  return withCache(workCache, workId, async () =>
    fetchMbWithRetry(`${MB_API}/work/${workId}?fmt=json&inc=artist-rels+work-rels`)
  );
}

function coverImageUrl(value) {
  if (typeof value !== "string") return "";
  const candidate = value.trim();
  if (!/^(?:https?:)?\/\//i.test(candidate)) return "";
  try {
    const url = new URL(candidate.startsWith("//") ? `https:${candidate}` : candidate);
    if (url.username || url.password) return "";
    url.protocol = "https:";
    return url.href;
  } catch {
    return "";
  }
}

function firstCoverImageUrl(...variants) {
  for (const variant of variants) {
    const url = coverImageUrl(variant);
    if (url) return url;
  }
  return "";
}

export async function loadReleaseCoverGallery(mbid, timeoutMs = 15000) {
  let covers = [];
  let coverStatus = { state: "unavailable", error: "" };
  try {
    const ca = await requestJSON(`${COVER_API}/release/${mbid}`, false, timeoutMs);
    const images = Array.isArray(ca?.images) ? ca.images : [];
    covers = images
      .map((image, index) => {
        if (!image || typeof image !== "object") return null;
        const sizes = image.thumbnails;
        const full = firstCoverImageUrl(image.image, sizes?.[1200]);
        const large = firstCoverImageUrl(sizes?.[500], sizes?.large) || full;
        const thumb = firstCoverImageUrl(sizes?.[250], sizes?.small, sizes?.[120]) || large;
        if (!full && !large && !thumb) return null;

        const parts = [];
        if (image.front) parts.push("front");
        if (image.back) parts.push("back");
        const alt = parts.length ? `Cover (${parts.join(", ")})` : `Cover ${index + 1}`;

        return {
          full,
          large,
          thumb,
          front: !!image.front,
          back: !!image.back,
          types: Array.isArray(image.types) ? image.types.filter((type) => typeof type === "string") : [],
          comment: typeof image.comment === "string" ? image.comment.trim() : "",
          alt,
        };
      })
      .filter(Boolean);
    coverStatus = covers.length ? { state: "loaded", error: "" } : { state: "unavailable", error: "" };
  } catch (error) {
    coverStatus = error?.status === 404
      ? { state: "unavailable", error: "" }
      : { state: "error", error: String(error?.message || "Cover Art Archive unavailable") };
    covers = [];
  }

  const front = covers.find((c) => c.front) || covers[0] || null;
  return { covers, front, coverStatus };
}

export async function loadRelease(mbid, isCurrent = () => true) {
  const relUrl =
    `${MB_API}/release/${mbid}` +
    `?fmt=json&inc=recordings+artists+labels+release-groups+artist-credits+recording-rels+work-rels+annotation+release-rels+artist-rels+label-rels+url-rels` +
    `+place-rels+area-rels+event-rels+series-rels` +
    `+recording-level-rels+work-level-rels`;

  const rel = await fetchMbWithRetry(relUrl, isCurrent);
  if (!isCurrent()) return null;
  const recordingRelationsPromise = hydrateLargeReleaseRelations(rel, mbid, isCurrent);
  const { covers, front, coverStatus } = await loadReleaseCoverGallery(mbid);
  const cover = front ? (front.large || front.full || front.thumb) : null;

  return { rel, requestedMbid: mbid, cover, covers, coverStatus, recordingRelationsPromise };
}

function hydrateLargeReleaseRelations(rel, releaseId, isCurrent) {
  const media = Array.isArray(rel?.media) ? rel.media : [];
  const tracks = media.flatMap((medium) => Array.isArray(medium?.tracks) ? medium.tracks : []);
  const recordingCount = tracks.length;
  const missingTracks = tracks.filter((track) => track?.recording && !Object.hasOwn(track.recording, "relations"));
  if (recordingCount <= 500 || !missingTracks.length) return null;

  rel.recordingRelationsStatus = { state: "loading", error: "" };
  const missingIds = new Set(missingTracks.map((track) => track.recording.id).filter(Boolean));
  const tracksById = new Map();
  for (const track of missingTracks) {
    if (!track.recording.id) continue;
    if (!tracksById.has(track.recording.id)) tracksById.set(track.recording.id, []);
    tracksById.get(track.recording.id).push(track);
  }
  return (async () => {
    let offset = 0;
    let total = NaN;
    try {
      while (isCurrent()) {
        const data = await fetchMbWithRetry(
          `${MB_API}/recording?release=${releaseId}&fmt=json&limit=100&offset=${offset}` +
          `&inc=artist-credits+artist-rels+work-rels+place-rels+area-rels+event-rels+recording-rels+url-rels+work-level-rels`,
          isCurrent
        );
        if (!data) throw new Error("Request was cancelled before recording credits loaded.");
        const page = Array.isArray(data.recordings) ? data.recordings : [];
        const pageTotal = Number(data["recording-count"]);
        if (Number.isFinite(pageTotal)) total = pageTotal;
        for (const recording of page) {
          const matchingTracks = tracksById.get(recording?.id);
          if (!matchingTracks) continue;
          for (const track of matchingTracks) Object.assign(track.recording, recording);
          missingIds.delete(recording.id);
        }
        if (!page.length) break;
        offset += page.length;
        if ((Number.isFinite(total) && offset >= total) || (!Number.isFinite(total) && page.length < 100)) break;
      }

      if (missingIds.size) throw new Error(`${missingIds.size} recording credit sets were not returned.`);
      rel.recordingRelationsStatus = { state: "complete", error: "" };
    } catch (error) {
      rel.recordingRelationsStatus = {
        state: "incomplete",
        error: error?.message || String(error),
      };
    }
    return rel.recordingRelationsStatus;
  })();
}

/* ---------- Search endpoint ---------- */

function firstReleaseDateLike(hit) {
  const d = String(hit?.date || "").trim();
  return d || "";
}

function summarizeSearchHit(hit) {
  const mbid = hit?.id || "";
  const titleRaw = String(hit?.title || "").trim();

  const ac = hit?.["artist-credit"];
  const artist = artistCreditToText(ac);

  const date = firstReleaseDateLike(hit);
  const year = date ? String(date).slice(0, 4) : "";

  const format = String(hit?.media?.[0]?.format || hit?.packaging || "").trim();
  const country = String(hit?.country || "").trim();
  const label = String(hit?.["label-info"]?.[0]?.label?.name || "").trim();

  const head = `${artist || "Various Artists"} — ${titleRaw}`.trim();

  const parts = [];
  if (year) parts.push(year);
  if (country) parts.push(country);
  if (label) parts.push(label);
  if (format) parts.push(format);

  return { mbid, title: head, sub: parts.join(" · ") };
}

export function buildReleaseSearchQuery(input) {
  const q0 = String(input || "").trim();
  if (!q0) return "";

  const esc = (s) => String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const tok = (t) => `"${esc(t)}"`;

  // With a comma, every supplied field has to match.
  const commaIdx = q0.indexOf(",");
  if (commaIdx !== -1) {
    const fieldQuery = (field, text) => {
      const words = text.trim().split(/\s+/).filter(Boolean);
      if (!words.length) return "";
      const phrase = `${field}:${tok(words.join(" "))}`;
      if (words.length === 1) return phrase;
      const allWords = words.map((word) => `${field}:${tok(word)}`).join(" AND ");
      return `(${phrase}^4 OR (${allWords}))`;
    };
    const artist = fieldQuery("artist", q0.slice(0, commaIdx));
    const release = fieldQuery("release", q0.slice(commaIdx + 1));
    return [artist, release].filter(Boolean).join(" AND ");
  }

  // spotlight mode
  const rawTokens = q0.split(/\s+/).map(t => t.trim()).filter(Boolean);
  if (!rawTokens.length) return "";

  const tokens = rawTokens.map(tok);

  if (tokens.length === 1) {
    const t = tokens[0];
    return `(release:${t} OR artist:${t})`;
  }

  const phrase = `"${esc(rawTokens.join(" "))}"`;

  if (tokens.length === 2) {
    const [t1, t2] = tokens;
    return `(
      artist:${phrase}^18
      OR (artist:${t1} AND artist:${t2})^12
      OR release:${phrase}^6
      OR (release:${t1} AND release:${t2})^4
      OR ((artist:${t1} OR release:${t1}) AND (artist:${t2} OR release:${t2}))^2
    )`.replace(/\s+/g, " ").trim();
  }

  const broad = tokens.map(t => `(artist:${t} OR release:${t})`).join(" AND ");
  const phraseArtist = `artist:${phrase}^10`;
  const phraseRelease = `release:${phrase}^6`;

  const last = tokens[tokens.length - 1];
  const firstPart = tokens.slice(0, -1);
  const artistPart = firstPart.map(t => `artist:${t}`).join(" AND ");
  const structured = artistPart ? `(${artistPart} AND release:${last})^4` : "";

  return `(
    (${broad})^1
    OR ${phraseArtist}
    OR ${phraseRelease}
    ${structured ? `OR ${structured}` : ""}
  )`.replace(/\s+/g, " ").trim();
}

const releaseSearchCache = new Map();
const RELEASE_SEARCH_CACHE_LIMIT = 20;

export async function searchReleases(q, limit, isCurrent = () => true) {
  const query = buildReleaseSearchQuery(q);
  if (!query) return [];

  const url =
    `${MB_API}/release/?fmt=json&limit=${encodeURIComponent(
      String(limit)
    )}&query=${encodeURIComponent(query)}`;

  if (!isCurrent()) return [];
  const cachedRequest = releaseSearchCache.get(url);
  if (cachedRequest) {
    if (cachedRequest.pending) cachedRequest.consumers.add(isCurrent);
    return cachedRequest.request.then((hits) => isCurrent() ? hits : []);
  }

  const entry = { consumers: new Set([isCurrent]), pending: true, request: null };
  const request = fetchJSON(url, () => [...entry.consumers].some((current) => current())).then((data) => {
    entry.pending = false;
    entry.consumers.clear();
    const hits = Array.isArray(data?.releases) ? data.releases : [];
    return hits
      .map(summarizeSearchHit)
      .filter((x) => x.mbid && x.title)
      .slice(0, limit);
  }, (error) => {
    entry.pending = false;
    entry.consumers.clear();
    throw error;
  });
  entry.request = request;
  releaseSearchCache.set(url, entry);
  if (releaseSearchCache.size > RELEASE_SEARCH_CACHE_LIMIT) {
    releaseSearchCache.delete(releaseSearchCache.keys().next().value);
  }

  try {
    const hits = await request;
    return isCurrent() ? hits : [];
  } catch (error) {
    if (releaseSearchCache.get(url) === entry) releaseSearchCache.delete(url);
    throw error;
  }
}

// ------------------------------------------------------------
// Artist
// ------------------------------------------------------------

export function loadArtist(artistId, isCurrent = () => true) {
  return fetchMbWithRetry(`${MB_API}/artist/${artistId}?fmt=json&inc=url-rels`, isCurrent);
}

export async function loadArtistReleaseGroupsPage(artistId, offset = 0, isCurrent = () => true) {
  if (!artistId) return { groups: [], nextOffset: 0, hasMore: false, total: 0 };
  const data = await fetchMbWithRetry(
    `${MB_API}/release-group?artist=${artistId}&fmt=json&limit=100&offset=${offset}`,
    isCurrent
  );
  if (!data) return null;
  const groups = Array.isArray(data["release-groups"]) ? data["release-groups"] : [];
  const total = Number(data["release-group-count"]);
  const nextOffset = offset + groups.length;
  return {
    groups,
    nextOffset,
    hasMore: groups.length > 0 && (Number.isFinite(total) ? nextOffset < total : groups.length === 100),
    total: Number.isFinite(total) ? total : nextOffset,
  };
}

export async function loadArtistReleases(artistId, isCurrent = () => true) {
  if (!artistId) return [];
  return loadReleasePages(
    (offset) => `${MB_API}/release?artist=${artistId}&fmt=json&inc=release-groups&limit=100&offset=${offset}`,
    isCurrent,
    { maxItems: 1000 }
  );
}

// ------------------------------------------------------------
// Wikipedia (via Wikidata)
// ------------------------------------------------------------

const wikiCache = new Map();
function wikidataEntityId(value) {
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
        url.port || !["www.wikidata.org", "wikidata.org"].includes(url.hostname)) return null;
    return url.pathname.match(/^\/(?:wiki|entity)\/(Q[1-9][0-9]*)\/?$/)?.[1] || null;
  } catch {
    return null;
  }
}

export async function fetchWikipediaSummary(wikidataUrl) {
  const qid = wikidataEntityId(wikidataUrl);
  if (!qid) return null;
  if (wikiCache.has(qid)) return wikiCache.get(qid);

  // Step 1: Wikidata entity → English Wikipedia title
  const wdData = await fetchJSON(
    `https://www.wikidata.org/wiki/Special:EntityData/${qid}.json`
  );

  const title = wdData?.entities?.[qid]?.sitelinks?.enwiki?.title;
  if (typeof title !== "string" || !title.trim()) return null;

  // Step 2: Wikipedia summary API
  const encoded = encodeURIComponent(title.replaceAll(" ", "_"));
  const summary = await fetchJSON(
    `https://en.wikipedia.org/api/rest_v1/page/summary/${encoded}`
  );

  const result = {
    title,
    extract: typeof summary?.extract === "string" ? summary.extract : "",
    url: `https://en.wikipedia.org/wiki/${encoded}`,
  };

  wikiCache.set(qid, result);
  return result;
}

const releaseVersionsCache = new Map();
export async function loadReleaseVersions(rgId, isCurrent) {
  if (!rgId) return [];
  const pageUrl = (offset) => `${MB_API}/release?release-group=${rgId}&fmt=json&inc=labels+media&limit=100&offset=${offset}`;
  if (!isCurrent) return withCache(releaseVersionsCache, rgId, () => loadReleasePages(pageUrl));

  const cached = releaseVersionsCache.get(rgId);
  if (cached) {
    const releases = await cached;
    if (releases.complete || !isCurrent()) return releases;
  }
  const releases = await loadReleasePages(pageUrl, isCurrent);
  if (isCurrent() && releases.complete) releaseVersionsCache.set(rgId, Promise.resolve(releases));
  return releases;
}

export function loadReleaseUrlRelations(releaseId, isCurrent = () => true) {
  return fetchMbWithRetry(`${MB_API}/release/${releaseId}?fmt=json&inc=url-rels`, isCurrent);
}

export async function loadAllReleaseVersions(rgId, isCurrent = () => true) {
  if (!rgId) return [];
  return loadReleasePages(
    (offset) => `${MB_API}/release?release-group=${rgId}&fmt=json&inc=media&limit=100&offset=${offset}`,
    isCurrent
  );
}

async function loadReleasePages(urlForOffset, isCurrent = () => true, { maxItems = Infinity } = {}) {
  const releases = [];
  let offset = 0;
  let total = NaN;
  let error = "";
  let complete = true;

  while (isCurrent() && releases.length < maxItems) {
    let data;
    try {
      data = await fetchMbWithRetry(urlForOffset(offset), isCurrent);
    } catch (requestError) {
      if (!releases.length) throw requestError;
      error = requestError?.message || String(requestError);
      complete = false;
      break;
    }
    if (!data) {
      complete = false;
      error = "Request was cancelled before all release pages loaded.";
      break;
    }

    const page = Array.isArray(data.releases) ? data.releases : [];
    const pageTotal = Number(data["release-count"]);
    if (Number.isFinite(pageTotal)) total = pageTotal;
    releases.push(...page);
    if (Number.isFinite(total) && releases.length >= total) break;
    if (!page.length) {
      if (Number.isFinite(total) && releases.length < total) {
        complete = false;
        error = "MusicBrainz returned an empty page before the release count was reached.";
      }
      break;
    }
    offset += page.length;
    if (!Number.isFinite(total) && page.length < 100) break;
  }

  if (releases.length >= maxItems && Number.isFinite(total) && releases.length < total) {
    complete = false;
    error = "The 1,000 release availability limit was reached.";
  }
  Object.defineProperties(releases, {
    complete: { value: complete, configurable: true },
    total: { value: Number.isFinite(total) ? total : releases.length, configurable: true },
    error: { value: error, configurable: true },
  });
  return releases;
}
