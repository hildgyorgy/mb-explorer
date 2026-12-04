import {
  getRendererState, seekBridgeRenderer, setBridgePlayback, setBridgeQueue, stopBridgeRenderer,
} from "../services/upnpRenderer.js";

function sameRenderer(left, right) {
  return !!right && left.id === right.id && left.bridgeUrl === right.bridgeUrl;
}

export function createRemotePlaybackCommands() {
  const pending = new Set();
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

  function updateOutput(selected) {
    if (waitingStart && !sameRenderer(waitingStart, selected)) waitingStart = null;
    if (!activeRenderer || sameRenderer(activeRenderer, selected)) return false;
    const previous = activeRenderer;
    activeRenderer = null;
    sessionId += 1;
    stop(previous);
    return true;
  }

  return Object.freeze({
    get renderer() { return activeRenderer; },
    get sessionId() { return sessionId; },
    get queuePending() { return queueRequest !== null; },
    readState() { return getRendererState(activeRenderer); },
    seek(seconds) { return track(seekBridgeRenderer(activeRenderer, seconds)); },
    setPlaying(playing) { return track(setBridgePlayback(activeRenderer, playing)); },
    runWhenReady,
    setQueue,
    updateOutput,
    cancelStart() { waitingStart = null; },
  });
}
