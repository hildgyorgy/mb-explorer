/* ============================================================
   Navigation / loading helpers
   ============================================================ */

import { escHtml } from "../core/util.js";
import { closeSearch } from "../ui/searchController.js";

const $ = (id) => document.getElementById(id);

export function setUrlMbid(mbid) {
  try {
    const u = new URL(window.location.href);
    u.searchParams.set("mbid", mbid);
    history.replaceState({}, "", u.toString());
  } catch {
  }
}

export function setOmniLoadedValue(mbid) {
  const omni = $("omni");
  if (!omni) return;
  omni.value = mbid;
  omni.classList.add("is-loaded");
}

export function createReleaseNavigator({ getOut, loadRelease, loadReleaseVersions, renderReleasePage, onNavigationStart, onReleaseLoaded }) {
  if (typeof loadRelease !== "function") throw new Error("createReleaseNavigator: loadRelease missing");
  if (typeof renderReleasePage !== "function")
    throw new Error("createReleaseNavigator: renderReleasePage missing");

  const resolveOut =
    typeof getOut === "function" ? getOut : () => document.getElementById("out");
  let requestId = 0;

  function cancel() {
    requestId += 1;
  }

  function goByMbid(mbid) {
    return mbid ? navigate(() => mbid) : Promise.resolve(false);
  }

  function goByReleaseGroup(groupId, preferredReleaseId, onLoaded) {
    return navigate(async (isCurrent) => {
      const releases = await loadReleaseVersions(groupId, isCurrent);
      if (!isCurrent()) return "";
      const preferred = releases.find(({ id }) => id === preferredReleaseId);
      const earliest = [...releases].sort((a, b) =>
        String(a.date || "9999").localeCompare(String(b.date || "9999"))
      )[0];
      const mbid = (preferred || earliest)?.id;
      if (!mbid) throw new Error("No releases found in this release group.");
      return mbid;
    }, "Loading releases…", onLoaded);
  }

  async function navigate(resolveMbid, loadingMessage = "Loading release…", onLoaded) {
    const currentId = ++requestId;
    const isCurrent = () => currentId === requestId;

    closeSearch();
    onNavigationStart?.();

    const out = resolveOut();
    if (out) out.innerHTML = `<div class="muted" role="status">${loadingMessage}</div>`;

    try {
      const resolved = resolveMbid(isCurrent);
      const mbid = typeof resolved === "string" ? resolved : await resolved;
      if (!isCurrent()) return false;
      const data = await loadRelease(mbid, isCurrent);
      if (!isCurrent()) return false;

      await renderReleasePage(out, data, isCurrent);
      if (!isCurrent()) return false;

      setOmniLoadedValue(mbid);
      setUrlMbid(mbid);
      onReleaseLoaded?.();
      onLoaded?.();
      return true;
    } catch (e) {
      if (!isCurrent()) return false;
      if (out) {
        out.innerHTML = `<div class="err" role="status">Could not load this release. ${escHtml(e?.message || e)}</div>
          <button type="button" class="request-retry">Try again</button>`;
        out.querySelector(".request-retry").addEventListener("click", () => void navigate(resolveMbid, loadingMessage, onLoaded), { once: true });
      }
      return false;
    }
  }

  return Object.freeze({ goByMbid, goByReleaseGroup, cancel });
}
