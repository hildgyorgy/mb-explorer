// features/artistPanel.js
// Inline artist panel — opens between track row and credits when an artist name is clicked.

import {
  fetchWikipediaSummary,
  loadArtist,
  loadArtistReleaseGroupsPage,
  loadArtistReleases,
} from "../services/api.js";
import { escHtml, escAttr } from "../core/util.js";
import { mbEntityUrl } from "../core/mbLinks.js";
import { getActiveLibrarySource, onLibrarySourceChange } from "../core/librarySource.js";
import { isLocalReleasePlayable } from "../services/localLibrary.js";
import {
  getNavidromeAlbum,
  isNavidromeConnected,
  isNavidromeReleasePlayable,
  prepareNavidromeRelease,
} from "../services/navidrome.js";

let currentArtistId = null;
let currentAnchorEl = null;
let outsideClickHandler = null;
let escapeHandler = null;
let currentDiscographyReleases = [];
let availabilityRefreshBound = false;

// ------------------------------------------------------------
// Public API
// ------------------------------------------------------------

/**
 * @param {string} artistId - MusicBrainz artist MBID
 * @param {HTMLElement} anchorEl - the .details-inner element to inject into
 * @param {(groupMbid: string, releaseMbid: string) => void} onLoadRelease - callback when user picks a release group
 */
export async function openArtistPanel(artistId, anchorEl, onLoadRelease, opener) {
  if (!artistId || !anchorEl) return;

  if (currentArtistId === artistId && currentAnchorEl === anchorEl) return;

  closeArtistPanel();

  currentArtistId = artistId;
  currentAnchorEl = anchorEl;
  currentDiscographyReleases = [];
  bindAvailabilityRefreshOnce();

  const panel = createPanelShell();
  panel.tabIndex = -1;
  anchorEl.insertBefore(panel, anchorEl.firstChild);
  const isCurrent = () => panel.isConnected && currentArtistId === artistId && currentAnchorEl === anchorEl;

  panel.focus({ preventScroll: true });
  bindPanelDismissal(panel, opener);

  const wikiSlot = panel.querySelector(".ap-wiki-slot");
  let groups = [];
  let offset = 0;
  let total = 0;
  let hasMore = true;
  let loading = false;
  let error = null;

  const render = () => renderDiscographyState(panel, groups, { loading, error, total, hasMore }, onLoadRelease, loadMore);

  async function loadArtistDetails() {
    try {
      const artist = await loadArtist(artistId, isCurrent);
      if (!isCurrent() || !artist) return;
      renderArtistHeader(panel, artist);
      wikiSlot.innerHTML = "";
      const wikidataUrl = findWikidataUrl(artist);
      if (wikidataUrl) fetchWikipediaSummary(wikidataUrl).then((wiki) => {
        if (isCurrent()) wikiSlot.innerHTML = buildWikiHtml(wiki);
      }).catch(() => {});
    } catch (caught) {
      if (!isCurrent()) return;
      console.warn("Could not load artist details:", caught);
      panel.querySelector(".ap-name").textContent = "Artist unavailable";
      wikiSlot.innerHTML = `<div class="ap-disco-status">
        <span class="muted" role="status">Could not load artist details.</span>
        <button type="button" class="request-retry">Try again</button></div>`;
      wikiSlot.querySelector(".request-retry").addEventListener("click", () => {
        wikiSlot.innerHTML = '<div class="muted ap-disco-status" role="status">Loading artist details…</div>';
        void loadArtistDetails();
      }, { once: true });
    }
  }

  async function loadMore() {
    if (!isCurrent() || loading || (!hasMore && !error)) return;
    loading = true;
    error = null;
    render();
    try {
      const page = await loadArtistReleaseGroupsPage(artistId, offset, isCurrent);
      if (!isCurrent() || !page) return;
      groups = groups.concat(page.groups);
      offset = page.nextOffset;
      total = page.total;
      hasMore = page.hasMore;
    } catch (caught) {
      if (!isCurrent()) return;
      error = caught;
      console.warn("Could not load artist discography page:", caught);
    } finally {
      loading = false;
      if (isCurrent()) render();
    }
    if (isCurrent() && !error && hasMore) void loadMore();
    else if (isCurrent() && !error) loadArtistReleaseAvailability(artistId, panel, isCurrent);
  }

  await Promise.all([loadArtistDetails(), loadMore()]);
}

export function closeArtistPanel() {
  if (outsideClickHandler) {
    document.removeEventListener("click", outsideClickHandler);
    outsideClickHandler = null;
  }

  if (escapeHandler) {
    document.removeEventListener("keydown", escapeHandler);
    escapeHandler = null;
  }

  if (currentAnchorEl) {
    const existing = currentAnchorEl.querySelector(".artist-panel");
    existing?.remove();
  }

  currentArtistId = null;
  currentAnchorEl = null;
  currentDiscographyReleases = [];
}

// ------------------------------------------------------------
// Panel shell
// ------------------------------------------------------------

function createPanelShell() {
  const panel = document.createElement("div");
  panel.className = "artist-panel";
  panel.innerHTML = `
    <div class="ap-header">
      <span class="ap-name muted">Loading…</span>
      <button class="ap-close" type="button" aria-label="Close artist panel">✕</button>
    </div>
    <div class="ap-body">
      <div class="ap-wiki-slot"></div>
      <div class="ap-discography-slot"></div>
    </div>
  `;

  bindCloseButton(panel);
  return panel;
}

// ------------------------------------------------------------
// Render full panel content
// ------------------------------------------------------------

function renderArtistHeader(panel, artist) {
  const name = escHtml(artist?.name || "(unknown)");
  const years = buildLifeSpanYears(artist);
  const mbUrl = mbEntityUrl("artist", artist?.id);

  panel.querySelector(".ap-header").innerHTML = `
    <span class="ap-name">
      <span class="ap-name-text">${name}${years ? ` <span class="ap-years">(${years})</span>` : ""}</span>
    </span>
    ${mbUrl ? `<a href="${escAttr(mbUrl)}" target="_blank" rel="noreferrer noopener" class="ap-mb-btn pill">
      MusicBrainz
    </a>` : ""}
    <button class="ap-close" type="button" aria-label="Close artist panel">✕</button>
  `;

  bindCloseButton(panel);
}

function renderDiscographyState(panel, groups, { loading, error, total, hasMore }, onLoadRelease, onRetry) {
  const slot = panel.querySelector(".ap-discography-slot");
  if (!slot) return;
  const previousScroll = slot.querySelector(".ap-disco-scroll")?.scrollTop || 0;
  const count = groups.length;
  const notice = error
    ? `${count ? `Only ${count.toLocaleString()} of ${total.toLocaleString()} release groups loaded.` : "Discography temporarily unavailable."}`
    : loading ? `Loading discography… ${count.toLocaleString()} loaded.` : "";
  slot.innerHTML = `${buildDiscographyHtml(groups)}
    ${notice ? `<div class="muted ap-disco-status" role="status">${notice}${error ? ' <button class="ap-disco-retry" type="button">Retry</button>' : ""}</div>` : ""}`;
  if (!loading && !error && hasMore) slot.insertAdjacentHTML("beforeend", '<div class="muted ap-disco-status" role="status">Loading more discography…</div>');
  const scroll = slot.querySelector(".ap-disco-scroll");
  if (scroll) scroll.scrollTop = previousScroll;

  bindDiscographyRows(panel, onLoadRelease);
  slot.querySelector(".ap-disco-retry")?.addEventListener("click", onRetry);
  applyDiscographyAvailability(panel);
}

function loadArtistReleaseAvailability(artistId, panel, isCurrent) {
  if (!panel.querySelector(".ap-discography")) return;
  loadArtistReleases(artistId, isCurrent).then((releases) => {
    if (!panel.isConnected || !isCurrent()) return;
    currentDiscographyReleases = releases;
    refreshDiscographyAvailability(panel);
    setReleaseAvailabilityNotice(panel, releases.complete === false
      ? `Playback availability may be incomplete (${releases.length.toLocaleString()} of ${Number(releases.total || 0).toLocaleString()} releases loaded).`
      : "", () => loadArtistReleaseAvailability(artistId, panel, isCurrent));
  }).catch((error) => {
    if (isCurrent()) {
      console.warn("Could not load release versions for the artist discography:", error);
      setReleaseAvailabilityNotice(panel, "Playback availability could not be fully loaded.",
        () => loadArtistReleaseAvailability(artistId, panel, isCurrent));
    }
  });
}

function setReleaseAvailabilityNotice(panel, message, onRetry) {
  const slot = panel.querySelector(".ap-discography-slot");
  if (!slot) return;
  let notice = slot.querySelector(".ap-release-availability-status");
  if (!message) { notice?.remove(); return; }
  if (!notice) {
    notice = document.createElement("div");
    notice.className = "muted ap-release-availability-status";
    notice.setAttribute("role", "status");
    slot.append(notice);
  }
  notice.replaceChildren(document.createTextNode(message + " "));
  const retry = document.createElement("button");
  retry.className = "ap-disco-retry";
  retry.type = "button";
  retry.textContent = "Retry";
  retry.addEventListener("click", onRetry, { once: true });
  notice.append(retry);
}

// ------------------------------------------------------------
// Life span years: "1935–2002", "1943–", "–2030"
// ------------------------------------------------------------

function buildLifeSpanYears(artist) {
  const year = (date) => typeof date === "string" ? date.match(/^([0-9]{4})(?:-|$)/)?.[1] || "" : "";
  const begin = year(artist?.["life-span"]?.begin);
  const end = year(artist?.["life-span"]?.end);
  return begin || end ? `${begin}–${end}` : "";
}

// ------------------------------------------------------------
// Wikipedia block
// ------------------------------------------------------------

function buildWikiHtml(wiki) {
  if (!wiki?.extract) return "";

  const MAX = 200;
  const text = wiki.extract.replace(/\[\d+\]/g, "").replace(/\s+/g, " ").trim();
  const shortened = text.length > MAX
    ? text.slice(0, MAX).trim() + "…"
    : text;

  return `
    <div class="ap-section ap-section--wiki">
      <div class="ap-wiki-text">
        ${escHtml(shortened)}
        <a href="${escAttr(wiki.url)}" target="_blank" rel="noreferrer noopener"
           class="ap-wiki-link"> Read more on Wikipedia</a>
      </div>
    </div>
  `;
}

// ------------------------------------------------------------
// Discography block
// ------------------------------------------------------------

function buildDiscographyHtml(releaseGroups) {
  if (!releaseGroups?.length) return "";

  const groups = groupReleaseGroups(releaseGroups);
  const content =
    renderDiscographySection("Albums", groups.album) +
    renderDiscographySection("Live", groups.live) +
    renderDiscographySection("EPs", groups.ep) +
    renderDiscographySection("Other", groups.other);

  if (!content) return "";

  return `
    <div class="ap-section ap-discography">
      <div class="ap-section-label">DISCOGRAPHY</div>
      <div class="ap-disco-scroll">
        ${content}
      </div>
    </div>
  `;
}

function groupReleaseGroups(releaseGroups) {
  const groups = {
    album: [],
    live: [],
    ep: [],
    other: [],
  };

  releaseGroups.forEach((rg) => {
    const type = String(rg["primary-type"] || "").toLowerCase();
    const secondary = Array.isArray(rg["secondary-types"])
      ? rg["secondary-types"].map((t) => String(t).toLowerCase())
      : [];

    if (secondary.includes("live")) {
      groups.live.push(rg);
    } else if (type === "album") {
      groups.album.push(rg);
    } else if (type === "ep") {
      groups.ep.push(rg);
    } else {
      groups.other.push(rg);
    }
  });

  Object.values(groups).forEach((items) => items.sort(sortReleaseGroupsByDate));
  return groups;
}

function sortReleaseGroupsByDate(a, b) {
  const da = a?.["first-release-date"] || "9999";
  const db = b?.["first-release-date"] || "9999";
  return da.localeCompare(db);
}

function renderDiscographySection(label, items) {
  if (!items?.length) return "";

  const rows = items.map(renderDiscographyRow).join("");

  return `
    <div class="ap-disco-subsection">
      <div class="ap-disco-subhead">${escHtml(label)}</div>
      ${rows}
    </div>
  `;
}

function renderDiscographyRow(rg) {
  const year = String(rg?.["first-release-date"] || "").slice(0, 4);
  const title = escHtml(rg?.title || "(untitled)");
  const rgId = escAttr(rg?.id || "");

  return `
    <div class="ap-disco-row" data-rg-id="${rgId}">
      <span class="ap-disco-year muted">${escHtml(year)}</span>
      <span class="ap-disco-title">${title}</span>
      <span class="ap-disco-playable" role="img" title="A version is playable from your library" aria-label="A version is playable from your library" hidden>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"></path></svg>
      </span>
    </div>
  `;
}

function bindDiscographyRows(panel, onLoadRelease) {
  const section = panel.querySelector(".ap-discography");
  if (!section || typeof onLoadRelease !== "function") return;
  section.addEventListener("click", async (event) => {
    const row = event.target.closest(".ap-disco-row");
    if (!row?.dataset.rgId) return;
    await onLoadRelease(row.dataset.rgId, row.dataset.releaseId || "");
  });
}

function releaseGroupId(release) {
  return String(release?.["release-group"]?.id || "");
}

function sortReleasesByDate(releases) {
  return [...releases].sort((a, b) =>
    String(a?.date || "9999").localeCompare(String(b?.date || "9999"))
  );
}

function isReleasePlayable(releaseId) {
  return getActiveLibrarySource() === "navidrome"
    ? isNavidromeReleasePlayable(releaseId)
    : isLocalReleasePlayable(releaseId);
}

function applyDiscographyAvailability(panel = document.querySelector(".artist-panel")) {
  if (!panel) return;
  const releasesByGroup = new Map();
  currentDiscographyReleases.forEach((release) => {
    const rgId = releaseGroupId(release);
    if (!rgId) return;
    if (!releasesByGroup.has(rgId)) releasesByGroup.set(rgId, []);
    releasesByGroup.get(rgId).push(release);
  });

  panel.querySelectorAll(".ap-disco-row[data-rg-id]").forEach((row) => {
    const releases = sortReleasesByDate(releasesByGroup.get(row.dataset.rgId) || []);
    const playableRelease = releases.find((release) => isReleasePlayable(release.id));
    const preferredRelease = playableRelease || releases[0];
    if (preferredRelease?.id) row.dataset.releaseId = preferredRelease.id;
    else delete row.dataset.releaseId;
    const marker = row.querySelector(".ap-disco-playable");
    if (marker) marker.hidden = !playableRelease;
  });
}

async function refreshDiscographyAvailability(panel = document.querySelector(".artist-panel")) {
  applyDiscographyAvailability(panel);
  if (!panel || getActiveLibrarySource() !== "navidrome" || !isNavidromeConnected()) return;

  const releaseIds = currentDiscographyReleases
    .map((release) => release.id)
    .filter((releaseId) => {
      const album = getNavidromeAlbum(releaseId);
      return album && !album.detailsLoaded;
    });
  if (!releaseIds.length) return;

  await Promise.allSettled(releaseIds.map((releaseId) => prepareNavidromeRelease(releaseId)));
  if (panel.isConnected && getActiveLibrarySource() === "navidrome") {
    applyDiscographyAvailability(panel);
  }
}

function bindAvailabilityRefreshOnce() {
  if (availabilityRefreshBound) return;
  availabilityRefreshBound = true;
  onLibrarySourceChange(() => refreshDiscographyAvailability());
  window.addEventListener("music-library-state-change", () => refreshDiscographyAvailability());
}

// ------------------------------------------------------------
// Helpers
// ------------------------------------------------------------

function bindCloseButton(panel) {
  panel.querySelector(".ap-close")?.addEventListener("click", (e) => {
    e.stopPropagation();
    closeArtistPanel();
  });
}

function findWikidataUrl(artist) {
  const rels = Array.isArray(artist?.relations) ? artist.relations : [];
  return rels.find((r) => r.type === "wikidata")?.url?.resource || null;
}

function bindPanelDismissal(panel, opener) {
  function dismiss(restoreFocus) {
    const focusWasInside = panel.contains(document.activeElement);
    closeArtistPanel();
    if (restoreFocus || focusWasInside) opener?.focus({ preventScroll: true });
  }

  outsideClickHandler = (event) => {
    const path = event.composedPath();
    if (!path.includes(panel) && !path.some((node) => node.matches?.(".mini-player, .top, dialog, .lb"))) {
      dismiss(false);
    }
  };
  escapeHandler = (event) => {
    if (event.key !== "Escape" || event.defaultPrevented ||
        document.querySelector("dialog[open], .lb.is-open")) return;
    event.preventDefault();
    dismiss(true);
  };

  document.addEventListener("click", outsideClickHandler);
  document.addEventListener("keydown", escapeHandler);
}
