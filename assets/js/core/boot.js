/* ============================================================
   Boot helpers (URL → initial load)
   ============================================================ */

import { extractMBID } from "./util.js";

/**
 * If the URL identifies a release, update #omni and load it.
 *
 * @param {Object} opts
 * @param {(mbid:string)=>void} opts.onGoByMbid
 * @returns {boolean} Whether a release load was started.
 */
export function bootFromUrl({ onGoByMbid }) {
  const omni = document.getElementById("omni");
  if (!omni) return false;

  const qs = new URLSearchParams(window.location.search);
  const mbidParam = String(qs.get("mbid") || "").trim();
  if (!mbidParam) return false;

  omni.value = mbidParam;
  omni.classList.remove("is-loaded");

  const mbid = extractMBID(mbidParam);
  if (!mbid) return false;
  onGoByMbid(mbid);
  return true;
}
