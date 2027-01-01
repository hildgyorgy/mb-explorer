import { ensureFullRecording, loadRecordingWorks, renderTrackDetails } from "../features/trackDetails.js";
import { sourceFileDetails } from "./miniPlayer.js";

const fileLabels = { source: "source", format: "format", bitDepth: "bit depth", sampleRate: "sample rate" };

export function createNowPlayingDetails() {
  const element = document.createElement("section");
  element.className = "now-playing-details";
  element.setAttribute("aria-label", "Track information");
  element.tabIndex = 0;
  element.innerHTML = `
    <div class="now-playing-content">
      <header class="now-playing-heading">
        <p class="now-playing-release"><span></span><strong></strong></p>
        <h2></h2>
        <p class="now-playing-number"></p>
      </header>
      <div class="now-playing-body">
        <p class="now-playing-year" hidden></p>
        <div class="now-playing-cover-window">
          <img class="now-playing-cover" hidden>
        </div>
        <div class="now-playing-credits">
          <div class="now-playing-credit-headings">
            <h3>Performers</h3>
            <h3>Creators</h3>
            <h3>Tech Credits</h3>
          </div>
          <div class="now-playing-credit-list" role="region" aria-label="Track credits"></div>
        </div>
        <section class="now-playing-file" hidden>
          <h3>File</h3>
          <dl></dl>
        </section>
      </div>
    </div>`;
  const artist = element.querySelector(".now-playing-release span");
  const release = element.querySelector(".now-playing-release strong");
  const title = element.querySelector("h2");
  const number = element.querySelector(".now-playing-number");
  const year = element.querySelector(".now-playing-year");
  const cover = element.querySelector(".now-playing-cover");
  const credits = element.querySelector(".now-playing-credit-list");
  const file = element.querySelector(".now-playing-file");
  const fileList = file.querySelector("dl");
  let currentEntry;
  let request = 0;

  cover.addEventListener("error", () => { cover.hidden = true; });

  function updateFile(localTrack) {
    fileList.replaceChildren();
    file.hidden = !localTrack;
    if (!localTrack) return;
    const source = !localTrack.file && localTrack.playbackUrl ? "navidrome" : "local";
    const details = sourceFileDetails(localTrack.track, source);
    for (const [field, label] of Object.entries(fileLabels)) {
      if (!details[field]) continue;
      const term = document.createElement("dt");
      const value = document.createElement("dd");
      term.textContent = label;
      value.textContent = details[field];
      fileList.append(term, value);
    }
  }

  async function loadCredits(entry) {
    const activeRequest = ++request;
    credits.innerHTML = '<p class="muted" role="status">Loading credits…</p>';
    let recording = entry.rec;
    let incomplete = false;
    try {
      recording = await ensureFullRecording(recording) || recording;
    } catch {
      incomplete = true;
    }
    if (activeRequest !== request) return;

    const { works, failed } = await loadRecordingWorks(recording);
    if (activeRequest !== request) return;
    let html;
    try {
      html = await renderTrackDetails(recording, works, { showHeadings: true });
    } catch {
      incomplete = true;
      html = await renderTrackDetails(recording, works, { showHeadings: true, includeHierarchy: false });
    }
    if (activeRequest !== request) return;

    credits.innerHTML = html;
    if (incomplete || failed) {
      credits.insertAdjacentHTML("beforeend", `<p class="muted" role="status">Some credits could not be loaded.
        <button type="button" class="request-retry">Try again</button></p>`);
      credits.querySelector(".request-retry").addEventListener("click", () => void loadCredits(entry), { once: true });
    }
  }

  return {
    element,
    setPinnedCredits(pinned) {
      element.tabIndex = pinned ? -1 : 0;
      credits.tabIndex = pinned ? 0 : -1;
    },
    update(entry, coverImages) {
      if (entry === currentEntry) return;
      currentEntry = entry;
      request += 1;
      if (!entry) {
        credits.replaceChildren();
        return;
      }

      const releaseTitle = entry.releaseTitle || entry.localTrack?.album?.album_name || "";
      const releaseArtist = entry.releaseArtist || entry.localTrack?.album?.artist_name || "";
      artist.textContent = releaseArtist;
      release.textContent = releaseTitle;
      year.textContent = entry.releaseYear || entry.localTrack?.album?.release_year || "";
      year.hidden = !year.textContent;
      updateFile(entry.localTrack);
      title.textContent = entry.title || entry.localTrack?.track?.title || "Untitled track";
      const trackNumber = entry.displayNumber ?? entry.pos;
      number.textContent = trackNumber == null ? "" : `Track ${trackNumber}`;
      const image = coverImages?.large || coverImages?.thumb || coverImages?.full;
      cover.alt = releaseTitle ? `${releaseTitle} cover` : "Release cover";
      if (!image) {
        cover.hidden = true;
        cover.removeAttribute("src");
      } else if (cover.getAttribute("src") !== image) {
        cover.hidden = false;
        cover.src = image;
      }
      element.scrollTop = 0;
      credits.scrollTop = 0;
      void loadCredits(entry);
    },
  };
}
