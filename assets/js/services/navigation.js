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

export function createReleaseNavigator({ getOut, loadRelease, renderReleasePage }) {
  if (typeof loadRelease !== "function") throw new Error("createReleaseNavigator: loadRelease missing");
  if (typeof renderReleasePage !== "function")
    throw new Error("createReleaseNavigator: renderReleasePage missing");

  const resolveOut =
    typeof getOut === "function" ? getOut : () => document.getElementById("out");
  let requestId = 0;

  function cancel() {
    requestId += 1;
  }

  async function goByMbid(mbid) {
    if (!mbid) return false;
    const currentId = ++requestId;
    const isCurrent = () => currentId === requestId;

    closeSearch();

    const out = resolveOut();
    if (out) out.innerHTML = `<div class="muted">Loading…</div>`;

    try {
      const data = await loadRelease(mbid);
      if (!isCurrent()) return false;

      await renderReleasePage(out, data, isCurrent);
      if (!isCurrent()) return false;

      setOmniLoadedValue(mbid);
      setUrlMbid(mbid);
      return true;
    } catch (e) {
      if (!isCurrent()) return false;
      if (out) {
        out.innerHTML = `<div class="err">Error: ${escHtml(e?.message || e)}</div>`;
      }
      return false;
    }
  }

  return Object.freeze({ goByMbid, cancel });
}
