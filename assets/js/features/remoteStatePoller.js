export function createRemoteStatePoller({ canPoll, sessionId, readState, onState }) {
  let timer = null;
  let inFlight = false;

  async function poll() {
    if (!canPoll() || inFlight) return;
    const startedInSession = sessionId();
    const isCurrent = () => startedInSession === sessionId();
    inFlight = true;
    try {
      const state = await readState();
      if (isCurrent()) await onState(state, isCurrent);
    } catch (error) {
      console.debug("Remote renderer state unavailable:", error);
    } finally {
      inFlight = false;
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
  }

  return Object.freeze({ start, stop });
}
