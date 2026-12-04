import assert from "node:assert/strict";
import { createRemoteStatePoller } from "../assets/js/features/remoteStatePoller.js";

let tick;
let cleared = 0;
globalThis.window = {
  setInterval(callback, delay) { assert.equal(delay, 1000); tick = callback; return 7; },
  clearInterval(id) { assert.equal(id, 7); cleared += 1; },
};

let session = 1;
let reads = 0;
let resolveRead;
const seen = [];
const poller = createRemoteStatePoller({
  canPoll: () => true,
  sessionId: () => session,
  readState: () => { reads += 1; return new Promise((resolve) => { resolveRead = resolve; }); },
  onState: (state, isCurrent) => { seen.push([state, isCurrent()]); },
});

poller.start();
poller.start();
const first = tick();
await tick();
assert.equal(reads, 1);
session = 2;
resolveRead("old");
await first;
assert.deepEqual(seen, []);
const second = tick();
resolveRead("new");
await second;
assert.deepEqual(seen, [["new", true]]);
poller.stop();
poller.stop();
assert.equal(cleared, 1);

console.log("Remote state polling regressions passed.");
