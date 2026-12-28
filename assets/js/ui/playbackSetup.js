import {
  getActiveLibrarySource,
  onLibrarySourceChange,
  setActiveLibrarySource,
} from "../core/librarySource.js";
import { getLocalLibrarySummary } from "../services/localLibrary.js";
import { getNavidromeSummary } from "../services/navidrome.js";
import { isPhoneBrowser } from "../core/config.js";
import {
  discoverBridgeRenderers,
  beginSavedRendererRestore,
  disconnectRenderer,
  finishSavedRendererRestore,
  getBridgePairingCode,
  forgetBridgePairingCode,
  getBridgeUrl,
  getRenderer,
  getSavedRendererPreference,
  normalizeBridgeUrl,
  selectBridgeRenderer,
  setBridgeUrl,
} from "../services/upnpRenderer.js";

function rendererName(renderer) {
  return renderer?.friendlyName || renderer?.name || "UPnP renderer";
}

function setSelected(button, selected) {
  button?.classList.toggle("is-selected", selected);
  button?.setAttribute("aria-pressed", String(selected));
}

function openSettings(dialog, trigger) {
  trigger?.closest("dialog")?.close();
  dialog?.showModal();
}

function compatibilitySummary(source, local, navidrome) {
  if (source === "navidrome" && navidrome.connected) {
    return {
      value: `${navidrome.identifiedAlbumCount.toLocaleString()} / ${navidrome.totalAlbumCount.toLocaleString()}`,
      label: "Albums identified as playable",
    };
  }
  if (source === "local" && local.connected) {
    if (local.hasReport) {
      const total = Object.values(local.reportCounts).reduce((sum, count) => sum + count, 0);
      return {
        value: `${local.reportCounts.ready.toLocaleString()} / ${total.toLocaleString()}`,
        label: "Albums identified as playable",
      };
    }
    return {
      value: local.identifiedAlbumCount.toLocaleString(),
      label: "Indexed albums",
    };
  }
  return { value: "—", label: "No library connected" };
}

export function refreshPlaybackSetup(root = document) {
  const source = getActiveLibrarySource();
  const local = getLocalLibrarySummary();
  const navidrome = getNavidromeSummary();
  const renderer = getRenderer();
  const phone = isPhoneBrowser();
  const canUseRenderer = source === "navidrome" && !phone && !!navidrome.homeServerUrl;
  const activeRenderer = canUseRenderer ? renderer : null;
  const restoreUnavailable = canUseRenderer && !renderer && !!getSavedRendererPreference();
  const compatibility = root.getElementById("homeCompatibilityStatus");
  const compatibilityLabel = root.getElementById("homeCompatibilityLabel");
  const compatibilityState = compatibilitySummary(source, local, navidrome);

  setSelected(root.getElementById("homeSourceLocal"), source === "local");
  setSelected(root.getElementById("homeSourceNavidrome"), source === "navidrome");
  setSelected(root.getElementById("homeOutputSystem"), !activeRenderer && !restoreUnavailable);
  setSelected(root.getElementById("homeOutputRenderer"), !!activeRenderer || restoreUnavailable);
  if (compatibility) compatibility.textContent = compatibilityState.value;
  if (compatibilityLabel) compatibilityLabel.textContent = compatibilityState.label;

  const localChoice = root.getElementById("homeSourceLocal");
  const navidromeChoice = root.getElementById("homeSourceNavidrome");
  const rendererChoice = root.getElementById("homeOutputRenderer");
  if (localChoice) localChoice.title = source === "local" ? "Open local folder settings" : "Use the local music folder";
  if (navidromeChoice) navidromeChoice.title = source === "navidrome" ? "Open Navidrome settings" : "Use Navidrome";
  const hasRendererHomeUrl = !!navidrome.homeServerUrl;
  if (rendererChoice) {
    rendererChoice.disabled = phone || source !== "navidrome" || !hasRendererHomeUrl;
    rendererChoice.title = phone
      ? "UPnP control is available in the desktop webapp"
      : source !== "navidrome"
      ? "UPnP output requires the Navidrome source"
      : !hasRendererHomeUrl
      ? "Set the Local URL for UPnP in Navidrome settings to enable direct renderer playback"
      : renderer ? `Configure ${rendererName(renderer)}` : "Choose a UPnP renderer";
  }

  const localReport = root.getElementById("showLocalInventory");
  const navidromeReport = root.getElementById("showNavidromeInventory");
  if (localReport) localReport.hidden = !local.hasReport;
  if (navidromeReport) navidromeReport.hidden = !navidrome.connected;

  root.querySelectorAll(".output-option[data-renderer-id]").forEach((button) => {
    button.classList.toggle("is-selected", !!activeRenderer && button.dataset.rendererId === String(activeRenderer.id));
  });
}

function bindDialogBackdrop(dialog) {
  if (!dialog || dialog.dataset.backdropBound === "1") return;
  dialog.dataset.backdropBound = "1";
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
}

function bindPersistentSetup(root) {
  const sourceDialog = root.getElementById("sourceDialog");
  const outputDialog = root.getElementById("outputDialog");
  const discover = root.getElementById("discoverRenderers");
  const outputOptions = root.getElementById("outputOptions");
  const rendererStatus = root.getElementById("rendererStatus");
  const bridgeUrlInput = root.getElementById("bridgeUrl");
  const pairingInput = root.getElementById("bridgePairingCode");
  const forgetPairingButton = root.getElementById("forgetBridgePairingCode");
  const systemChoice = root.getElementById("homeOutputSystem");
  let pendingRestore = null;
  let discoveryGeneration = 0;

  const showRenderers = (renderers, bridgeUrl) => {
    outputOptions?.querySelectorAll("[data-renderer-id]").forEach((button) => button.remove());
    for (const found of renderers) {
      const button = root.createElement("button");
      button.type = "button";
      button.className = "output-option";
      button.dataset.rendererId = String(found.id);
      const copy = root.createElement("span");
      const name = root.createElement("strong");
      const detail = root.createElement("small");
      const check = root.createElement("span");
      name.textContent = rendererName(found);
      detail.textContent = found.modelName || found.manufacturer || "UPnP network renderer";
      check.className = "output-check";
      check.setAttribute("aria-hidden", "true");
      check.textContent = "✓";
      copy.append(name, detail);
      button.append(copy, check);
      button.addEventListener("click", () => {
        invalidateDiscovery();
        selectBridgeRenderer(found, bridgeUrl);
        if (rendererStatus) rendererStatus.textContent = `${rendererName(found)} selected.`;
        outputDialog?.querySelector(".search-help-close")?.click();
      });
      outputOptions?.append(button);
    }
  };

  function invalidateDiscovery() {
    discoveryGeneration += 1;
    if (rendererStatus && (pendingRestore !== null || discover?.disabled)) {
      rendererStatus.textContent = "";
    }
    if (pendingRestore !== null) {
      finishSavedRendererRestore(pendingRestore, null);
      pendingRestore = null;
    }
    if (discover) discover.disabled = false;
  }

  async function restoreOutput() {
    if (isPhoneBrowser() || pendingRestore !== null || getRenderer() || getActiveLibrarySource() !== "navidrome") return;
    const saved = getSavedRendererPreference();
    if (!saved) return;
    if (bridgeUrlInput) bridgeUrlInput.value = saved.bridgeUrl;
    if (pairingInput) pairingInput.value = getBridgePairingCode(saved.bridgeUrl);
    const generation = discoveryGeneration;
    const restoreGeneration = beginSavedRendererRestore();
    pendingRestore = restoreGeneration;
    try {
      if (rendererStatus) rendererStatus.textContent = `Reconnecting to ${saved.friendlyName || "the saved renderer"}…`;
      const renderers = await discoverBridgeRenderers(saved.bridgeUrl);
      if (generation !== discoveryGeneration) return;
      showRenderers(renderers, saved.bridgeUrl);
      const found = renderers.find((candidate) => String(candidate.id) === String(saved.id));
      if (!found) throw new Error(`${saved.friendlyName || "The saved renderer"} was not found.`);
      selectBridgeRenderer(found, saved.bridgeUrl, false);
      if (rendererStatus) rendererStatus.textContent = `${rendererName(found)} reconnected.`;
    } catch (error) {
      if (generation !== discoveryGeneration) return;
      finishSavedRendererRestore(restoreGeneration, false);
      if (rendererStatus) rendererStatus.textContent = error?.message || "The saved renderer could not be restored.";
    } finally {
      if (pendingRestore === restoreGeneration) {
        pendingRestore = null;
        refreshPlaybackSetup(root);
      }
    }
  }

  bindDialogBackdrop(sourceDialog);
  bindDialogBackdrop(outputDialog);
  if (bridgeUrlInput) bridgeUrlInput.value = getBridgeUrl();
  if (pairingInput) pairingInput.value = getBridgePairingCode();
  if (forgetPairingButton) forgetPairingButton.hidden = !getBridgePairingCode();
  bridgeUrlInput?.addEventListener("change", () => {
    if (pairingInput) pairingInput.value = "";
    if (forgetPairingButton) forgetPairingButton.hidden = !getBridgePairingCode(bridgeUrlInput.value);
  });
  forgetPairingButton?.addEventListener("click", () => {
    forgetBridgePairingCode(bridgeUrlInput?.value || getBridgeUrl());
    if (pairingInput) pairingInput.value = "";
    forgetPairingButton.hidden = true;
    if (rendererStatus) rendererStatus.textContent = "Saved Bridge pairing code removed.";
  });

  systemChoice?.addEventListener("click", () => {
    invalidateDiscovery();
    disconnectRenderer();
  });

  discover?.addEventListener("click", async () => {
    invalidateDiscovery();
    const generation = discoveryGeneration;
    discover.disabled = true;
    if (rendererStatus) {
      rendererStatus.classList.remove("err");
      rendererStatus.textContent = "Looking for UPnP renderers through the local bridge…";
    }
    try {
      const bridgeUrl = normalizeBridgeUrl(bridgeUrlInput?.value || getBridgeUrl());
      const renderers = await discoverBridgeRenderers(bridgeUrl, pairingInput?.value || undefined);
      if (generation !== discoveryGeneration) return;
      setBridgeUrl(bridgeUrl);
      if (bridgeUrlInput) bridgeUrlInput.value = bridgeUrl;
      if (pairingInput) pairingInput.value = getBridgePairingCode(bridgeUrl);
      if (forgetPairingButton) forgetPairingButton.hidden = !getBridgePairingCode(bridgeUrl);
      showRenderers(renderers, bridgeUrl);
      if (rendererStatus) rendererStatus.textContent = `${renderers.length.toLocaleString()} renderer${renderers.length === 1 ? "" : "s"} found.`;
    } catch (error) {
      if (generation !== discoveryGeneration) return;
      if (rendererStatus) {
        rendererStatus.textContent = error?.message || "The local bridge could not discover a renderer.";
        rendererStatus.classList.add("err");
      }
    } finally {
      if (generation === discoveryGeneration) {
        discover.disabled = false;
        refreshPlaybackSetup(root);
      }
    }
  });

  onLibrarySourceChange((source) => {
    invalidateDiscovery();
    if (source === "navidrome") void restoreOutput();
    refreshPlaybackSetup(root);
  });
  window.addEventListener("music-library-state-change", () => refreshPlaybackSetup(root));
  window.addEventListener("playback-output-change", () => refreshPlaybackSetup(root));
  void restoreOutput();
}

export function bindPlaybackSetup(root = document) {
  if (root.body?.dataset.playbackSetupBound !== "1") {
    root.body.dataset.playbackSetupBound = "1";
    bindPersistentSetup(root);
  }

  const sourceDialog = root.getElementById("sourceDialog");
  const outputDialog = root.getElementById("outputDialog");
  const navidromeDialog = root.getElementById("navidromeDialog");
  const localChoice = root.getElementById("homeSourceLocal");
  const navidromeChoice = root.getElementById("homeSourceNavidrome");
  const rendererChoice = root.getElementById("homeOutputRenderer");
  const compatibility = root.getElementById("openCompatibilityReport");

  if (localChoice?.dataset.bound !== "1") {
    localChoice.dataset.bound = "1";
    localChoice.addEventListener("click", () => {
      if (getActiveLibrarySource() !== "local") setActiveLibrarySource("local");
      else openSettings(sourceDialog, localChoice);
    });
  }
  if (navidromeChoice?.dataset.bound !== "1") {
    navidromeChoice.dataset.bound = "1";
    navidromeChoice.addEventListener("click", () => {
      if (getActiveLibrarySource() !== "navidrome") setActiveLibrarySource("navidrome");
      else openSettings(navidromeDialog, navidromeChoice);
    });
  }
  if (rendererChoice?.dataset.bound !== "1") {
    rendererChoice.dataset.bound = "1";
    rendererChoice.addEventListener("click", () => {
      if (isPhoneBrowser() || getActiveLibrarySource() !== "navidrome") return;
      refreshPlaybackSetup(root);
      openSettings(outputDialog, rendererChoice);
    });
  }
  if (compatibility?.dataset.bound !== "1") {
    compatibility.dataset.bound = "1";
    compatibility.addEventListener("click", () => {
      compatibility.closest("dialog")?.close();
      const source = getActiveLibrarySource();
      const report = root.getElementById(source === "navidrome" ? "showNavidromeInventory" : "showLocalInventory");
      if (report && !report.hidden) report.click();
      else (source === "navidrome" ? navidromeDialog : sourceDialog)?.showModal();
    });
  }

  refreshPlaybackSetup(root);
}
