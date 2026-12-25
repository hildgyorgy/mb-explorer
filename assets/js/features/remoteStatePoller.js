export function createRemoteStatePoller({ canPoll, sessionId, readState, onState, onUnavailable, failureLimit = 5 }) {
  let timer = null;
  let inFlight = null;
  let failures = 0;

  async function poll() {
    if (timer === null || !canPoll()) return;
    const session = sessionId();
    if (inFlight?.session === session) return;

    inFlight?.controller.abort();
    const request = { session, controller: new AbortController() };
    inFlight = request;
    try {
      const state = await readState(request.controller.signal);
      if (inFlight === request && session === sessionId()) {
        failures = 0;
        onState(state);
      }
    } catch (error) {
      if (inFlight === request && session === sessionId()) {
        if (++failures === failureLimit) onUnavailable?.(error);
      }
    } finally {
      if (inFlight === request) inFlight = null;
    }
  }

  function start() {
    if (timer !== null) return;
    timer = window.setInterval(poll, 1000);
    failures = 0;
  }

  function stop() {
    if (timer === null) return;
    window.clearInterval(timer);
    timer = null;
    failures = 0;
    inFlight?.controller.abort();
    inFlight = null;
  }

  return Object.freeze({ start, stop });
}
