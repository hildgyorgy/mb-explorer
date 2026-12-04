/* ============================================================
   App entry (ES modules)
   ============================================================ */

import { bootFromUrl } from "./core/boot.js";
import { APP_VERSION } from "./core/config.js";
import { createReleaseNavigator } from "./services/navigation.js";
import { applyTheme, getPreferredTheme, bindThemeToggleOnce } from "./ui/theme.js";
import { createSearchController } from "./ui/searchController.js";

import { loadRelease, loadReleaseVersions } from "./services/api.js";
import { renderReleasePage } from "./features/releasePage.js";

import { createMobileHeaderController } from "./ui/mobileHeader.js";
import { bindLocalLibraryPicker } from "./services/localLibrary.js";
import { bindLocalLibraryReport } from "./ui/localLibraryReport.js";
import { leaveTrackPlaybackView } from "./features/player.js";
import { bindNavidromePicker } from "./ui/navidromePicker.js";
import { bindPlaybackSetup } from "./ui/playbackSetup.js";
import { applyReleaseLayout, bindReleaseLayoutControls } from "./ui/releaseLayout.js";
import { layoutSync } from "./ui/layout.js";

// ------------------------------
// Loading / navigation
// ------------------------------

async function goFallback() {
  // Reserved fallback hook for empty searches.
}

function closeDialogAnimated(dialog, onClosed) {
  if (!dialog?.open || dialog.classList.contains("is-closing")) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    dialog.close();
    onClosed?.();
    return;
  }

  dialog.classList.add("is-closing");
  let fallback;
  const finish = () => {
    clearTimeout(fallback);
    dialog.removeEventListener("animationend", onAnimationEnd);
    dialog.classList.remove("is-closing");
    if (dialog.open) dialog.close();
    onClosed?.();
  };
  const onAnimationEnd = (event) => {
    if (event.target === dialog && event.animationName === "dialog-pop-out") finish();
  };
  dialog.addEventListener("animationend", onAnimationEnd);
  fallback = window.setTimeout(finish, 260);
}

function bindAnimatedDialogCloseButtons(root = document) {
  root.querySelectorAll(".search-help-close").forEach((button) => {
    if (button.dataset.closeMotionBound === "1") return;
    button.dataset.closeMotionBound = "1";
    button.addEventListener("click", () => {
      const dialog = button.closest("dialog");
      const returnDialog = document.getElementById(dialog?.dataset.returnDialog || "");
      closeDialogAnimated(dialog, () => {
        if (returnDialog && !returnDialog.open) returnDialog.showModal();
      });
    });
  });
}

// ------------------------------
// App init
// ------------------------------
export const App = Object.freeze({
  init() {
    document.querySelectorAll("[data-app-version]").forEach((label) => {
      label.textContent = `v${APP_VERSION}`;
    });
    applyTheme(getPreferredTheme());
    applyReleaseLayout();
    bindThemeToggleOnce(document);
    bindAnimatedDialogCloseButtons(document);

    const emptyStateHtml = document.getElementById("emptyState")?.outerHTML || "";

    const bindHomeActions = () => {
      bindLocalLibraryPicker(document, bindLocalLibraryReport(document));
      bindNavidromePicker(document);
      bindPlaybackSetup(document);
      bindReleaseLayoutControls(document);

      const settingsDialog = document.getElementById("searchHelpDialog");
      const headerSetupOpen = document.getElementById("headerSetupOpen");
      const onboardingDialog = document.getElementById("onboardingDialog");
      const logoGuideOpen = document.getElementById("searchHelpOpen");

      [[headerSetupOpen, settingsDialog], [logoGuideOpen, onboardingDialog]].forEach(([button, dialog]) => {
        if (!button || button.dataset.bound === "1") return;
        button.dataset.bound = "1";
        button.addEventListener("click", () => {
          if (dialog && !dialog.open) dialog.showModal();
        });
      });
    };

    bindHomeActions();

    const settingsDialog = document.getElementById("searchHelpDialog");
    settingsDialog?.addEventListener("click", (event) => {
      if (event.target === settingsDialog) settingsDialog.close();
    });

    const onboardingDialog = document.getElementById("onboardingDialog");
    onboardingDialog?.addEventListener("click", (event) => {
      if (event.target === onboardingDialog) closeDialogAnimated(onboardingDialog);
    });

    const guideDialog = document.getElementById("helpDialog");
    document.getElementById("headerHelpOpen")?.addEventListener("click", () => {
      if (guideDialog && !guideDialog.open) guideDialog.showModal();
    });
    guideDialog?.addEventListener("click", (event) => {
      if (event.target === guideDialog) closeDialogAnimated(guideDialog);
    });

    const Nav = createReleaseNavigator({
      getOut: () => document.getElementById("out"),
      loadRelease,

      // Wrap renderReleasePage so an artist discography row can open the
      // corresponding release group directly in the Versions view.
      renderReleasePage: (out, data, isCurrent) =>
        renderReleasePage(out, data,
          // onLoadRelease: artist panel passes a release group and, when
          // known, its preferred backing release.
          async (rgId, preferredReleaseId = "") => {
            try {
              const releases = await loadReleaseVersions(rgId);
              const sorted = [...releases].sort((a, b) =>
                String(a.date || "9999").localeCompare(String(b.date || "9999"))
              );
              const release = sorted.find((item) => item.id === preferredReleaseId) || sorted[0];
              if (!release?.id) return;
              if (await goByMbidWrapped(release.id)) {
                document.querySelector('.tab[data-view="versions"]')?.click();
              }
            } catch (err) {
              console.warn("Could not navigate to release group:", err);
            }
          },
          // onNavigateToRelease: versions tab passes a release id directly
          async (releaseId) => {
            try {
              await goByMbidWrapped(releaseId);
            } catch (err) {
              console.warn("Could not navigate to release:", err);
            }
          },
          isCurrent
        ),
    });

    const MobileHdr = createMobileHeaderController();
    MobileHdr.bind();

    const goByMbidWrapped = async (mbid) => {
      const loaded = await Nav.goByMbid(mbid);
      if (loaded) MobileHdr.onReleaseLoaded();
      return loaded;
    };

    const Search = createSearchController({
      onGoByMbid: goByMbidWrapped,
      onGoFallback: goFallback,
    });
    Search.init();

    const homeLink = document.getElementById("homeLink");
    homeLink?.addEventListener("click", () => {
      Nav.cancel();
      const out = document.getElementById("out");
      const omni = document.getElementById("omni");

      leaveTrackPlaybackView();

      if (out) {
        out.innerHTML = emptyStateHtml;
        bindHomeActions();
        layoutSync(out);
      }

      if (omni) {
        omni.value = "";
        omni.classList.remove("is-loaded");
      }

      history.replaceState({}, "", window.location.pathname);
    });

    bootFromUrl({ onGoByMbid: goByMbidWrapped });
  },
});

document.addEventListener("DOMContentLoaded", App.init);
