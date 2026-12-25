import {
  getRendererState, seekBridgeRenderer, setBridgePlayback, setBridgeQueue, stopBridgeRenderer,
} from "../services/upnpRenderer.js";
import { createRemotePlaybackStatus } from "./remotePlayback.js";

function sameRenderer(left, right) {
  return !!right && left.id === right.id && left.bridgeUrl === right.bridgeUrl;
}

export function createRemotePlaybackCommands({ onPositionChange, onPlaybackChange }) {
  const pending = new Set();
  const status = createRemotePlaybackStatus();
  let stopping = Promise.resolve();
  let queueRequest = null;
  let waitingStart = null;
  let activeRenderer = null;
  let sessionId = 0;

  function track(request) {
    pending.add(request);
    const finished = () => { pending.delete(request); };
    request.then(finished, finished);
    return request;
  }

  function stop(renderer) {
    // Let commands already sent to this output finish before stopping it.
    stopping = Promise.allSettled([stopping, ...pending])
      .then(() => stopBridgeRenderer(renderer))
      .catch((error) => {
        console.warn("Could not stop the previous UPnP renderer:", error);
      });
  }

  async function runWhenReady(renderer, startPlayback) {
    // Keep only the latest request while the output stops or its queue changes.
    const request = { ...renderer };
    waitingStart = request;
    const previousQueue = queueRequest;
    await stopping;
    if (waitingStart !== request) return;
    if (previousQueue) {
      await Promise.allSettled([previousQueue]);
      if (waitingStart !== request) return;
    }
    waitingStart = null;
    return startPlayback(request, !!previousQueue);
  }

  function setQueue(renderer, items) {
    sessionId += 1;
    activeRenderer = renderer;
    const request = track(setBridgeQueue(renderer, items));
    queueRequest = request;
    return request.finally(() => {
      if (queueRequest === request) queueRequest = null;
    });
  }

  async function applyTransportCommand(request, updateState, refresh, errorMessage) {
    const startedInSession = sessionId;
    try {
      await track(request);
      if (startedInSession === sessionId) updateState();
    } catch (error) {
      console.warn(errorMessage, error);
    }
    if (startedInSession === sessionId) refresh();
  }

  function seek(seconds) {
    if (!activeRenderer || queueRequest || !Number.isFinite(seconds)) return;
    return applyTransportCommand(seekBridgeRenderer(activeRenderer, seconds),
      () => status.setCurrentTime(seconds), onPositionChange, "Could not seek on remote renderer:");
  }

  function setPlaying(playing) {
    if (!activeRenderer || queueRequest) return;
    return applyTransportCommand(setBridgePlayback(activeRenderer, playing),
      () => status.setPlaying(playing), onPlaybackChange, "Could not control remote renderer:");
  }

  function updateOutput(selected) {
    if (waitingStart && !sameRenderer(waitingStart, selected)) waitingStart = null;
    if (!activeRenderer || sameRenderer(activeRenderer, selected)) return false;
    const previous = activeRenderer;
    activeRenderer = null;
    sessionId += 1;
    status.reset();
    stop(previous);
    return true;
  }

  return Object.freeze({
    get renderer() { return activeRenderer; },
    get sessionId() { return sessionId; },
    get queuePending() { return queueRequest !== null; },
    get state() { return status.state; },
    get displayTime() { return status.displayTime; },
    readState(signal) { return getRendererState(activeRenderer, signal); },
    updateStatus: status.update,
    markUnavailable() { status.setPlaying(false); onPlaybackChange?.(); },
    setSeekPreview: status.setSeekPreview,
    resetStatus: status.reset,
    seek,
    setPlaying,
    runWhenReady,
    setQueue,
    updateOutput,
    cancelStart() { waitingStart = null; },
  });
}
