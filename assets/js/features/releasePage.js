/* ============================================================
   Release page pipeline: render + hydrate + state prep
   ============================================================ */

import { STATE, setCoverState, setViewsState } from "../core/state.js";

import { bindThemeToggleOnce } from "../ui/theme.js";
import { bindCoverSizerOnce, layoutSync } from "../ui/layout.js";
import { bindCoverGalleryOnce } from "../ui/coverGallery.js";
import {
  renderHeader,
  renderTracksView,
  renderAnnotation,
  renderReleaseLevelCredits,
  renderRecordingRelationsStatus,
  renderVersionsViewShell,
} from "../ui/render.js";

import { bindTabsOnce, setActiveView } from "../ui/tabs.js";
import { buildVersionsView } from "./versions.js";
import { bindTrackToggles } from "./tracks.js";
import { getReleaseLayout } from "../ui/releaseLayout.js";
import { bindTrackPlayback, refreshTrackPlaybackView } from "./player.js";
import { prepareReleasePlayback, prepareReleaseView } from "./releaseViewModel.js";
import { onLibrarySourceChange } from "../core/librarySource.js";
import { loadAllReleaseVersions, loadReleaseUrlRelations } from "../services/api.js";
import { digitalReleasesNewestFirst, discogsOnlyLinks, isDigitalRelease, mergeDigitalStreamingLinks, pickStreamingLinksFromRelease } from "../core/streamingLinks.js";

async function addDigitalStreamingLinks(out, rel, header, isCurrent) {
  const groupId = rel["release-group"]?.id;
  if (!groupId || isDigitalRelease(rel)) return;
  try {
    const versions = await loadAllReleaseVersions(groupId, isCurrent);
    let streaming = header.streaming;
    const digitalVersions = digitalReleasesNewestFirst(versions);
    let failedLookups = 0;
    for (const version of digitalVersions) {
      if (!isCurrent()) return;
      if (!isDigitalRelease(version) || version.id === rel.id) continue;
      let digital;
      try {
        digital = await loadReleaseUrlRelations(version.id, isCurrent);
      } catch (error) {
        if (++failedLookups >= 2) throw error;
        continue;
      }
      if (!digital || !isCurrent()) return;
      streaming = mergeDigitalStreamingLinks(streaming, pickStreamingLinksFromRelease(digital), version);
      if (["spotifyUrl", "appleMusicUrl", "tidalUrl", "qobuzUrl"].every((key) => streaming[key])) break;
    }
    if (!isCurrent()) return;
    const fresh = document.createElement("div");
    fresh.innerHTML = renderHeader({ ...header, streaming });
    const nextLinks = fresh.querySelector(".streaming");
    const currentLinks = out.querySelector(".header-hero .streaming");
    if (nextLinks && currentLinks) currentLinks.replaceWith(nextLinks);
    else if (nextLinks) out.querySelector(".header-hero .artist")?.after(nextLinks);
  } catch (error) {
    if (isCurrent()) console.warn("Could not load digital streaming links:", error);
  }
}

// ------------------------------------------------------------
// UI hydration
// ------------------------------------------------------------

let layoutChangeBound = false;
let currentVersionsNavigate = null;
let activeReleasePlayback = null;
let playbackRefreshGeneration = 0;
let playbackRefreshEventsBound = false;

function renderPlaybackMatches(out, view) {
  view.flatTracks.forEach((track, index) => {
    const row = out.querySelector(`tr.track[data-i="${index}"]`);
    const number = row?.querySelector(".num");
    if (!row || !number) return;
    row.dataset.local = track.isLocal ? "1" : "0";
    row.classList.toggle("is-local", track.isLocal);
    const button = number.querySelector(".track-play");
    if (track.isLocal && !button) {
      const position = document.createElement("span");
      position.className = "track-number";
      position.textContent = track.pos ?? "";
      const play = document.createElement("button");
      play.className = "track-play";
      play.type = "button";
      play.dataset.playTrack = String(index);
      play.setAttribute("aria-label", "Play track");
      play.title = "Play";
      play.innerHTML = '<span class="track-play-glyph" aria-hidden="true"></span>';
      number.replaceChildren(position, play);
    } else if (!track.isLocal && button) number.textContent = track.pos ?? "";
  });
  const availability = out.querySelector(".header-main .local-availability");
  const showAvailability = view.header.localRelease || view.header.navidromeLookupFailed;
  if (!showAvailability) availability?.remove();
  else {
    const line = availability || document.createElement("div");
    line.className = "local-availability";
    line.textContent = view.header.navidromeLookupFailed
      ? "Couldn’t load playback data from Navidrome."
      : `Local: ${Number(view.header.localTrackCount).toLocaleString()} / ${Number(view.header.totalTrackCount).toLocaleString()} playable`;
    if (!availability) out.querySelector(".header-main .meta")?.after(line);
  }
  refreshTrackPlaybackView();
}

async function refreshCurrentReleasePlayback() {
  const current = activeReleasePlayback;
  if (!current) return;
  const generation = ++playbackRefreshGeneration;
  const isCurrent = () => generation === playbackRefreshGeneration && activeReleasePlayback === current;
  const result = await prepareReleasePlayback(current.rel, current.view.flatTracks, isCurrent, current.requestedMbid);
  if (!result || !isCurrent()) return;
  Object.assign(current.view.header, result);
  Object.assign(current.view.viewState, result);
  renderPlaybackMatches(current.out, current.view);
}

function bindPlaybackRefreshEvents() {
  if (playbackRefreshEventsBound) return;
  playbackRefreshEventsBound = true;
  onLibrarySourceChange(() => { void refreshCurrentReleasePlayback(); });
  window.addEventListener("music-library-state-change", () => { void refreshCurrentReleasePlayback(); });
}

async function ensureVersionsBuilt(onNavigateToRelease = currentVersionsNavigate) {
  if (STATE.views.versionsBuilt) return;
  setViewsState({ versionsBuilt: true });
  await buildVersionsView(onNavigateToRelease);
}

function bindReleaseLayoutChangeOnce() {
  if (layoutChangeBound) return;
  layoutChangeBound = true;
  window.addEventListener("release-layout-change", async (event) => {
    const out = document.getElementById("out");
    if (!out?.querySelector(".release-page")) return;

    if (event.detail?.layout === "desktop") await ensureVersionsBuilt();
    else setActiveView("tracks");

    layoutSync(out);
  });
}

function hydrateUI(out, flatTracks, onLoadRelease, onNavigateToRelease, coverImages, recordingRelationsPromise) {
  bindThemeToggleOnce(document);
  currentVersionsNavigate = onNavigateToRelease;
  bindReleaseLayoutChangeOnce();

  bindTabsOnce({
    onViewActivated: async (view) => {
      if (view === "versions") await ensureVersionsBuilt(onNavigateToRelease);
    },
  });

  setActiveView("tracks");

  // Track toggles — pass onLoadRelease so artist panel can navigate
  bindTrackToggles(out, flatTracks, onLoadRelease, recordingRelationsPromise);
  bindTrackPlayback(out, flatTracks, coverImages);

  bindCoverGalleryOnce(out);
  bindCoverSizerOnce();

  if (getReleaseLayout() === "desktop") void ensureVersionsBuilt(onNavigateToRelease);
}

// ------------------------------------------------------------
// Main export
// ------------------------------------------------------------

/**
 * Render the whole release page into #out, update STATE, then hydrate UI.
 *
 * @param {HTMLElement} out
 * @param {{rel:Object, cover:string|null, covers:Array}} data
 * @param {(rgId:string, preferredReleaseId:string)=>Promise<void>} [onLoadRelease] - opens an artist discography item in Versions
 */
export async function renderReleasePage(out, data, onLoadRelease, onNavigateToRelease, isCurrent = () => true) {
  bindPlaybackRefreshEvents();
  activeReleasePlayback = null;
  playbackRefreshGeneration += 1;
  const view = await prepareReleaseView(data, isCurrent);
  if (!view || !isCurrent()) return;
  if (!isDigitalRelease(data.rel)) view.header.streaming = discogsOnlyLinks(view.header.streaming);
  setCoverState(view.coverState);
  setViewsState(view.viewState);

  out.innerHTML = `<div class="release-page">
    <div class="release-left">
      ${renderHeader(view.header)}
      ${renderVersionsViewShell()}
    </div>
    <div class="views">
      ${renderTracksView(
        view.mediaWithTracks,
        renderReleaseLevelCredits(data.rel),
        renderAnnotation(view.annotation),
        renderRecordingRelationsStatus(data.rel)
      )}
    </div>
  </div>`;

  hydrateUI(out, view.flatTracks, onLoadRelease, onNavigateToRelease, view.coverImages, data.recordingRelationsPromise);
  activeReleasePlayback = { out, rel: data.rel, requestedMbid: data.requestedMbid || "", view };
  void addDigitalStreamingLinks(out, data.rel, view.header, isCurrent);

  layoutSync(out);

  const img = out.querySelector("#coverImg");
  if (img) {
    const relock = () => layoutSync(out);
    img.addEventListener("load", relock, { once: true });
    if (img.complete) relock();
  }

  if (data.recordingRelationsPromise) {
    void data.recordingRelationsPromise.then(() => {
      if (!isCurrent() || !out.isConnected) return;
      const currentTracks = out.querySelector('section.view[data-view="tracks"]');
      if (!currentTracks) return;
      const template = document.createElement("template");
      template.innerHTML = renderTracksView(
        view.mediaWithTracks,
        renderReleaseLevelCredits(data.rel),
        renderAnnotation(view.annotation),
        renderRecordingRelationsStatus(data.rel)
      );
      const updatedTracks = template.content.firstElementChild;
      const body = currentTracks.querySelector("tbody");
      // Keep track and detail rows mounted, including their focus and artist panel.
      const trackRows = new Map(Array.from(body.querySelectorAll("tr.track"), (row) => [row.dataset.i, row]));
      body.querySelectorAll("tr.composer-row, tr.work-row").forEach((row) => row.remove());
      let headings = [];
      for (const row of Array.from(updatedTracks.querySelector("tbody").children)) {
        if (row.matches(".composer-row, .work-row")) headings.push(row);
        if (!row.matches(".track")) continue;
        const current = trackRows.get(row.dataset.i);
        current.classList.toggle("group-break", row.classList.contains("group-break"));
        const title = current.querySelector(".title");
        const updatedTitle = row.querySelector(".title");
        if (title.innerHTML !== updatedTitle.innerHTML) title.replaceChildren(...updatedTitle.childNodes);
        current.before(...headings);
        headings = [];
      }
      const status = currentTracks.querySelector(".metadata-status");
      const nextStatus = updatedTracks.querySelector(".metadata-status");
      if (nextStatus && status) status.replaceWith(nextStatus);
      else if (nextStatus) currentTracks.append(nextStatus);
      else status?.remove();
      layoutSync(out);
    });
  }
}
