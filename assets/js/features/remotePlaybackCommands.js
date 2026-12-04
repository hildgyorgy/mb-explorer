import { stopBridgeRenderer } from "../services/upnpRenderer.js";

export function createRemotePlaybackCommands() {
  const pending = new Set();
  let stopping = Promise.resolve();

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

  return Object.freeze({ track, stop, waitForStop: () => stopping });
}
