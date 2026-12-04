/* ============================================================
   Browser and remote playback
   ============================================================ */

import { getActiveLibrarySource, onLibrarySourceChange } from "../core/librarySource.js";
import { getRenderer } from "../services/upnpRenderer.js";
import { playbackSource, isSamePlaybackTrack } from "./playbackTrack.js";
import { createMiniPlayer, renderMiniPlayer } from "../ui/miniPlayer.js";
import { bindTrackPlaybackControls, renderTrackPlaybackControls } from "../ui/trackPlaybackControls.js";
import { createMediaSessionController } from "./mediaSession.js";
import { bindMiniPlayerVolume } from "../ui/miniPlayerVolume.js";
import { createRemotePlaybackStatus, readRemoteState, remoteQueue } from "./remotePlayback.js";
import { createBrowserPlayback } from "./browserPlayback.js";
import { createRemoteStatePoller } from "./remoteStatePoller.js";
import { createRemotePlaybackCommands } from "./remotePlaybackCommands.js";

const browserPlayback = createBrowserPlayback({
  onPlayingChange(playing) {
    syncPlayerUi();
    if (activeLocalSource) mediaSession.setPlaybackState(playing ? "playing" : "paused");
  },
  onPositionChange() {
    syncMiniPlayer();
    if (currentIndex >= 0 && activeLocalSource) mediaSession.updatePositionState(browserPlayback.position);
  },
  onEnded: playNextTrack,
});
const remoteCommands = createRemotePlaybackCommands();
const remoteStatus = createRemotePlaybackStatus();
let currentIndex = -1;
let currentOut = null;
let currentTracks = [];
let viewedTracks = [];
let miniPlayer = null;
let viewedCoverImages = null;
let currentCoverImages = null;
let activeLocalSource = null;
let playRequestId = 0;
let volumeControl = null;
const mediaSession = createMediaSessionController({
  onPlay: () => controlSystemPlayback(true),
  onPause: () => controlSystemPlayback(false),
  onPrevious: playPreviousTrack,
  onNext: playNextTrack,
  onSeek: (seconds) => {
    if (remotePlaybackEnabled(currentTracks[currentIndex])) return seekRemoteTrack(seconds);
    if (currentIndex >= 0) browserPlayback.seek(seconds);
  },
});
const remoteStatePoller = createRemoteStatePoller({
  canPoll: () => !!remoteCommands.renderer && currentIndex >= 0 && !remoteCommands.queuePending,
  sessionId: () => remoteCommands.sessionId,
  readState: remoteCommands.readState,
  onState: applyRemoteState,
});

function remotePlaybackEnabled(entry) {
  return getActiveLibrarySource() === "navidrome" &&
    getRenderer()?.mode === "bridge" &&
    !!entry?.localTrack?.playbackUrl;
}

async function seekRemoteTrack(seconds) {
  if (!remoteCommands.renderer || remoteCommands.queuePending || !Number.isFinite(seconds)) return;
  const sessionId = remoteCommands.sessionId;
  try {
    await remoteCommands.seek(seconds);
    if (sessionId === remoteCommands.sessionId) remoteStatus.setCurrentTime(seconds);
  } catch (error) {
    console.warn("Could not seek on remote renderer:", error);
  }
  if (sessionId === remoteCommands.sessionId) syncMiniPlayer();
}

async function setRemotePlayback(playing) {
  if (!remoteCommands.renderer || remoteCommands.queuePending) return;
  const sessionId = remoteCommands.sessionId;
  try {
    await remoteCommands.setPlaying(playing);
    if (sessionId === remoteCommands.sessionId) remoteStatus.setPlaying(playing);
  } catch (error) {
    console.warn("Could not control remote renderer:", error);
  }
  if (sessionId === remoteCommands.sessionId) syncPlayerUi();
}

async function controlSystemPlayback(playing) {
  if (currentIndex < 0) return;
  if (remotePlaybackEnabled(currentTracks[currentIndex])) return setRemotePlayback(playing);
  try { await browserPlayback.setPlaying(playing); }
  catch (error) { console.warn("Could not control browser playback from the system media controls:", error); }
}

function ensureMiniPlayer() {
  if (miniPlayer?.isConnected) return miniPlayer;

  miniPlayer = createMiniPlayer({
    onPrevious: playPreviousTrack,
    onNext: playNextTrack,
    onToggle: () => {
      if (playbackSource(currentTracks[currentIndex])) return playIndex(currentIndex);
      const firstPlayableIndex = viewedTracks.findIndex((entry) => playbackSource(entry));
      if (firstPlayableIndex >= 0) return playViewedIndex(firstPlayableIndex);
    },
    onSeekInput: (seconds) => {
      if (remotePlaybackEnabled(currentTracks[currentIndex])) {
        remoteStatus.setSeekPreview(seconds);
      } else {
        browserPlayback.seek(seconds);
      }
    },
    onSeekChange: (seconds) => {
      if (!remotePlaybackEnabled(currentTracks[currentIndex])) return;
      remoteStatus.setSeekPreview(null);
      seekRemoteTrack(seconds);
    },
  });

  volumeControl = bindMiniPlayerVolume(miniPlayer);

  document.body.appendChild(miniPlayer);
  return miniPlayer;
}

function syncMiniPlayer() {
  const player = ensureMiniPlayer();
  const currentEntry = currentTracks[currentIndex];
  const entry = playbackSource(currentEntry) ? currentEntry : null;
  const playableTrackCount = viewedTracks.reduce(
    (count, item) => count + (playbackSource(item) ? 1 : 0),
    0
  );
  const renderer = remotePlaybackEnabled(entry) ? getRenderer() : null;
  const playing = !!entry && (renderer ? remoteStatus.state.playing : browserPlayback.playing);
  let currentTime = 0;
  let duration = 0;
  if (renderer) {
    currentTime = remoteStatus.displayTime;
    duration = remoteStatus.state.duration;
    mediaSession.setPlaybackState(playing ? "playing" : "paused");
    mediaSession.updatePositionState(remoteStatus.state);
  } else if (entry) {
    const position = browserPlayback.position;
    currentTime = Number.isFinite(position.currentTime) ? position.currentTime : 0;
    duration = Number.isFinite(position.duration) ? position.duration : 0;
  }

  renderMiniPlayer(player, {
    entry,
    playableTrackCount,
    playing,
    source: getActiveLibrarySource(),
    rendererName: renderer ? renderer.friendlyName || "Renderer" : null,
    currentTime,
    duration,
  });
  if (!entry && playableTrackCount === 0) volumeControl.close();
  else volumeControl.setAvailable(!!renderer?.renderingControlUrl);
}

function syncPlayerUi() {
  if (currentOut) {
    const activeEntry = currentTracks[currentIndex];
    renderTrackPlaybackControls(currentOut, {
      isCurrentTrack: (index) => isSamePlaybackTrack(activeEntry, viewedTracks[index]),
      playing: remotePlaybackEnabled(activeEntry) ? remoteStatus.state.playing : browserPlayback.playing,
    });
  }
  syncMiniPlayer();
}

function clearCurrentPlayback() {
  playRequestId += 1;
  remoteCommands.cancelStart();
  browserPlayback.clear();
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
  if (remotePlaybackEnabled(entry)) {
    return remoteCommands.runWhenReady(getRenderer(), (renderer, waitedForQueue) =>
      playRemoteIndex(index, entry, requestId, renderer, waitedForQueue));
  }
  remoteCommands.cancelStart();
  const resuming = currentIndex === index;
  try {
    if (!resuming) {
      browserPlayback.setSource(source);
      currentIndex = index;
      activeLocalSource = getActiveLibrarySource();
      syncPlayerUi();
      mediaSession.updateMetadata(entry, currentCoverImages);
    }
    if (resuming) await browserPlayback.toggle();
    else await browserPlayback.setPlaying(true);
  } catch (error) {
    if (requestId !== playRequestId) return;
    console.warn(resuming ? "Could not resume local track:" : "Could not play local track:", error);
    clearCurrentPlayback();
  }
}

async function playRemoteIndex(index, entry, requestId, renderer, waitedForQueue) {
  // A previous queue write may have moved the renderer off the current track.
  if (currentIndex === index && !waitedForQueue) {
    return setRemotePlayback(!remoteStatus.state.playing);
  }
  const queue = remoteQueue(currentTracks, index, remotePlaybackEnabled);
  if (activeLocalSource) {
    activeLocalSource = null;
    browserPlayback.clear();
  }
  const queueRequest = remoteCommands.setQueue(renderer, queue);
  const sessionId = remoteCommands.sessionId;
  try {
    await queueRequest;
  } catch (error) {
    console.warn("Could not set the remote playback queue:", error);
    return;
  }
  if (sessionId !== remoteCommands.sessionId || requestId !== playRequestId) return;
  currentIndex = index;
  remoteStatus.reset();
  remoteStatePoller.start();
  syncPlayerUi();
  mediaSession.updateMetadata(entry, currentCoverImages);
  try {
    await remoteCommands.setPlaying(true);
    if (sessionId === remoteCommands.sessionId) remoteStatus.setPlaying(true);
  } catch (error) {
    console.warn("Could not start remote playback:", error);
  }
  if (sessionId === remoteCommands.sessionId) syncPlayerUi();
}

function applyRemoteState(state) {
  const remoteState = readRemoteState(state, currentTracks);
  const remoteIndex = remoteState.index;
  const trackChanged = remoteIndex >= 0 && remoteIndex !== currentIndex;
  remoteStatus.update(remoteState, trackChanged);
  if (trackChanged) {
    currentIndex = remoteIndex;
    mediaSession.updateMetadata(currentTracks[remoteIndex], currentCoverImages);
  }
  syncPlayerUi();
}

function handlePlaybackContextChange() {
  const selected = getRenderer();
  const source = getActiveLibrarySource();
  const target = source === "navidrome" && selected?.mode === "bridge" ? selected : null;
  if (remoteCommands.updateOutput(target)) {
    remoteStatePoller.stop();
    remoteStatus.reset();
    clearCurrentPlayback();
    return;
  }
  if (remoteCommands.renderer) return;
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
  if ((remote ? remoteStatus.state.currentTime : browserPlayback.position.currentTime) > 3) {
    if (remote) seekRemoteTrack(0);
    else browserPlayback.seek(0);
    return;
  }
  for (let index = currentIndex - 1; index >= 0; index -= 1) {
    if (isPlayable(currentTracks[index])) {
      playIndex(index);
      return;
    }
  }
  if (remote) seekRemoteTrack(0);
  else browserPlayback.seek(0);
}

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

  bindTrackPlaybackControls(out, playViewedIndex);
  syncPlayerUi();
}

export function leaveTrackPlaybackView() {
  currentOut = null;
  viewedTracks = [];
  syncMiniPlayer();
}
