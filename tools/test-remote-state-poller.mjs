import assert from "node:assert/strict";
import { createRemoteStatePoller } from "../assets/js/features/remoteStatePoller.js";

let tick;
let cleared = 0;
globalThis.window = {
  setInterval(callback, delay) { assert.equal(delay, 1000); tick = callback; return 7; },
  clearInterval(id) { assert.equal(id, 7); cleared += 1; },
};

let session = 1;
const reads = [];
const seen = [];
const poller = createRemoteStatePoller({
  canPoll: () => true,
  sessionId: () => session,
  readState: (signal) => new Promise((resolve) => { reads.push({ signal, resolve }); }),
  onState: (state) => { seen.push(state); },
});

poller.start();
poller.start();
const first = tick();
await tick();
assert.equal(reads.length, 1);
session = 2;
const second = tick();
assert.equal(reads.length, 2, "A new session can poll while the previous read is unresolved");
assert.equal(reads[0].signal.aborted, true);
reads[0].resolve("old");
await first;
assert.deepEqual(seen, []);
await tick();
assert.equal(reads.length, 2, "An old completion cannot release the current in-flight read");
reads[1].resolve("new");
await second;
assert.deepEqual(seen, ["new"]);

const third = tick();
poller.stop();
poller.stop();
assert.equal(cleared, 1);
assert.equal(reads[2].signal.aborted, true);
reads[2].resolve("stopped");
await third;
await tick();
assert.equal(reads.length, 3);
assert.deepEqual(seen, ["new"]);

let attempts = 0;
let unavailable = 0;
const recovered = [];
const connectionPoller = createRemoteStatePoller({
  canPoll: () => true,
  sessionId: () => 10,
  readState: async () => {
    attempts += 1;
    if (attempts <= 5) throw new Error("Bridge offline");
    return "playing";
  },
  onState: (state) => recovered.push(state),
  onUnavailable: () => { unavailable += 1; },
});
connectionPoller.start();
for (let index = 0; index < 4; index += 1) await tick();
assert.equal(unavailable, 0);
await tick();
assert.equal(unavailable, 1);
await tick();
assert.deepEqual(recovered, ["playing"]);
assert.equal(unavailable, 1);
connectionPoller.stop();

console.log("Remote state polling regressions passed.");
