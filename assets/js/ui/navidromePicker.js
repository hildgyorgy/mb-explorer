import { getActiveLibrarySource } from "../core/librarySource.js";
import { isPhoneBrowser } from "../core/config.js";
import {
  connectNavidrome,
  disconnectNavidrome,
  forgetSavedNavidromeLogin,
  getNavidromeAlbumInventory,
  getNavidromeStatus,
  getNavidromeSummary,
  getSavedNavidromeSettings,
  isNavidromeConnected,
  refreshNavidromeEndpoint,
} from "../services/navidrome.js";
import { SafariTailscaleConnectionError, usesUnencryptedHomeEndpoint } from "../services/navidromeClient.js";

export function bindNavidromePicker(root = document) {
  const dialog = root.getElementById("navidromeDialog");
  const form = root.getElementById("navidromeForm");
  const status = root.getElementById("navidromeStatus");
  const disconnectButton = root.getElementById("disconnectNavidrome");
  const forgetButton = root.getElementById("forgetNavidromeLogin");
  const inventoryButton = root.getElementById("showNavidromeInventory");
  const inventoryDialog = root.getElementById("navidromeInventoryDialog");
  const identifiedList = root.getElementById("navidromeIdentifiedAlbums");
  const untaggedList = root.getElementById("navidromeUntaggedAlbums");
  const homeActive = root.getElementById("navidromeHomeActive");
  const remoteActive = root.getElementById("navidromeRemoteActive");
  if (!dialog || !form || !status || form.dataset.bound === "1") return;
  form.dataset.bound = "1";
  const showConnectionError = (error, message) => {
    status.textContent = message;
    status.classList.add("err");
    if (error instanceof SafariTailscaleConnectionError) {
      const details = status.ownerDocument.createElement("span");
      const help = status.ownerDocument.createElement("a");
      help.href = "./support.html#iphone-private-relay";
      help.target = "_blank";
      help.rel = "noopener";
      help.textContent = "Safari setup help";
      details.append(message, " ", help);
      status.replaceChildren(details);
    }
  };
  const phone = isPhoneBrowser();
  const homeUrlField = form.elements.homeServerUrl;
  const homeUrlWarning = root.getElementById("navidromeHomeHttpWarning");
  const directPlaybackWarning = root.getElementById("navidromeDirectPlaybackWarning");
  const updateHomeUrlWarnings = () => {
    const value = homeUrlField.value;
    if (homeUrlWarning) homeUrlWarning.hidden = !usesUnencryptedHomeEndpoint(value);
    if (directPlaybackWarning) directPlaybackWarning.hidden = !String(value || "").trim();
  };
  homeUrlField.disabled = phone;
  homeUrlField.closest(".navidrome-address-field")?.classList.toggle("is-disabled", phone);
  if (phone) {
    const help = root.getElementById("homeServerUrlHelp");
    if (help) help.textContent = "(Available for UPnP on desktop)";
  }
  updateHomeUrlWarnings();
  homeUrlField.addEventListener("input", updateHomeUrlWarnings);
  homeUrlField.addEventListener("change", updateHomeUrlWarnings);
  const updateActiveBadges = () => {
    const summary = getNavidromeSummary();
    const bothConfigured = !!summary.homeServerUrl && !!summary.serverUrl;
    if (homeActive) homeActive.hidden = !bothConfigured || summary.activeEndpoint !== "local";
    if (remoteActive) remoteActive.hidden = !bothConfigured || summary.activeEndpoint !== "remote";
    status.classList.toggle("is-connected", summary.connected);
  };
  let endpointRefreshTask = null;
  const refreshEndpointWhenOpen = () => {
    if (!dialog.open || !isNavidromeConnected() || endpointRefreshTask) return endpointRefreshTask;
    status.classList.remove("err");
    status.textContent = "Checking Navidrome connections…";
    endpointRefreshTask = refreshNavidromeEndpoint().then(() => {
      status.textContent = getNavidromeStatus();
      updateActiveBadges();
    }).catch((error) => {
      showConnectionError(error, error?.message || "Navidrome is not reachable.");
      updateActiveBadges();
    }).finally(() => { endpointRefreshTask = null; });
    return endpointRefreshTask;
  };
  const openObserver = new MutationObserver(() => {
    if (dialog.open) refreshEndpointWhenOpen();
  });
  openObserver.observe(dialog, { attributes: true, attributeFilter: ["open"] });
  const saved = getSavedNavidromeSettings();
  if (saved) {
    form.elements.serverUrl.value = saved.serverUrl;
    form.elements.homeServerUrl.value = saved.homeServerUrl;
    form.elements.username.value = saved.username;
  }
  status.textContent = getNavidromeStatus();
  if (inventoryButton) inventoryButton.hidden = !isNavidromeConnected();
  if (disconnectButton) disconnectButton.hidden = !isNavidromeConnected();
  if (forgetButton) forgetButton.hidden = !saved?.canRestore;
  updateActiveBadges();
  inventoryButton?.addEventListener("click", () => {
    if (!isNavidromeConnected() || !inventoryDialog || !identifiedList || !untaggedList) return;
    const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
    const byArtistAndTitle = (a, b) => collator.compare(a.artist, b.artist)
      || collator.compare(a.title, b.title)
      || collator.compare(a.mbid, b.mbid);
    const albumInventory = getNavidromeAlbumInventory();
    const identified = albumInventory.filter((album) => album.mbid).sort(byArtistAndTitle);
    const untagged = albumInventory.filter((album) => !album.mbid).sort(byArtistAndTitle);
    root.getElementById("navidromeIdentifiedCount").textContent = String(identified.length);
    root.getElementById("navidromeUntaggedCount").textContent = String(untagged.length);
    const addRows = (list, albums, linked) => {
      list.replaceChildren();
      for (const album of albums) {
        const item = root.createElement("li");
        const name = `${album.artist} — ${album.title}`;
        if (linked) {
          const link = root.createElement("a");
          link.href = `https://musicbrainz.org/release/${album.mbid}`;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.textContent = name;
          item.append(link);
        } else item.textContent = name;
        list.append(item);
      }
    };
    addRows(identifiedList, identified, true);
    addRows(untaggedList, untagged, false);
    inventoryButton.closest("dialog")?.close();
    inventoryDialog.showModal();
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = form.querySelector("button[type=submit]");
    if (submit.disabled) return;
    submit.disabled = true; status.textContent = "Connecting to Navidrome…";
    if (homeActive) homeActive.hidden = true;
    if (remoteActive) remoteActive.hidden = true;
    try {
      const data = new FormData(form);
      const enteredPassword = String(data.get("password") || "");
      const serverUrl = data.get("serverUrl");
      const result = await connectNavidrome({
        serverUrl,
        homeServerUrl: phone ? "" : data.get("homeServerUrl"),
        preserveSavedHomeUrl: phone,
        username: data.get("username"),
        userPassword: enteredPassword,
      });
      if (!result) return;
      status.classList.remove("err");
      status.textContent = getNavidromeStatus();
      if (inventoryButton) inventoryButton.hidden = false;
      if (disconnectButton) disconnectButton.hidden = false;
      if (forgetButton) forgetButton.hidden = false;
      form.elements.password.value = "";
      updateActiveBadges();
    } catch (error) {
      showConnectionError(error, error?.message || "Could not connect to Navidrome.");
    } finally { submit.disabled = false; }
  });
  disconnectButton?.addEventListener("click", () => {
    disconnectNavidrome();
    status.classList.remove("err");
    status.textContent = getNavidromeStatus();
    disconnectButton.hidden = true;
    if (inventoryButton) inventoryButton.hidden = true;
    updateActiveBadges();
    dialog.querySelector(".search-help-close")?.click();
  });
  forgetButton?.addEventListener("click", () => {
    forgetSavedNavidromeLogin();
    form.elements.serverUrl.value = "";
    form.elements.homeServerUrl.value = "";
    form.elements.username.value = "";
    form.elements.password.value = "";
    disconnectButton.hidden = true;
    forgetButton.hidden = true;
    if (inventoryButton) inventoryButton.hidden = true;
    status.classList.remove("err");
    status.textContent = getNavidromeStatus();
    updateActiveBadges();
  });

  if (getActiveLibrarySource() === "navidrome" && saved?.canRestore) {
    status.textContent = "Restoring the saved Navidrome connection…";
    const submit = form.querySelector("button[type=submit]");
    submit.disabled = true;
    connectNavidrome({
      serverUrl: saved.serverUrl,
      homeServerUrl: saved.homeServerUrl,
      username: saved.username,
    }).then((result) => {
      if (!result) return;
      status.classList.remove("err");
      status.textContent = getNavidromeStatus();
      if (inventoryButton) inventoryButton.hidden = false;
      if (disconnectButton) disconnectButton.hidden = false;
      if (forgetButton) forgetButton.hidden = false;
      updateActiveBadges();
    }).catch((error) => {
      showConnectionError(error, error?.message || "Could not restore Navidrome.");
    }).finally(() => { submit.disabled = false; });
  }
}
