import { $, $$, escHtml } from "../core/util.js";
import { loadRecording, loadWork } from "../services/api.js";
import { getPrimaryWorkFromRecording, getPrimaryWorkIdFromRecording, renderTrackDetails } from "./trackDetails.js";
import { openArtistPanel, closeArtistPanel } from "./artistPanel.js";

/* ============================================================
   Tracks: open/close + lazy-load details
   ============================================================ */

function closeDetails(detailsRow, trackRow) {
  const wrap = $(".details-wrap", detailsRow);
  if (!wrap) return;

  wrap.style.maxHeight = wrap.scrollHeight + "px";
  requestAnimationFrame(() => {
    wrap.style.maxHeight = "0px";
    detailsRow.classList.remove("is-open");
    trackRow.classList.remove("is-open");
  });
}

function openDetails(detailsRow, trackRow) {
  const wrap = $(".details-wrap", detailsRow);
  if (!wrap) return;

  detailsRow.classList.add("is-open");
  trackRow.classList.add("is-open");

  wrap.style.maxHeight = "0px";
  requestAnimationFrame(() => {
    wrap.style.maxHeight = wrap.scrollHeight + "px";
  });
}

function closeAllOtherDetails(outEl, keepDetailsRow) {
  $$("tr.details.is-open", outEl).forEach((d) => {
    if (d === keepDetailsRow) return;
    const ti = d.dataset.i;
    const openTr = $(`tr.track[data-i="${ti}"]`, outEl);
    if (openTr) closeDetails(d, openTr);
  });
}

async function ensureFullRecording(fromRelease, recId) {
  const rels = Array.isArray(fromRelease?.relations) ? fromRelease.relations : [];
  const hasWork = rels.some((r) => (r.target_type ?? r["target-type"]) === "work");
  const hasArtist = rels.some((r) => (r.target_type ?? r["target-type"]) === "artist");
  return !recId || (hasWork && hasArtist) ? fromRelease : loadRecording(recId);
}

function remeasureWrap(detailsRow) {
  const wrap = $(".details-wrap", detailsRow);
  if (wrap) wrap.style.maxHeight = wrap.scrollHeight + "px";
}

/**
 * Bind click-to-toggle behaviour for the track table.
 *
 * @param {HTMLElement} outEl       - root container (the #out element)
 * @param {Array}       flatTracks  - flat track list prepared for the release view
 * @param {Function}    onLoadRelease - called with release-group and preferred release IDs
 */
export function bindTrackToggles(outEl, flatTracks, onLoadRelease) {
  const trackTable = $(".tracks table", outEl);
  if (!trackTable) return;

  // Guard — only bind once
  if (trackTable.dataset.boundTracks === "1") return;
  trackTable.dataset.boundTracks = "1";

  // ----------------------------------------------------------
  // Artist panel
  // ----------------------------------------------------------
  trackTable.addEventListener("click", (e) => {
    const link = e.target.closest(".artist-panel-link");
    if (!link) return;

    e.stopPropagation();
    e.preventDefault();

    const artistId = link.dataset.artistId;
    if (!artistId) return;

    const detailsRow = link.closest("tr.details");
    if (!detailsRow) return;
    const inner = $(".details-inner", detailsRow);
    if (!inner) return;

    const previousPanel = inner.querySelector(".artist-panel");
    void openArtistPanel(artistId, inner, async (rgId, preferredReleaseId = "") => {
      if (typeof onLoadRelease === "function") {
        closeArtistPanel();
        await onLoadRelease(rgId, preferredReleaseId);
      }
    });

    const panel = inner.querySelector(".artist-panel");
    if (!panel || panel === previousPanel) return;

    remeasureWrap(detailsRow);
    const obs = new MutationObserver(() => {
      remeasureWrap(detailsRow);
      if (!panel.isConnected) obs.disconnect();
    });
    obs.observe(inner, { childList: true, subtree: true });
  });

  // ----------------------------------------------------------
  // Track row toggle — open/close details on track click
  // ----------------------------------------------------------
  trackTable.addEventListener("click", (e) => {
    const tr = e.target.closest("tr.track");
    if (!tr) return;

    const i = tr.dataset.i;
    const details = $(`tr.details[data-i="${i}"]`, outEl);
    if (!details) return;

    const wrap = $(".details-wrap", details);
    const inner = $(".details-inner", details);
    if (!wrap || !inner) return;

    const isOpen = details.classList.contains("is-open");
    if (isOpen) {
      closeArtistPanel();
      closeDetails(details, tr);
      return;
    }

    closeArtistPanel();
    closeAllOtherDetails(outEl, details);

    const fromRelease = flatTracks[Number(i)]?.rec || null;
    const recId = tr.dataset.rec || fromRelease?.id || "";

    if (!recId && !fromRelease) {
      inner.innerHTML = `<div class="muted">No recording id.</div>`;
      openDetails(details, tr);
      return;
    }

    async function loadDetails() {
      inner.innerHTML = `<div class="muted" role="status">Loading credits…</div>`;
      const loading = inner.firstElementChild;
      const isCurrent = () => details.isConnected &&
        details.classList.contains("is-open") && inner.firstElementChild === loading;
      remeasureWrap(details);

      let recording = fromRelease;
      let errorMessage = "";
      try {
        recording = await ensureFullRecording(fromRelease, recId);
      } catch (error) {
        errorMessage = "Could not load all recording credits.";
        if (isCurrent()) console.warn(errorMessage, error);
      }
      if (!isCurrent()) return;

      let work = getPrimaryWorkFromRecording(recording);
      const workId = getPrimaryWorkIdFromRecording(recording);
      if (workId) {
        try {
          work = await loadWork(workId);
        } catch (error) {
          errorMessage ||= "Could not load all work credits.";
          if (isCurrent()) console.warn("Could not load work credits:", error);
        }
      }
      if (!isCurrent()) return;

      let html = "";
      try {
        if (recording?.relations?.length || !errorMessage) html = await renderTrackDetails(recording, work);
      } catch (error) {
        errorMessage ||= "Could not load all track details.";
        if (isCurrent()) console.warn("Could not render track details:", error);
        html = await renderTrackDetails(recording, null);
      }
      if (!isCurrent()) return;

      inner.innerHTML = html;
      if (errorMessage) {
        inner.insertAdjacentHTML("beforeend", `<div><span class="muted" role="status">${escHtml(errorMessage)}</span>
          <button type="button" class="request-retry">Try again</button></div>`);
        inner.querySelector(".request-retry").addEventListener("click", () => void loadDetails(), { once: true });
      }
      remeasureWrap(details);
    }

    openDetails(details, tr);
    void loadDetails();
  });
}
