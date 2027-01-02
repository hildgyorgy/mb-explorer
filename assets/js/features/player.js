/* ============================================================
   Browser and remote playback
   ============================================================ */

import { isPhoneBrowser } from "../core/config.js";
import { getActiveLibrarySource, onLibrarySourceChange } from "../core/librarySource.js";
import {
  getRenderer, getRendererRestoreState, getSavedRendererPreference, waitForSavedRendererRestore,
} from "../services/upnpRenderer.js";
import { playbackSource, isSamePlaybackTrack } from "./playbackTrack.js";
import { createMiniPlayer, renderMiniPlayer } from "../ui/miniPlayer.js";
import { bindTrackPlaybackControls, renderTrackPlaybackControls } from "../ui/trackPlaybackControls.js";
import { createMediaSessionController } from "./mediaSession.js";
import { bindMiniPlayerVolume } from "../ui/miniPlayerVolume.js";
import { readRemoteState, remoteQueue } from "./remotePlayback.js";
import { createBrowserPlayback } from "./browserPlayback.js";
import { createRemoteStatePoller } from "./remoteStatePoller.js";
import { createRemotePlaybackCommands } from "./remotePlaybackCommands.js";
import { createStereoMeter } from "../ui/stereoMeter.js";

const browserPlayback = createBrowserPlayback({
  onError() {
    setPlaybackError("The audio stream stopped unexpectedly. Try the track again or choose another output.");
  },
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
const remoteCommands = createRemotePlaybackCommands({
  onPositionChange: syncMiniPlayer,
  onPlaybackChange: syncPlayerUi,
});
let currentIndex = -1;
let currentQueue = { tracks: [], coverImages: null };
let viewedRelease = null;
let miniPlayer = null;
let activeLocalSource = null;
let playRequestId = 0;
let volumeControl = null;
let stereoMeter = null;
let playbackError = "";
const mediaSession = createMediaSessionController({
  onPlay: () => controlSystemPlayback(true),
  onPause: () => controlSystemPlayback(false),
  onPrevious: playPreviousTrack,
  onNext: playNextTrack,
  onSeek: (seconds) => {
    if (remotePlaybackEnabled(currentQueue.tracks[currentIndex])) return remoteCommands.seek(seconds);
    if (currentIndex >= 0) browserPlayback.seek(seconds);
  },
});
const remoteStatePoller = createRemoteStatePoller({
  canPoll: () => !!remoteCommands.renderer && currentIndex >= 0 && !remoteCommands.queuePending,
  sessionId: () => remoteCommands.sessionId,
  readState: remoteCommands.readState,
  onState: applyRemoteState,
  onUnavailable: () => remoteCommands.markUnavailable(),
});

function remotePlaybackEnabled(entry) {
  return getActiveLibrarySource() === "navidrome" &&
    getRenderer()?.mode === "bridge" &&
    !!entry?.localTrack?.playbackUrl &&
    !!entry?.localTrack?.rendererPlaybackUrl;
}

async function controlSystemPlayback(playing) {
  if (currentIndex < 0) return;
  if (remotePlaybackEnabled(currentQueue.tracks[currentIndex])) return remoteCommands.setPlaying(playing);
  try { await browserPlayback.setPlaying(playing); }
  catch (error) { console.warn("Could not control browser playback from the system media controls:", error); }
}

function ensureMiniPlayer() {
  if (miniPlayer?.isConnected) return miniPlayer;

  miniPlayer = createMiniPlayer({
    onPrevious: playPreviousTrack,
    onNext: playNextTrack,
    onToggle: () => {
      if (playbackSource(currentQueue.tracks[currentIndex])) return playIndex(currentIndex);
      if (!viewedRelease) return;
      const firstPlayableIndex = viewedRelease.tracks.findIndex((entry) => playbackSource(entry));
      if (firstPlayableIndex >= 0) return playViewedIndex(firstPlayableIndex);
    },
    onSeekInput: (seconds) => {
      if (remotePlaybackEnabled(currentQueue.tracks[currentIndex])) {
        remoteCommands.setSeekPreview(seconds);
      } else {
        browserPlayback.seek(seconds);
      }
    },
    onSeekChange: (seconds) => {
      if (!remotePlaybackEnabled(currentQueue.tracks[currentIndex])) return;
      remoteCommands.setSeekPreview(null);
      remoteCommands.seek(seconds);
    },
    onMeter(event) {
      if (!browserPlayback.canMeter) return;
      stereoMeter ??= createStereoMeter({
        player: miniPlayer,
        startMeter: browserPlayback.startMeter,
        stopMeter: browserPlayback.stopMeter,
        readPeaks: browserPlayback.readPeaks,
        readSpectrum: browserPlayback.readSpectrum,
      });
      stereoMeter.update({
        available: true,
        isPlaying: browserPlayback.playing,
        signalAvailable: browserPlayback.hasMeterSignal,
        activeEntry: currentQueue.tracks[currentIndex],
        activeCoverImages: currentQueue.coverImages,
        position: browserPlayback.position,
      });
      void stereoMeter.toggle(event.currentTarget, event.detail > 0);
    },
  });

  volumeControl = bindMiniPlayerVolume(miniPlayer);

  document.body.appendChild(miniPlayer);
  return miniPlayer;
}

function syncMiniPlayer() {
  const player = ensureMiniPlayer();
  const currentEntry = currentQueue.tracks[currentIndex];
  const entry = playbackSource(currentEntry) ? currentEntry : null;
  const playableTrackCount = viewedRelease?.tracks.reduce(
    (count, item) => count + (playbackSource(item) ? 1 : 0),
    0
  ) ?? 0;
  const renderer = remotePlaybackEnabled(entry) ? getRenderer() : null;
  const playing = !!entry && (renderer ? remoteCommands.state.playing : browserPlayback.playing);
  const meterAvailable = !!entry && !renderer && browserPlayback.canMeter;
  let currentTime = 0;
  let duration = 0;
  if (renderer) {
    currentTime = remoteCommands.displayTime;
    duration = remoteCommands.state.duration;
    mediaSession.setPlaybackState(playing ? "playing" : "paused");
    mediaSession.updatePositionState(remoteCommands.state);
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
    meterAvailable,
    statusMessage: playbackError,
  });
  stereoMeter?.update({
    available: meterAvailable,
    isPlaying: playing,
    signalAvailable: browserPlayback.hasMeterSignal,
    activeEntry: entry,
    activeCoverImages: currentQueue.coverImages,
    position: { currentTime, duration },
  });
  if (!entry && playableTrackCount === 0) volumeControl.close();
  else volumeControl.setAvailable(!!renderer?.renderingControlUrl);
}

function syncPlayerUi() {
  if (viewedRelease) {
    const { out, tracks } = viewedRelease;
    const activeEntry = currentQueue.tracks[currentIndex];
    renderTrackPlaybackControls(out, {
      isCurrentTrack: (index) => isSamePlaybackTrack(activeEntry, tracks[index]),
      playing: remotePlaybackEnabled(activeEntry) ? remoteCommands.state.playing : browserPlayback.playing,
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
  const entry = currentQueue.tracks[index];
  const source = playbackSource(entry);
  if (!source) return;

  const requestId = ++playRequestId;
  const canRestoreRenderer = getActiveLibrarySource() === "navidrome" &&
    !!entry.localTrack?.rendererPlaybackUrl && !isPhoneBrowser();
  if (canRestoreRenderer && getRendererRestoreState() === "restoring") {
    await waitForSavedRendererRestore();
  }
  if (requestId !== playRequestId) return;
  if (canRestoreRenderer && getSavedRendererPreference() && !getRenderer()) {
    setPlaybackError("The saved renderer is unavailable. Choose System audio in Output settings to play on this device.");
    return;
  }
  if (remotePlaybackEnabled(entry)) {
    return remoteCommands.runWhenReady(getRenderer(), (renderer, waitedForQueue) =>
      playRemoteIndex(index, entry, requestId, renderer, waitedForQueue));
  }
  if (remoteCommands.updateOutput(null)) remoteStatePoller.stop();
  const resuming = currentIndex === index && !!activeLocalSource;
  try {
    if (!resuming) {
      browserPlayback.setSource(source);
      currentIndex = index;
      activeLocalSource = getActiveLibrarySource();
      syncPlayerUi();
      mediaSession.updateMetadata(entry, currentQueue.coverImages);
    }
    if (resuming) await browserPlayback.toggle();
    else await browserPlayback.setPlaying(true);
    setPlaybackError("");
  } catch (error) {
    if (requestId !== playRequestId) return;
    console.warn(resuming ? "Could not resume local track:" : "Could not play local track:", error);
    setPlaybackError("Could not start playback. Check the selected file or stream and try again.");
    clearCurrentPlayback();
  }
}

async function playRemoteIndex(index, entry, requestId, renderer, waitedForQueue) {
  // A previous queue write may have moved the renderer off the current track.
  if (currentIndex === index && !waitedForQueue && remoteCommands.renderer) {
    return remoteCommands.setPlaying(!remoteCommands.state.playing);
  }
  const queue = remoteQueue(currentQueue.tracks, index, remotePlaybackEnabled);
  if (queue.some((item) => !item.rendererUri)) {
    setPlaybackError("Set the Local URL for UPnP in Navidrome settings to enable direct renderer playback.");
    return;
  }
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
    setPlaybackError(`Could not start on the renderer. Browser audio was stopped. ${error?.message || "Check the renderer and Navidrome settings."}`);
    return;
  }
  if (sessionId !== remoteCommands.sessionId || requestId !== playRequestId) return;
  currentIndex = index;
  remoteCommands.resetStatus();
  remoteStatePoller.start();
  syncPlayerUi();
  mediaSession.updateMetadata(entry, currentQueue.coverImages);
  setPlaybackError("");
  return remoteCommands.setPlaying(true);
}

function setPlaybackError(message) {
  playbackError = String(message || "").replace(/https?:\/\/\S+/gi, "[address]");
  syncMiniPlayer();
}

function applyRemoteState(state) {
  const { tracks, coverImages } = currentQueue;
  const remoteState = readRemoteState(state, tracks);
  const remoteIndex = remoteState.index;
  const trackChanged = remoteIndex >= 0 && remoteIndex !== currentIndex;
  remoteCommands.updateStatus(remoteState, trackChanged);
  if (trackChanged) {
    currentIndex = remoteIndex;
    mediaSession.updateMetadata(tracks[remoteIndex], coverImages);
  }
  syncPlayerUi();
}

function handlePlaybackContextChange() {
  const selected = getRenderer();
  const source = getActiveLibrarySource();
  const target = source === "navidrome" && selected?.mode === "bridge" ? selected : null;
  if (remoteCommands.updateOutput(target)) {
    remoteStatePoller.stop();
    clearCurrentPlayback();
    return;
  }
  if (remoteCommands.renderer) return;
  if (currentIndex >= 0 && activeLocalSource &&
      (source !== activeLocalSource || remotePlaybackEnabled(currentQueue.tracks[currentIndex]))) {
    clearCurrentPlayback();
  }
}

async function playViewedIndex(index) {
  if (!viewedRelease) return;
  const { tracks, coverImages } = viewedRelease;
  const entry = tracks[index];
  if (!playbackSource(entry)) return;

  const activeEntry = currentQueue.tracks[currentIndex];
  if (isSamePlaybackTrack(activeEntry, entry)) {
    await playIndex(currentIndex);
    return;
  }

  currentQueue = { tracks: [...tracks], coverImages };
  currentIndex = -1;
  await playIndex(index);
}

function playNextTrack() {
  const { tracks } = currentQueue;
  const remote = remotePlaybackEnabled(tracks[currentIndex]);
  const isPlayable = remote ? remotePlaybackEnabled : playbackSource;
  for (let index = currentIndex + 1; index < tracks.length; index += 1) {
    if (isPlayable(tracks[index])) {
      playIndex(index);
      return;
    }
  }

  if (!remote) clearCurrentPlayback();
}

function playPreviousTrack() {
  const { tracks } = currentQueue;
  const remote = remotePlaybackEnabled(tracks[currentIndex]);
  const isPlayable = remote ? remotePlaybackEnabled : playbackSource;
  if ((remote ? remoteCommands.state.currentTime : browserPlayback.position.currentTime) > 3) {
    if (remote) remoteCommands.seek(0);
    else browserPlayback.seek(0);
    return;
  }
  for (let index = currentIndex - 1; index >= 0; index -= 1) {
    if (isPlayable(tracks[index])) {
      playIndex(index);
      return;
    }
  }
  if (remote) remoteCommands.seek(0);
  else browserPlayback.seek(0);
}

mediaSession.bindActions();
onLibrarySourceChange(() => {
  playRequestId += 1;
  handlePlaybackContextChange();
});
window.addEventListener("playback-output-change", handlePlaybackContextChange);

export function bindTrackPlayback(out, flatTracks, coverImages = null) {
  viewedRelease = { out, tracks: flatTracks, coverImages };
  bindTrackPlaybackControls(out, playViewedIndex);
  syncPlayerUi();
}

export function leaveTrackPlaybackView() {
  viewedRelease = null;
  syncMiniPlayer();
}

export function refreshTrackPlaybackView() {
  syncPlayerUi();
}
