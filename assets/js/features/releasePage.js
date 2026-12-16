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
  renderVersionsViewShell,
} from "../ui/render.js";

import { bindTabsOnce, setActiveView } from "../ui/tabs.js";
import { buildVersionsView } from "./versions.js";
import { bindTrackToggles } from "./tracks.js";
import { getReleaseLayout } from "../ui/releaseLayout.js";
import { bindTrackPlayback } from "./player.js";
import { prepareReleaseView } from "./releaseViewModel.js";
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

function hydrateUI(out, flatTracks, onLoadRelease, onNavigateToRelease, coverImages) {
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
  bindTrackToggles(out, flatTracks, onLoadRelease);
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
        renderAnnotation(view.annotation)
      )}
    </div>
  </div>`;

  hydrateUI(out, view.flatTracks, onLoadRelease, onNavigateToRelease, view.coverImages);
  void addDigitalStreamingLinks(out, data.rel, view.header, isCurrent);

  layoutSync(out);

  const img = out.querySelector("#coverImg");
  if (img) {
    const relock = () => layoutSync(out);
    img.addEventListener("load", relock, { once: true });
    if (img.complete) relock();
  }
}
