import assert from "node:assert/strict";
import { createReleaseNavigator, pushReleaseHistory } from "../assets/js/services/navigation.js";

const retry = new EventTarget();
const out = { innerHTML: "", querySelector: () => retry };
const omni = { value: "", classList: { add() {} } };
const results = { hidden: false };
globalThis.document = {
  getElementById(id) { return { out, omni, results }[id] || null; },
};
const homeUrl = "https://example.test/?other=1";
globalThis.window = { location: { href: homeUrl } };
const urls = [];
globalThis.history = {
  pushState(_state, _title, url) {
    urls.push(url);
    window.location.href = url;
  },
};

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

const loads = new Map();
const renders = new Map();
let groupRequest = deferred();
const navigator = createReleaseNavigator({
  getOut: () => out,
  loadReleaseVersions: () => groupRequest.promise,
  loadRelease: (mbid) => {
    const pending = deferred();
    loads.set(mbid, pending);
    return pending.promise;
  },
  renderReleasePage: async (_out, data, isCurrent) => {
    const pending = deferred();
    renders.set(data.id, { ...pending, isCurrent });
    await pending.promise;
    if (isCurrent()) out.innerHTML = data.id;
  },
});

const first = navigator.goByMbid("first");
const second = navigator.goByMbid("second");
loads.get("second").resolve({ id: "second" });
await Promise.resolve();
renders.get("second").resolve();
assert.equal(await second, true);
loads.get("first").resolve({ id: "first" });
assert.equal(await first, false);
assert.equal(out.innerHTML, "second");
assert.equal(omni.value, "second");
assert.deepEqual(urls, [homeUrl + "&mbid=second"]);

const slowRender = navigator.goByMbid("slow-render");
loads.get("slow-render").resolve({ id: "slow-render" });
await Promise.resolve();
const newer = navigator.goByMbid("newer");
assert.equal(renders.get("slow-render").isCurrent(), false);
renders.get("slow-render").resolve();
assert.equal(await slowRender, false);
loads.get("newer").resolve({ id: "newer" });
await Promise.resolve();
renders.get("newer").resolve();
assert.equal(await newer, true);
assert.equal(out.innerHTML, "newer");

const cancelled = navigator.goByMbid("cancelled");
navigator.cancel();
loads.get("cancelled").reject(new Error("late failure"));
assert.equal(await cancelled, false);
assert.equal(omni.value, "newer");
const group = navigator.goByReleaseGroup("group");
assert.match(out.innerHTML, /Loading releases/);
navigator.cancel();
out.innerHTML = "Home";
groupRequest.resolve([{ id: "stale" }]);
assert.equal(await group, false);
assert.equal(out.innerHTML, "Home");
assert.equal(loads.has("stale"), false);

groupRequest = deferred();
let openedVersions = false;
const emptyGroup = navigator.goByReleaseGroup("group", "preferred", () => { openedVersions = true; });
groupRequest.resolve([]);
assert.equal(await emptyGroup, false);
assert.match(out.innerHTML, /No releases found.*Try again/s);

groupRequest = deferred();
retry.dispatchEvent(new Event("click"));
groupRequest.resolve([{ id: "other", date: "1950" }, { id: "preferred", date: "2001" }]);
await new Promise(setImmediate);
loads.get("preferred").resolve({ id: "preferred" });
await new Promise(setImmediate);
renders.get("preferred").resolve();
await new Promise(setImmediate);
assert.equal(out.innerHTML, "preferred");
assert.equal(openedVersions, true);
assert.deepEqual(urls, ["second", "newer", "preferred"].map((id) => homeUrl + "&mbid=" + id));

// Going Back while another release is loading discards the pending request.
const pending = navigator.goByMbid("pending");
window.location.href = urls[1];
const back = navigator.goByMbid("newer", { recordHistory: false });
loads.get("newer").reject(new Error("Temporary failure"));
assert.equal(await back, false);
assert.equal(urls.length, 3);
retry.dispatchEvent(new Event("click"));
loads.get("newer").resolve({ id: "newer" });
await new Promise(setImmediate);
renders.get("newer").resolve();
await new Promise(setImmediate);
loads.get("pending").resolve({ id: "pending" });
assert.equal(await pending, false);
assert.equal(out.innerHTML, "newer");
assert.equal(urls.length, 3);

const same = navigator.goByMbid("newer");
loads.get("newer").resolve({ id: "newer" });
await Promise.resolve();
renders.get("newer").resolve();
assert.equal(await same, true);
assert.equal(urls.length, 3);
pushReleaseHistory("");
pushReleaseHistory("");
assert.deepEqual(urls.slice(3), [homeUrl]);
console.log("Release navigation regressions passed.");
