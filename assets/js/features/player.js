/* ============================================================
   Browser and remote playback
   ============================================================ */

import { getActiveLibrarySource, onLibrarySourceChange } from "../core/librarySource.js";
import { getRenderer, setCurrentAndNext, setNext, playRenderer, callRenderer, getRendererState, seekBridgeRenderer } from "../services/upnpRenderer.js";
import { playbackSource, isSamePlaybackTrack } from "./playbackTrack.js";
import { createMiniPlayer, ICONS, formatTime, formatSource, formatArtistAlbum } from "../ui/miniPlayer.js";
import { createMediaSessionController } from "./mediaSession.js";
import { bindMiniPlayerVolume } from "../ui/miniPlayerVolume.js";
import { nextRemoteItem, readRemoteState, remoteQueue } from "./remotePlayback.js";
import { createBrowserAudioSource } from "./browserAudioSource.js";
import { createRemoteStatePoller } from "./remoteStatePoller.js";
import { createRemotePlaybackCommands } from "./remotePlaybackCommands.js";

const audio = new Audio();
const browserAudio = createBrowserAudioSource(audio);
const remoteCommands = createRemotePlaybackCommands();
let currentIndex = -1;
let currentOut = null;
let currentTracks = [];
let viewedTracks = [];
let miniPlayer = null;
let viewedCoverImages = null;
let currentCoverImages = null;
let remotePlaying = false;
let remoteQueuePending = null;
let bridgeManagesQueue = false;
let remoteCurrentTime = 0;
let remoteDuration = 0;
let activeRemoteRenderer = null;
let waitingRemoteStart = null;
let activeLocalSource = null;
let playRequestId = 0;
let remoteSessionId = 0;
let remoteSeekPreview = null;
let volumeControl = null;
const mediaSession = createMediaSessionController(audio, {
  getCurrentIndex: () => currentIndex,
  onPrevious: playPreviousTrack,
  onNext: playNextTrack,
});
const remoteStatePoller = createRemoteStatePoller({
  canPoll: () => !!activeRemoteRenderer && currentIndex >= 0 && remoteQueuePending === null,
  sessionId: () => remoteSessionId,
  readState: getRendererState,
  onState: applyRemoteState,
});

function remotePlaybackEnabled(entry) {
  return getActiveLibrarySource() === "navidrome" &&
    getRenderer()?.mode === "bridge" &&
    !!entry?.localTrack?.playbackUrl;
}

function matchesRemoteOutput(target, selected, source) {
  return source === "navidrome" && selected?.mode === "bridge" &&
    selected.id === target.id && selected.bridgeUrl === target.bridgeUrl;
}

async function seekRemoteTrack(seconds) {
  const remote = activeRemoteRenderer;
  if (!remote || remoteQueuePending !== null || !Number.isFinite(seconds)) return;
  const sessionId = remoteSessionId;
  try {
    await remoteCommands.track(seekBridgeRenderer(remote, seconds));
    if (sessionId === remoteSessionId) remoteCurrentTime = seconds;
  } catch (error) {
    console.warn("Could not seek on remote renderer:", error);
  }
  if (sessionId === remoteSessionId) syncMiniPlayer();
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
    if (action === "previous") playPreviousTrack();
    if (action === "next") playNextTrack();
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
  playRequestId += 1;
  waitingRemoteStart = null;
  browserAudio.clear();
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

  const requestId = ++playRequestId;
  waitingRemoteStart = null;
  if (remotePlaybackEnabled(entry)) {
    // Keep only the latest request while the output stops or its queue changes.
    const request = { ...getRenderer() };
    waitingRemoteStart = request;
    const previousQueue = remoteQueuePending;
    await remoteCommands.waitForStop();
    if (waitingRemoteStart !== request) return;
    if (previousQueue) {
      await Promise.allSettled([previousQueue]);
      if (waitingRemoteStart !== request) return;
    }
    waitingRemoteStart = null;
    // A previous queue write may have moved the renderer off the current track.
    if (currentIndex === index && !previousQueue) {
      const sessionId = remoteSessionId;
      const playing = !remotePlaying;
      try {
        await remoteCommands.track(playing ? playRenderer() : callRenderer("Pause"));
        if (sessionId === remoteSessionId) remotePlaying = playing;
      } catch (error) { console.warn("Could not control remote renderer:", error); }
      if (sessionId === remoteSessionId) syncPlayerUi();
      return;
    }
    const queue = remoteQueue(currentTracks, index, remotePlaybackEnabled);
    const sessionId = ++remoteSessionId;
    activeRemoteRenderer = { ...getRenderer() };
    audio.pause();
    const queueRequest = remoteCommands.track(setCurrentAndNext(queue.current, queue.next, queue.items));
    remoteQueuePending = queueRequest;
    let queueResult;
    try {
      queueResult = await queueRequest;
    } catch (error) {
      console.warn("Could not set the remote playback queue:", error);
      return;
    } finally {
      if (remoteQueuePending === queueRequest) remoteQueuePending = null;
    }
    if (sessionId !== remoteSessionId || requestId !== playRequestId) return;
    bridgeManagesQueue = queueResult?.bridgeManagesQueue === true;
    activeLocalSource = null;
    currentIndex = index;
    remotePlaying = false;
    remoteCurrentTime = 0;
    remoteDuration = 0;
    remoteSeekPreview = null;
    remoteStatePoller.start();
    syncPlayerUi();
    mediaSession.updateMetadata(entry, currentCoverImages);
    try {
      await remoteCommands.track(playRenderer());
      if (sessionId === remoteSessionId) remotePlaying = true;
    }
    catch (error) { console.warn("Could not start remote playback:", error); }
    if (sessionId !== remoteSessionId) return;
    syncPlayerUi();
    return;
  }

  const resuming = currentIndex === index;
  if (!resuming) {
    browserAudio.prepare();
    currentIndex = index;
    activeLocalSource = getActiveLibrarySource();
    browserAudio.setSource(source);
    syncPlayerUi();
    mediaSession.updateMetadata(entry, currentCoverImages);
  }

  try {
    if (resuming && !audio.paused) audio.pause();
    else await audio.play();
  } catch (error) {
    if (requestId !== playRequestId) return;
    console.warn(resuming ? "Could not resume local track:" : "Could not play local track:", error);
    clearCurrentPlayback();
  }
}

async function applyRemoteState(state, isCurrent) {
  const remoteState = readRemoteState(state, currentTracks);
  remotePlaying = remoteState.playing;
  remoteCurrentTime = remoteState.currentTime;
  remoteDuration = remoteState.duration;
  const remoteIndex = remoteState.index;
  if (remoteIndex >= 0 && remoteIndex !== currentIndex) {
    currentIndex = remoteIndex;
    if (!bridgeManagesQueue) {
      // Previously released Bridges still rely on the client at a transition.
      const nextItem = nextRemoteItem(currentTracks, remoteIndex, remotePlaybackEnabled);
      if (nextItem) {
        try { await remoteCommands.track(setNext(nextItem)); }
        catch (error) { console.debug("Could not prepare the next remote track:", error); }
        if (!isCurrent()) return;
      }
      if (remoteState.stopped) {
        try {
          await remoteCommands.track(playRenderer());
          if (isCurrent()) remotePlaying = true;
        } catch (error) { console.debug("Could not resume remote queue:", error); }
        if (!isCurrent()) return;
      }
    }
    mediaSession.updateMetadata(currentTracks[remoteIndex], currentCoverImages);
  }
  syncPlayerUi();
}

function handlePlaybackContextChange() {
  const selected = getRenderer();
  const source = getActiveLibrarySource();
  if (waitingRemoteStart && !matchesRemoteOutput(waitingRemoteStart, selected, source)) {
    waitingRemoteStart = null;
  }
  const previous = activeRemoteRenderer;
  if (previous) {
    if (matchesRemoteOutput(previous, selected, source)) return;
    activeRemoteRenderer = null;
    remoteSessionId += 1;
    remoteStatePoller.stop();
    remotePlaying = false;
    remoteCurrentTime = 0;
    remoteDuration = 0;
    remoteSeekPreview = null;
    clearCurrentPlayback();
    remoteCommands.stop(previous);
    return;
  }
  if (currentIndex >= 0 && activeLocalSource &&
      (source !== activeLocalSource || (source === "navidrome" && selected?.mode === "bridge"))) {
    clearCurrentPlayback();
  }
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

  browserAudio.prepare();
  currentTracks = [...viewedTracks];
  currentCoverImages = viewedCoverImages;
  currentIndex = -1;
  await playIndex(index);
}

function playNextTrack() {
  const remote = remotePlaybackEnabled(currentTracks[currentIndex]);
  const isPlayable = remote ? remotePlaybackEnabled : playbackSource;
  for (let index = currentIndex + 1; index < currentTracks.length; index += 1) {
    if (isPlayable(currentTracks[index])) {
      playIndex(index);
      return;
    }
  }

  if (!remote) clearCurrentPlayback();
}

function playPreviousTrack() {
  const remote = remotePlaybackEnabled(currentTracks[currentIndex]);
  const isPlayable = remote ? remotePlaybackEnabled : playbackSource;
  if ((remote ? remoteCurrentTime : audio.currentTime) > 3) {
    if (remote) seekRemoteTrack(0);
    else audio.currentTime = 0;
    return;
  }
  for (let index = currentIndex - 1; index >= 0; index -= 1) {
    if (isPlayable(currentTracks[index])) {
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
audio.addEventListener("ended", playNextTrack);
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
