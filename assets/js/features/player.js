/* ============================================================
   Browser and remote playback
   ============================================================ */

import { getActiveLibrarySource, onLibrarySourceChange } from "../core/librarySource.js";
import { getRenderer, setCurrentAndNext, setNext, playRenderer, callRenderer, getRendererState, seekBridgeRenderer } from "../services/upnpRenderer.js";
import { playbackSource, isSamePlaybackTrack } from "./playbackTrack.js";
import { createMiniPlayer, renderMiniPlayer } from "../ui/miniPlayer.js";
import { bindTrackPlaybackControls, renderTrackPlaybackControls } from "../ui/trackPlaybackControls.js";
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
const mediaSession = createMediaSessionController({
  onPlay: () => controlSystemPlayback(true),
  onPause: () => controlSystemPlayback(false),
  onPrevious: playPreviousTrack,
  onNext: playNextTrack,
  onSeek: (seconds) => {
    if (remotePlaybackEnabled(currentTracks[currentIndex])) return seekRemoteTrack(seconds);
    if (currentIndex >= 0) audio.currentTime = seconds;
  },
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

async function setRemotePlayback(playing) {
  if (remoteQueuePending !== null) return;
  const sessionId = remoteSessionId;
  try {
    await remoteCommands.track(playing ? playRenderer() : callRenderer("Pause"));
    if (sessionId === remoteSessionId) remotePlaying = playing;
  } catch (error) {
    console.warn("Could not control remote renderer:", error);
  }
  if (sessionId === remoteSessionId) syncPlayerUi();
}

async function controlSystemPlayback(playing) {
  if (currentIndex < 0) return;
  if (remotePlaybackEnabled(currentTracks[currentIndex])) return setRemotePlayback(playing);
  if (!playing) audio.pause();
  else if (audio.src) {
    try { await audio.play(); }
    catch (error) { console.warn("Could not resume from the system media controls:", error); }
  }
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
        remoteSeekPreview = seconds;
      } else {
        audio.currentTime = seconds;
      }
    },
    onSeekChange: (seconds) => {
      if (!remotePlaybackEnabled(currentTracks[currentIndex])) return;
      remoteSeekPreview = null;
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
  const playing = !!entry && (renderer ? remotePlaying : !audio.paused && !audio.ended);
  let currentTime = 0;
  let duration = 0;
  if (renderer) {
    currentTime = remoteSeekPreview ?? remoteCurrentTime;
    duration = remoteDuration;
    mediaSession.setPlaybackState(playing ? "playing" : "paused");
    mediaSession.updatePositionState({ currentTime: remoteCurrentTime, duration });
  } else if (entry) {
    currentTime = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
    duration = Number.isFinite(audio.duration) ? audio.duration : 0;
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
      playing: remotePlaybackEnabled(activeEntry) ? remotePlaying : !audio.paused && !audio.ended,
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
      return setRemotePlayback(!remotePlaying);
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
  if (activeLocalSource) mediaSession.setPlaybackState("playing");
});
audio.addEventListener("pause", () => {
  syncPlayerUi();
  if (activeLocalSource) mediaSession.setPlaybackState("paused");
});
audio.addEventListener("ended", playNextTrack);
audio.addEventListener("timeupdate", () => {
  syncMiniPlayer();
  if (activeLocalSource) mediaSession.updatePositionState(audio);
});
audio.addEventListener("durationchange", syncMiniPlayer);
audio.addEventListener("loadedmetadata", () => {
  syncMiniPlayer();
  if (activeLocalSource) mediaSession.updatePositionState(audio);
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

  bindTrackPlaybackControls(out, playViewedIndex);
  syncPlayerUi();
}

export function leaveTrackPlaybackView() {
  currentOut = null;
  viewedTracks = [];
  syncMiniPlayer();
}
