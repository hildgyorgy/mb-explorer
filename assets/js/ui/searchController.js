import { CONFIG } from "../core/config.js";
import { STATE, setSearchState } from "../core/state.js";
import { extractMBID, debounce, escAttr, escHtml } from "../core/util.js";
import { searchReleases } from "../services/api.js";
import { searchLocalLibrary } from "../services/localLibrary.js";
import { getActiveLibrarySource } from "../core/librarySource.js";
import { searchNavidromeLibrary } from "../services/navidrome.js";

const $ = (id) => document.getElementById(id);
let searchClickOutsideBound = false;

function renderResultItem(it, i, isActive) {
  const isLibrary = it.source === "local" || it.source === "navidrome";
  const isLocal = it.source === "local";
  return `
    <div class="result ${isLibrary ? "is-library" : ""} ${isLocal ? "is-local" : "is-navidrome"} ${isActive ? "is-active" : ""}" data-i="${escAttr(i)}">
      <img
        class="res-thumb"
        src="${escAttr(`https://coverartarchive.org/release/${it.mbid}/front-250`)}"
        alt=""
        loading="lazy"
        decoding="async"
      />
      <div class="res-text">
        <div class="res-title">
          ${isLibrary ? `<span class="res-local-play" aria-hidden="true"></span>` : ""}
          <span>${escHtml(it.title)}</span>
        </div>
        <div class="sub">${escHtml(it.sub || "")}</div>
      </div>
    </div>
  `;
}

export function openSearch() {
  setSearchState({ open: true });
  const res = $("results");
  if (res) res.hidden = false;
}

export function closeSearch() {
  setSearchState({ open: false, req: STATE.search.req + 1 });
  const res = $("results");
  if (res) res.hidden = true;
}

export function renderSearchResults(items, emptyMessage = "No results") {
  const res = $("results");
  if (!res) return;

  setSearchState({
    items: Array.isArray(items) ? items : [],
    active: 0,
  });

  if (!STATE.search.items.length) {
    res.innerHTML = `<div class="result result-message"><span class="muted">${escHtml(emptyMessage)}</span></div>`;
    return;
  }

  res.innerHTML = STATE.search.items
    .map((it, i) => renderResultItem(it, i, i === 0))
    .join("");
  res.querySelectorAll("img.res-thumb").forEach((img) => {
    img.addEventListener("error", () => {
      const empty = document.createElement("span");
      empty.className = "res-thumb is-empty";
      empty.setAttribute("aria-hidden", "true");
      img.replaceWith(empty);
    }, { once: true });
  });
}

export function setActiveResult(i) {
  const res = $("results");
  if (!res) return;
  const n = STATE.search.items.length;
  if (!n) return;

  setSearchState({ active: Math.max(0, Math.min(i, n - 1)) });

  Array.from(res.querySelectorAll(".result")).forEach((el) => {
    el.classList.toggle("is-active", Number(el.dataset.i) === STATE.search.active);
  });

  const activeEl = res.querySelector(`.result[data-i="${STATE.search.active}"]`);
  if (activeEl) activeEl.scrollIntoView({ block: "nearest" });
}

/* SearchController: csak UI + keresés + választás.
 * A tényleges “load MBID” műveletet kívülről injektáljuk: onGoByMbid(mbid)
 */
export function createSearchController({ onGoByMbid }) {
  let omni = null;
  let goBtn = null;
  let resEl = null;

  const getInputValue = () => String(omni?.value || "").trim();

  const runSearch = debounce(async (val, requestId) => {
    const isCurrent = () => requestId === STATE.search.req;
    if (!isCurrent()) return;
    const librarySearch = Promise.resolve(getActiveLibrarySource() === "navidrome"
      ? searchNavidromeLibrary(val, CONFIG.SEARCH_LIMIT)
      : searchLocalLibrary(val, CONFIG.SEARCH_LIMIT)).then((items) => {
      if (isCurrent() && items.length) renderSearchResults(items);
      return items;
    });

    const remoteSearch = searchReleases(val, CONFIG.SEARCH_LIMIT, isCurrent).catch((error) => {
      if (!isCurrent()) return [];
      if (error.status !== 429 && error.status !== 503 && !(error instanceof TypeError)) throw error;
      return searchReleases(val, CONFIG.SEARCH_LIMIT, isCurrent);
    });
    const [library, remote] = await Promise.allSettled([librarySearch, remoteSearch]);
    if (!isCurrent()) return;

    const libraryItems = library.value || [];
    if (remote.status === "rejected") {
      const { status } = remote.reason;
      renderSearchResults(libraryItems, status === 429 || status === 503
        ? "MusicBrainz is busy. Please try again in a moment."
        : "MusicBrainz search is unavailable. Please try again.");
      return;
    }

    const remoteItems = remote.value;
    const remoteByMbid = new Map(remoteItems.map((item) => [item.mbid, item]));
    const enrichedLocalItems = libraryItems.map((item) => ({
      ...item,
      sub: item.sub || remoteByMbid.get(item.mbid)?.sub || "",
    }));
    const seen = new Set(enrichedLocalItems.map((item) => item.mbid));
    const merged = enrichedLocalItems.concat(
      remoteItems.filter((item) => !seen.has(item.mbid))
    );
    renderSearchResults(merged.slice(0, CONFIG.SEARCH_LIMIT));
  }, CONFIG.SEARCH_DEBOUNCE_MS);

  function scheduleSearch() {
    const val = getInputValue();
    if (extractMBID(val)) {
      closeSearch();
      return;
    }

    const requestId = STATE.search.req + 1;
    setSearchState({ req: requestId });
    const letterCount = val.match(/\p{L}/gu)?.length ?? 0;
    const canSearch = letterCount >= CONFIG.SEARCH_MIN_LETTERS;
    renderSearchResults([], canSearch ? "Searching…" : `type ${CONFIG.SEARCH_MIN_LETTERS} or more letters to start search`);
    openSearch();
    if (canSearch) runSearch(val, requestId);
  }

  function pickActiveOrFirst() {
    const it = STATE.search.items[STATE.search.active] || STATE.search.items[0] || null;
    return it?.mbid || "";
  }

  async function goByInput() {
    const val = getInputValue();
    if (!val) return;
    const mbid = extractMBID(val) || pickActiveOrFirst();
    if (mbid) await onGoByMbid(mbid);
  }

  function bindUIOnce() {
    if (!omni || !resEl) return;

    if (omni.dataset.bound_searchctrl === "1") return;
    omni.dataset.bound_searchctrl = "1";

    omni.addEventListener("pointerdown", (e) => {
      if (document.activeElement !== omni) {
        e.preventDefault();
        omni.focus();
        setTimeout(() => omni.select(), 0);
      }
    });

    omni.addEventListener("focus", () => {
      setTimeout(() => omni.select(), 0);

      scheduleSearch();
    });

    omni.addEventListener("input", () => {
      omni.classList.remove("is-loaded");
      scheduleSearch();
    });

    omni.addEventListener("paste", () => {
      setTimeout(async () => {
        const val = getInputValue();
        const mbid = extractMBID(val);
        if (mbid) await onGoByMbid(mbid);
      }, 0);
    });

    omni.addEventListener("keydown", async (e) => {
      if (e.key === "ArrowDown") {
        if (!STATE.search.open) openSearch();
        e.preventDefault();
        setActiveResult(STATE.search.active + 1);
        return;
      }
      if (e.key === "ArrowUp") {
        if (!STATE.search.open) openSearch();
        e.preventDefault();
        setActiveResult(STATE.search.active - 1);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        closeSearch();
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        await goByInput();
      }
    });

    resEl.addEventListener("click", async (e) => {
      const item = e.target.closest(".result");
      if (!item) return;
      const idx = Number(item.dataset.i);
      if (Number.isFinite(idx)) setActiveResult(idx);

      const it = STATE.search.items[idx];
      if (it?.mbid) await onGoByMbid(it.mbid);
    });

    resEl.addEventListener("mousemove", (e) => {
      const item = e.target.closest(".result");
      if (!item) return;
      const idx = Number(item.dataset.i);
      if (Number.isFinite(idx)) setActiveResult(idx);
    });

    resEl.addEventListener("mousedown", (e) => e.preventDefault());

    goBtn?.addEventListener("click", async () => {
      await goByInput();
    });

    // click-outside closes (guarded once)
    if (!searchClickOutsideBound) {
      searchClickOutsideBound = true;

      document.addEventListener("click", (e) => {
        if (!STATE.search.open) return;

        const omniNow = document.getElementById("omni");
        const resNow = document.getElementById("results");
        if (!omniNow || !resNow) return;

        const searchWrap = omniNow.closest(".search") || omniNow.parentElement;
        if (searchWrap && searchWrap.contains(e.target)) return;
        if (resNow.contains(e.target)) return;

        closeSearch();
      });
    }
  }

  function init() {
    omni = document.getElementById("omni");
    goBtn = document.getElementById("go");
    resEl = document.getElementById("results");
    if (!omni || !resEl) return;

    bindUIOnce();
  }

  function reset() {
    closeSearch();
    setSearchState({ items: [], active: 0 });
    resEl?.replaceChildren();
    if (omni) {
      omni.value = "";
      omni.classList.remove("is-loaded");
    }
  }

  return Object.freeze({ init, reset });
}
