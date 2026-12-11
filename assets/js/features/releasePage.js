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
import { hydrateComposerHeaders } from "../ui/composerHeaders.js";
import { getReleaseLayout } from "../ui/releaseLayout.js";
import { bindTrackPlayback } from "./player.js";
import { prepareReleaseView } from "./releaseViewModel.js";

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

  void hydrateComposerHeaders(out);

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

  layoutSync(out);

  const img = out.querySelector("#coverImg");
  if (img) {
    const relock = () => layoutSync(out);
    img.addEventListener("load", relock, { once: true });
    if (img.complete) relock();
  }
}
