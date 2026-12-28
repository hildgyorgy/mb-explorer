/* ============================================================
   Versions view — all releases in the same release group
   sorted oldest → newest, current release highlighted
   ============================================================ */

import { STATE } from "../core/state.js";
import { escAttr, escHtml } from "../core/util.js";
import { getActiveLibrarySource, onLibrarySourceChange } from "../core/librarySource.js";
import { loadReleaseCoverGallery, loadReleaseVersions } from "../services/api.js";
import { isLocalReleasePlayable } from "../services/localLibrary.js";
import {
  getNavidromeAlbum,
  isNavidromeConnected,
  isNavidromeReleasePlayable,
  prepareNavidromeRelease,
} from "../services/navidrome.js";

let availabilityRefreshBound = false;

function isReleasePlayable(releaseId) {
  return getActiveLibrarySource() === "navidrome"
    ? isNavidromeReleasePlayable(releaseId)
    : isLocalReleasePlayable(releaseId);
}

function applyVersionAvailability(root = document) {
  root.querySelectorAll('.ver-card[data-rel-id]').forEach((card) => {
    const playable = isReleasePlayable(card.dataset.relId);
    card.classList.toggle("ver-card--playable", playable);
    const marker = card.querySelector(".ver-playable");
    if (marker) marker.hidden = !playable;
  });
}

async function refreshVersionAvailability(root = document) {
  applyVersionAvailability(root);
  if (getActiveLibrarySource() !== "navidrome" || !isNavidromeConnected()) return;

  const releaseIds = [...root.querySelectorAll('.ver-card[data-rel-id]')]
    .map((card) => card.dataset.relId)
    .filter((releaseId) => {
      const album = getNavidromeAlbum(releaseId);
      return album && !album.detailsLoaded;
    });
  if (!releaseIds.length) return;

  await Promise.allSettled(releaseIds.map((releaseId) => prepareNavidromeRelease(releaseId)));
  if (getActiveLibrarySource() === "navidrome") applyVersionAvailability(root);
}

function bindAvailabilityRefreshOnce() {
  if (availabilityRefreshBound) return;
  availabilityRefreshBound = true;
  onLibrarySourceChange(() => refreshVersionAvailability());
  window.addEventListener("music-library-state-change", () => refreshVersionAvailability());
}

// Format the medium list: "CD", "2× Vinyl", "CD + DVD" etc.
function formatMedia(media) {
  if (!media?.length) return "";

  // Count occurrences of each format
  const counts = new Map();
  for (const m of media) {
    const fmt = (m.format || "Unknown").trim();
    counts.set(fmt, (counts.get(fmt) || 0) + 1);
  }

  return Array.from(counts.entries())
    .map(([fmt, n]) => (n > 1 ? `${n}× ${fmt}` : fmt))
    .join(" + ");
}

// Sort releases oldest → newest
function sortByDate(releases) {
  return [...releases].sort((a, b) => {
    const da = String(a.date || "9999").padEnd(10, "-0");
    const db = String(b.date || "9999").padEnd(10, "-0");
    return da.localeCompare(db);
  });
}

// Render one version card (cover + metadata)
export function renderVersionCard(rel, isCurrent) {
  const id = escAttr(rel.id);
  const fmt = escHtml(formatMedia(rel.media));

  const labelInfo = Array.isArray(rel["label-info"]) ? rel["label-info"] : [];
  const labels = [...new Set(labelInfo.map((entry) => [entry?.label?.name, entry?.["catalog-number"]].filter(Boolean).join(" · ")).filter(Boolean))];
  const label = escHtml(labels.join("; ") || "–");
  const events = Array.isArray(rel["release-events"]) ? rel["release-events"] : [];
  const eventText = [...new Set(events.map((event) => [event?.date, event?.area?.name || event?.country].filter(Boolean).join(" · ")).filter(Boolean))];
  const releaseDate = escHtml(events[0]?.date || rel.date || "–");
  const releaseCountry = escHtml(events[0]?.area?.name || events[0]?.country || rel.country || "–");
  const barcode = escHtml(rel.barcode || "–");
  const note = escHtml(rel.disambiguation || "–");

  return `
    <div class="ver-card${isCurrent ? " ver-card--current" : ""}" data-rel-id="${id}">
      <div class="ver-art">
        <div class="ver-thumb ver-thumb--empty${isCurrent ? " ver-thumb--current" : ""}"></div>
        <span class="ver-playable" role="img" title="Playable from your library" aria-label="Playable from your library" hidden>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"></path></svg>
        </span>
      </div>
      <div class="ver-meta">
        <div class="ver-row"><span class="ver-k">Format:</span> <span class="ver-v">${fmt || "–"}</span></div>
        ${eventText.length > 1
          ? `<div class="ver-row"><span class="ver-k">Release events:</span> <span class="ver-v">${escHtml(eventText.join("; "))}</span></div>`
          : `<div class="ver-row"><span class="ver-k">Date:</span> <span class="ver-v">${releaseDate}</span></div>
        <div class="ver-row"><span class="ver-k">Country:</span> <span class="ver-v">${releaseCountry}</span></div>`}
        <div class="ver-row"><span class="ver-k">Label:</span> <span class="ver-v">${label}</span></div>
        <div class="ver-row"><span class="ver-k">Barcode:</span> <span class="ver-v">${barcode}</span></div>
        <div class="ver-row"><span class="ver-k">Note:</span> <span class="ver-v">${note}</span></div>
      </div>
    </div>
  `;
}

export async function buildVersionsView(onNavigate) {
  const view = document.querySelector('section.view[data-view="versions"]');
  if (!view) return;

  const rgId = STATE.views.releaseGroupId;
  const currentId = STATE.views.currentReleaseId;
  bindAvailabilityRefreshOnce();

  if (!rgId) {
    view.innerHTML = `<div class="workspace-section-label">Versions</div><div class="muted ver-empty">No release group data available.</div>`;
    return;
  }

  view.innerHTML = `<div class="workspace-section-label">Versions</div><div class="muted ver-loading" role="status">Loading versions…</div>`;

  let releases;
  try {
    releases = await loadReleaseVersions(rgId);
  } catch (error) {
    if (!view.isConnected) return;
    console.warn("Could not load release versions:", error);
    view.innerHTML = `<div class="workspace-section-label">Versions</div>
      <div class="ver-empty"><span class="muted" role="status">Could not load versions.</span>
        <button type="button" class="request-retry">Try again</button></div>`;
    view.querySelector(".request-retry").addEventListener("click", () => void buildVersionsView(onNavigate), { once: true });
    return;
  }
  if (!view.isConnected) return;

  const incomplete = releases.complete === false;
  const incompleteNotice = incomplete
    ? `<div class="ver-empty ver-partial" role="status">Only ${releases.length.toLocaleString()} of ${Number(releases.total || 0).toLocaleString()} versions loaded.${releases.error ? ` ${escHtml(releases.error)}` : ""} <button type="button" class="ver-partial-retry">Retry</button></div>`
    : "";
  const sorted = sortByDate(releases);

  // Render cards immediately with no covers (fast)
  const cards = sorted.map((rel) => ({
    rel,
    isCurrent: rel.id === currentId,
  }));

  const html = cards.map(({ rel, isCurrent }) => renderVersionCard(rel, isCurrent)).join("");
  view.innerHTML = `<div class="workspace-section-label">Versions</div>${incompleteNotice}<div class="ver-list">${html}</div>`;
  view.querySelector(".ver-partial-retry")?.addEventListener("click", () => void buildVersionsView(onNavigate), { once: true });
  refreshVersionAvailability(view);

  const cardsById = new Map();
  view.querySelectorAll(".ver-card[data-rel-id]").forEach((card) => {
    const id = card.dataset.relId;
    cardsById.set(id, card);
    if (!card.classList.contains("ver-card--current")) {
      card.addEventListener("click", () => {
        if (id && typeof onNavigate === "function") onNavigate(id);
      });
    }
  });

  // Reuse the current release artwork and fetch other thumbnails one at a time.
  for (const { rel, isCurrent } of cards) {
    if (!view.isConnected) return;
    const gallery = STATE.cover.gallery;
    const existing = isCurrent ? (gallery.find((cover) => cover.front) || gallery[0]) : null;
    const thumb = existing?.thumb || (await loadReleaseCoverGallery(rel.id)).front?.thumb;
    const placeholder = cardsById.get(rel.id)?.querySelector(".ver-thumb");
    if (thumb && placeholder) {
      const image = document.createElement("img");
      image.src = thumb;
      image.alt = "cover";
      image.className = `ver-thumb${isCurrent ? " ver-thumb--current" : ""}`;
      image.loading = "lazy";
      placeholder.replaceWith(image);
    }

    // Leave a gap between requests to the Cover Art Archive.
    if (!existing?.thumb) await new Promise((resolve) => setTimeout(resolve, 300));
  }
}
