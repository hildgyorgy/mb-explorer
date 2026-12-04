export function createRemoteStatePoller({ canPoll, sessionId, readState, onState }) {
  let timer = null;
  let inFlight = null;

  async function poll() {
    if (timer === null || !canPoll()) return;
    const session = sessionId();
    if (inFlight?.session === session) return;

    inFlight?.controller.abort();
    const request = { session, controller: new AbortController() };
    inFlight = request;
    try {
      const state = await readState(request.controller.signal);
      if (inFlight === request && session === sessionId()) onState(state);
    } catch (error) {
      if (inFlight === request && session === sessionId()) {
        console.debug("Remote renderer state unavailable:", error);
      }
    } finally {
      if (inFlight === request) inFlight = null;
    }
  }

  function start() {
    if (timer !== null) return;
    timer = window.setInterval(poll, 1000);
  }

  function stop() {
    if (timer === null) return;
    window.clearInterval(timer);
    timer = null;
    inFlight?.controller.abort();
    inFlight = null;
  }

  return Object.freeze({ start, stop });
}
