/* ============================================================
   Browser and remote playback
   ============================================================ */

import { getActiveLibrarySource, onLibrarySourceChange } from "../core/librarySource.js";
import { getRenderer, setCurrentAndNext, setNext, playRenderer, callRenderer, getRendererState, stopBridgeRenderer, seekBridgeRenderer, didlMetadata } from "../services/upnpRenderer.js";
import { playbackSource, isSamePlaybackTrack } from "./playbackTrack.js";
import { createMiniPlayer, ICONS, formatTime, formatSource, formatArtistAlbum } from "../ui/miniPlayer.js";
import { createMediaSessionController } from "./mediaSession.js";
import { bindMiniPlayerVolume } from "../ui/miniPlayerVolume.js";

const audio = new Audio();
let objectUrl = "";
let currentIndex = -1;
let currentOut = null;
let currentTracks = [];
let viewedTracks = [];
let miniPlayer = null;
let viewedCoverImages = null;
let currentCoverImages = null;
let remotePlaying = false;
let remoteStateTimer = null;
let remotePollInFlight = false;
let remoteQueuePending = null;
let bridgeManagesQueue = false;
let remoteCurrentTime = 0;
let remoteDuration = 0;
let activeRemoteRenderer = null;
let activeLocalSource = null;
let remoteSessionId = 0;
let pendingRemoteStop = Promise.resolve();
let remoteCommandInFlight = Promise.resolve();
let remoteSeekPreview = null;
let volumeControl = null;
const mediaSession = createMediaSessionController(audio, {
  getCurrentIndex: () => currentIndex,
  onPrevious: playPreviousLocalTrack,
  onNext: playNextLocalTrack,
});

function remotePlaybackEnabled(entry) {
  return getActiveLibrarySource() === "navidrome" &&
    getRenderer()?.mode === "bridge" &&
    !!entry?.localTrack?.playbackUrl;
}

function remoteItem(entry) {
  const track = entry.localTrack?.track || {};
  const album = entry.localTrack?.album || {};
  const uri = entry.localTrack.playbackUrl;
  const rendererUri = entry.localTrack.rendererPlaybackUrl || "";
  return {
    uri,
    ...(rendererUri ? { rendererUri } : {}),
    metadata: didlMetadata({
      id: track.providerItemId || track.track_mbid || track.recording_mbid || uri,
      title: entry.title || track.title || "Navidrome track",
      artist: entry.artist || album.artist_name || track.artist || "",
      album: album.album_name || track.album || "",
      mime: track.contentType || "audio/flac",
      duration: didlDuration(track.duration),
    }, uri),
  };
}

async function seekRemoteTrack(seconds) {
  const remote = activeRemoteRenderer;
  if (!remote || remoteQueuePending !== null || !Number.isFinite(seconds)) return;
  const sessionId = remoteSessionId;
  try {
    const request = seekBridgeRenderer(remote, seconds);
    remoteCommandInFlight = request.catch(() => {});
    await request;
    if (sessionId === remoteSessionId) remoteCurrentTime = seconds;
  } catch (error) {
    console.warn("Could not seek on remote renderer:", error);
  }
  if (sessionId === remoteSessionId) syncMiniPlayer();
}

function didlDuration(value) {
  const seconds = Math.round(Number(value));
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  return `${hours}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}

function formatOutput(entry) {
  if (remotePlaybackEnabled(entry)) {
    return `UPNP • ${getRenderer()?.friendlyName || "Renderer"}`;
  }
  return "SYSTEM AUDIO";
}

function ensureMiniPlayer() {
  if (miniPlayer?.isConnected) return miniPlayer;

  miniPlayer = createMiniPlayer();

  miniPlayer.addEventListener("click", async (event) => {
    const action = event.target.closest("[data-player-action]")?.dataset.playerAction;
    if (action === "previous") playPreviousLocalTrack();
    if (action === "next") playNextLocalTrack();
    if (action === "toggle") {
      if (playbackSource(currentTracks[currentIndex])) await playIndex(currentIndex);
      else {
        const firstPlayableIndex = viewedTracks.findIndex((entry) => playbackSource(entry));
        if (firstPlayableIndex >= 0) await playViewedIndex(firstPlayableIndex);
      }
    }
  });

  miniPlayer.querySelector(".mini-player-progress").addEventListener("input", (event) => {
    const nextTime = Number(event.target.value);
    if (!Number.isFinite(nextTime)) return;
    if (remotePlaybackEnabled(currentTracks[currentIndex])) remoteSeekPreview = nextTime;
    else audio.currentTime = nextTime;
  });
  miniPlayer.querySelector(".mini-player-progress").addEventListener("change", (event) => {
    if (!remotePlaybackEnabled(currentTracks[currentIndex])) return;
    const nextTime = Number(event.target.value);
    remoteSeekPreview = null;
    seekRemoteTrack(nextTime);
  });

  volumeControl = bindMiniPlayerVolume(miniPlayer);

  document.body.appendChild(miniPlayer);
  return miniPlayer;
}

function syncMiniPlayer() {
  const player = ensureMiniPlayer();
  const entry = currentTracks[currentIndex];
  const hasTrack = currentIndex >= 0 && !!playbackSource(entry);
  const playableTrackCount = viewedTracks.reduce(
    (count, item) => count + (playbackSource(item) ? 1 : 0),
    0
  );
  const hasPlayableTracks = playableTrackCount > 0;
  const shouldShowPlayer = hasTrack || hasPlayableTracks;

  player.hidden = !shouldShowPlayer;
  document.body.classList.toggle("has-mini-player", shouldShowPlayer);
  if (!shouldShowPlayer) {
    volumeControl.close();
    return;
  }

  const volumeAvailable = hasTrack && remotePlaybackEnabled(entry) && !!getRenderer()?.renderingControlUrl;
  volumeControl.setAvailable(volumeAvailable);

  const isPlaying = hasTrack && (remotePlaybackEnabled(entry) ? remotePlaying : (!audio.paused && !audio.ended));
  const toggle = player.querySelector(".mini-player-toggle");
  toggle.innerHTML = isPlaying ? ICONS.pause : ICONS.play;
  toggle.setAttribute("aria-label", isPlaying ? "Pause" : "Play");

  const previous = player.querySelector('[data-player-action="previous"]');
  const next = player.querySelector('[data-player-action="next"]');
  previous.disabled = !hasTrack;
  next.disabled = !hasTrack;

  const progress = player.querySelector(".mini-player-progress");
  progress.disabled = !hasTrack;

  if (!hasTrack) {
    player.querySelector(".mini-player-title").textContent = "Ready to play";
    player.querySelector(".mini-player-artist").textContent =
      `${playableTrackCount.toLocaleString()} available ${playableTrackCount === 1 ? "track" : "tracks"}`;
    player.querySelector(".mini-player-quality").textContent = "";
    player.querySelector(".mini-player-output").textContent = "";
    progress.max = "0";
    progress.value = "0";
    progress.style.setProperty("--player-progress", "0%");
    const time = player.querySelector(".mini-player-time");
    time.textContent = "0:00 / 0:00";
    time.dataset.currentTime = "0:00";
    return;
  }

  player.querySelector(".mini-player-title").textContent =
    entry.title || entry.localTrack.track?.title || entry.localTrack.file?.name || "";
  player.querySelector(".mini-player-artist").textContent =
    formatArtistAlbum(entry);
  player.querySelector(".mini-player-quality").textContent =
    formatSource(entry.localTrack.track, getActiveLibrarySource());
  player.querySelector(".mini-player-output").textContent = formatOutput(entry);

  const duration = remotePlaybackEnabled(entry) ? remoteDuration : (Number.isFinite(audio.duration) ? audio.duration : 0);
  const currentTime = remotePlaybackEnabled(entry) ? (remoteSeekPreview ?? remoteCurrentTime) : (Number.isFinite(audio.currentTime) ? audio.currentTime : 0);
  progress.max = String(duration);
  progress.value = String(Math.min(currentTime, duration || currentTime));
  progress.style.setProperty(
    "--player-progress",
    duration ? `${(currentTime / duration) * 100}%` : "0%"
  );
  const time = player.querySelector(".mini-player-time");
  time.textContent = `${formatTime(currentTime)} / ${formatTime(duration)}`;
  time.dataset.currentTime = formatTime(currentTime);
}

function releaseObjectUrl() {
  if (!objectUrl) return;
  URL.revokeObjectURL(objectUrl);
  objectUrl = "";
}

function syncPlayerUi() {
  if (currentOut) {
    const activeEntry = currentTracks[currentIndex];

    currentOut.querySelectorAll(".track-play").forEach((button) => {
      const index = Number(button.dataset.playTrack);
      const viewedEntry = viewedTracks[index];
      const isCurrent = isSamePlaybackTrack(activeEntry, viewedEntry);
      const isPlaying = isCurrent && (remotePlaybackEnabled(activeEntry)
        ? remotePlaying : !audio.paused && !audio.ended);
      const row = button.closest("tr.track");

      button.classList.toggle("is-current", isCurrent);
      button.classList.toggle("is-playing", isPlaying);
      button.setAttribute("aria-label", isPlaying ? "Pause track" : "Play track");
      button.setAttribute("title", isPlaying ? "Pause" : "Play");
      row?.classList.toggle("is-current", isCurrent);
      row?.classList.toggle("is-playing", isPlaying);
    });
  }
  syncMiniPlayer();
}

function clearCurrentPlayback() {
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
  releaseObjectUrl();
  currentIndex = -1;
  activeLocalSource = null;
  syncPlayerUi();
  mediaSession.setPlaybackState("none");
  mediaSession.clearMetadata();
}

async function playIndex(index) {
  const entry = currentTracks[index];
  const source = playbackSource(entry);
  if (!source) return;

  if (remotePlaybackEnabled(entry)) {
    await pendingRemoteStop;
    if (!remotePlaybackEnabled(entry)) return;
    if (currentIndex === index) {
      try {
        if (remotePlaying) { await callRenderer("Pause"); remotePlaying = false; }
        else { await playRenderer(); remotePlaying = true; }
      } catch (error) { console.warn("Could not control remote renderer:", error); }
      syncPlayerUi();
      return;
    }
    const nextEntry = currentTracks.slice(index + 1).find((item) => remotePlaybackEnabled(item));
    const remoteItems = currentTracks.slice(index).filter((item) => remotePlaybackEnabled(item)).map(remoteItem);
    const sessionId = ++remoteSessionId;
    activeRemoteRenderer = { ...getRenderer() };
    remoteQueuePending = sessionId;
    audio.pause();
    const queueRequest = setCurrentAndNext(remoteItem(entry), nextEntry ? remoteItem(nextEntry) : null, remoteItems);
    remoteCommandInFlight = queueRequest.catch(() => {});
    let queueResult;
    try {
      queueResult = await queueRequest;
    } catch (error) {
      console.warn("Could not set the remote playback queue:", error);
      return;
    } finally {
      if (remoteQueuePending === sessionId) remoteQueuePending = null;
    }
    if (sessionId !== remoteSessionId) return;
    bridgeManagesQueue = queueResult?.bridgeManagesQueue === true;
    activeLocalSource = null;
    currentIndex = index;
    remotePlaying = false;
    remoteCurrentTime = 0;
    remoteDuration = 0;
    remoteSeekPreview = null;
    startRemoteStatePolling();
    syncPlayerUi();
    mediaSession.updateMetadata(entry, currentCoverImages);
    try {
      const playRequest = playRenderer();
      remoteCommandInFlight = playRequest.catch(() => {});
      await playRequest;
      if (sessionId === remoteSessionId) remotePlaying = true;
    }
    catch (error) { console.warn("Could not start remote playback:", error); }
    if (sessionId !== remoteSessionId) return;
    syncPlayerUi();
    return;
  }

  if (currentIndex === index) {
    try {
      if (audio.paused) await audio.play();
      else audio.pause();
    } catch (error) {
      console.warn("Could not resume local track:", error);
      clearCurrentPlayback();
    }
    return;
  }

  audio.pause();
  releaseObjectUrl();

  objectUrl = source.kind === "file" ? URL.createObjectURL(source.value) : "";
  currentIndex = index;
  activeLocalSource = getActiveLibrarySource();
  audio.src = source.kind === "file" ? objectUrl : source.value;
  syncPlayerUi();
  mediaSession.updateMetadata(entry, currentCoverImages);

  try {
    await audio.play();
  } catch (error) {
    console.warn("Could not play local track:", error);
    clearCurrentPlayback();
  }
}

function startRemoteStatePolling() {
  if (remoteStateTimer) return;
  remoteStateTimer = window.setInterval(async () => {
    if (!activeRemoteRenderer || currentIndex < 0 || remoteQueuePending !== null || remotePollInFlight) return;
    const sessionId = remoteSessionId;
    remotePollInFlight = true;
    try {
      const state = await getRendererState();
      if (sessionId !== remoteSessionId) return;
      remotePlaying = state.CurrentTransportState === "PLAYING";
      remoteCurrentTime = parseClock(state.RelTime);
      remoteDuration = parseClock(state.TrackDuration);
      const remoteUri = state.CurrentURI || "";
      const remoteIndex = currentTracks.findIndex((item) => item?.localTrack?.playbackUrl === remoteUri);
      if (remoteIndex >= 0 && remoteIndex !== currentIndex) {
        currentIndex = remoteIndex;
        if (!bridgeManagesQueue) {
          // Previously released Bridges still rely on the client at a transition.
          const nextEntry = currentTracks.slice(remoteIndex + 1).find((item) => remotePlaybackEnabled(item));
          if (nextEntry) {
            const nextRequest = setNext(remoteItem(nextEntry));
            remoteCommandInFlight = nextRequest.catch(() => {});
            try { await nextRequest; }
            catch (error) { console.debug("Could not prepare the next remote track:", error); }
            if (sessionId !== remoteSessionId) return;
          }
          if (state.CurrentTransportState === "STOPPED") {
            try {
              const playRequest = playRenderer();
              remoteCommandInFlight = playRequest.catch(() => {});
              await playRequest;
              if (sessionId === remoteSessionId) remotePlaying = true;
            } catch (error) { console.debug("Could not resume remote queue:", error); }
            if (sessionId !== remoteSessionId) return;
          }
        }
        mediaSession.updateMetadata(currentTracks[remoteIndex], currentCoverImages);
      }
      syncPlayerUi();
    } catch (error) { console.debug("Remote renderer state unavailable:", error); }
    finally { remotePollInFlight = false; }
  }, 1000);
}

function handlePlaybackContextChange() {
  const selected = getRenderer();
  const source = getActiveLibrarySource();
  const previous = activeRemoteRenderer;
  if (previous) {
    const sameRenderer = source === "navidrome" && selected?.mode === "bridge" &&
      selected.id === previous.id && selected.bridgeUrl === previous.bridgeUrl;
    if (sameRenderer) return;
    activeRemoteRenderer = null;
    remoteSessionId += 1;
    window.clearInterval(remoteStateTimer);
    remoteStateTimer = null;
    remotePlaying = false;
    remoteCurrentTime = 0;
    remoteDuration = 0;
    remoteSeekPreview = null;
    clearCurrentPlayback();
    pendingRemoteStop = remoteCommandInFlight.then(() => stopBridgeRenderer(previous)).catch((error) => {
      console.warn("Could not stop the previous UPnP renderer:", error);
    });
    return;
  }
  if (currentIndex >= 0 && activeLocalSource &&
      (source !== activeLocalSource || (source === "navidrome" && selected?.mode === "bridge"))) {
    clearCurrentPlayback();
  }
}

function parseClock(value) {
  const parts = String(value || "").split(":").map(Number);
  if (parts.length !== 3 || parts.some((part) => !Number.isFinite(part))) return 0;
  return parts[0] * 3600 + parts[1] * 60 + parts[2];
}

async function playViewedIndex(index) {
  const entry = viewedTracks[index];
  const source = playbackSource(entry);
  if (!source) return;

  const activeEntry = currentTracks[currentIndex];
  if (isSamePlaybackTrack(activeEntry, entry)) {
    await playIndex(currentIndex);
    return;
  }

  audio.pause();
  releaseObjectUrl();
  currentTracks = [...viewedTracks];
  currentCoverImages = viewedCoverImages;
  currentIndex = -1;
  await playIndex(index);
}

function playNextLocalTrack() {
  for (let index = currentIndex + 1; index < currentTracks.length; index += 1) {
    if (playbackSource(currentTracks[index])) {
      playIndex(index);
      return;
    }
  }

  clearCurrentPlayback();
}

function playPreviousLocalTrack() {
  const remote = remotePlaybackEnabled(currentTracks[currentIndex]);
  if ((remote ? remoteCurrentTime : audio.currentTime) > 3) {
    if (remote) seekRemoteTrack(0);
    else audio.currentTime = 0;
    return;
  }
  for (let index = currentIndex - 1; index >= 0; index -= 1) {
    if (playbackSource(currentTracks[index])) {
      playIndex(index);
      return;
    }
  }
  if (remote) seekRemoteTrack(0);
  else audio.currentTime = 0;
}

audio.addEventListener("play", () => {
  syncPlayerUi();
  mediaSession.setPlaybackState("playing");
});
audio.addEventListener("pause", () => {
  syncPlayerUi();
  mediaSession.setPlaybackState(currentIndex >= 0 ? "paused" : "none");
});
audio.addEventListener("ended", playNextLocalTrack);
audio.addEventListener("timeupdate", () => {
  syncMiniPlayer();
  mediaSession.updatePositionState();
});
audio.addEventListener("durationchange", syncMiniPlayer);
audio.addEventListener("loadedmetadata", () => {
  syncMiniPlayer();
  mediaSession.updatePositionState();
});

mediaSession.bindActions();
onLibrarySourceChange(handlePlaybackContextChange);
window.addEventListener("playback-output-change", handlePlaybackContextChange);

export function bindTrackPlayback(out, flatTracks, coverImages = null) {
  currentOut = out;
  viewedTracks = flatTracks;
  viewedCoverImages = coverImages || null;

  // First-ever play on a freshly loaded page: nothing is queued yet, so the
  // playing queue's cover should track what's on screen until playback starts.
  if (currentIndex < 0) currentCoverImages = viewedCoverImages;

  out.querySelectorAll(".track-play").forEach((button) => {
    button.addEventListener("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();

      const index = Number(button.dataset.playTrack);
      if (Number.isInteger(index)) await playViewedIndex(index);
    });
  });

  syncPlayerUi();
}

export function leaveTrackPlaybackView() {
  currentOut = null;
  viewedTracks = [];
  syncMiniPlayer();
}
