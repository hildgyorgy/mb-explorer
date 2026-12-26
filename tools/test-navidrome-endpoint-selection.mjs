import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { removeObsoleteNavidromeProfile } from "../assets/js/services/navidromeProfile.js";
import { normalizeHomeBaseUrl, usesUnencryptedHomeEndpoint } from "../assets/js/services/navidromeClient.js";

for (const value of ["http://[::1]:4533", "http://[fd00::1]:4533", "http://[fc12::1]:4533", "http://[fe80::1]:4533", "http://nas:4533", "http://music.local:4533", "http://192.168.1.10:4533"]) {
  assert.ok(normalizeHomeBaseUrl(value), `${value} should be accepted`);
}
assert.throws(() => normalizeHomeBaseUrl("http://[2606:4700:4700::1111]:4533"), /local hostname or private IP/);
assert.equal(usesUnencryptedHomeEndpoint("http://192.168.1.10:4533", "http:"), true);
assert.equal(usesUnencryptedHomeEndpoint("http://192.168.1.10:4533", "https:"), false);
assert.equal(usesUnencryptedHomeEndpoint("http://127.0.0.1:4533", "http:"), false);
const { forgetBridgePairingCode, getBridgePairingCode } = await import("../assets/js/services/upnpRenderer.js");

const storage = new Map();
let allowStorageWrites = true;
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem(key, value) {
    if (!allowStorageWrites) throw new DOMException("Storage is full", "QuotaExceededError");
    storage.set(key, String(value));
  },
  removeItem: (key) => storage.delete(key),
};
{
  const retiredKey = "musicards.navidrome.profile";
  const currentKey = "musicbrainz-explorer.navidrome.profile";
  storage.set(retiredKey, "obsolete fixture");
  storage.set(currentKey, "current fixture");
  removeObsoleteNavidromeProfile();
  assert.equal(storage.has(retiredKey), false);
  assert.equal(storage.get(currentKey), "current fixture");
  storage.delete(currentKey);
}
globalThis.CustomEvent = class CustomEvent {
  constructor(type, options = {}) { this.type = type; this.detail = options.detail; }
};
globalThis.window = {
  setTimeout,
  clearTimeout,
  dispatchEvent() {},
};
const bridgeUrl = "http://127.0.0.1:9181";
storage.set(`musicbrainz-explorer.upnp.pairing:${bridgeUrl}`, "test-pairing-code");
assert.equal(getBridgePairingCode(bridgeUrl), "test-pairing-code");
forgetBridgePairingCode(bridgeUrl);
assert.equal(storage.has(`musicbrainz-explorer.upnp.pairing:${bridgeUrl}`), false);
assert.equal(getBridgePairingCode(bridgeUrl), "");

const {
  connectNavidrome,
  forgetSavedNavidromeLogin,
  getNavidromeAlbum,
  isNavidromeConnected,
  getSavedNavidromeSettings,
  prepareNavidromeRelease,
  refreshNavidromeEndpoint,
  searchNavidromeLibrary,
  streamUrl,
} = await import("../assets/js/services/navidrome.js");

function ok(payload) {
  return {
    ok: true,
    async json() { return { "subsonic-response": { status: "ok", ...payload } }; },
  };
}

{
  const releaseMbid = "22222222-2222-4222-8222-222222222222";
  globalThis.fetch = async (input, options) => {
    const url = new URL(input);
    if (url.pathname.endsWith("/ping.view")) return ok({ openSubsonic: true });
    return ok({ albumList2: { album: Number(options.body.get("offset"))
      ? [] : [{ id: "working", musicBrainzId: releaseMbid }] } });
  };
  await connectWith(globalThis.fetch);
  assert.equal(getNavidromeAlbum(releaseMbid)?.providerAlbumId, "working");
  globalThis.fetch = async () => ok({ status: "failed", error: { code: 40, message: "Invalid login" } });
  await assert.rejects(connectNavidrome({
    serverUrl: "https://music.example.com", username: "listener", userPassword: "wrong",
  }), /Invalid login/);
  assert.equal(isNavidromeConnected(), true);
  assert.equal(getNavidromeAlbum(releaseMbid)?.providerAlbumId, "working");
}

async function connectWith(fetchImplementation) {
  globalThis.fetch = fetchImplementation;
  return connectNavidrome({
    name: "Test Navidrome",
    serverUrl: "https://music.example.com",
    homeServerUrl: "http://server.local:4533",
    username: "listener",
    userPassword: "secret",
  });
}

{
  const milesRelease = "353021d1-3d84-4f17-9fe4-66788d785a9d";
  const otherRelease = "11111111-1111-4111-8111-111111111111";
  const trackQueries = [];
  await connectWith(async (url, options) => {
    const path = new URL(url).pathname;
    if (path === "/rest/ping.view") return ok({ openSubsonic: true, type: "navidrome" });
    if (path === "/rest/search3.view") {
      trackQueries.push(options.body.get("query"));
      return ok({ searchResult3: { song: [
        { title: "So What", albumId: "miles" },
        { title: "So What", albumId: "other" },
        { title: "Another track", albumId: "other" },
      ] } });
    }
    if (Number(options.body.get("offset"))) return ok({ albumList2: { album: [] } });
    return ok({ albumList2: { album: [
      { id: "miles", artist: "Miles Davis", name: "Kind of Blue", musicBrainzId: milesRelease },
      { id: "other", artist: "Other Artist", name: "Miles Davis Tribute", musicBrainzId: otherRelease },
    ] } });
  });
  const idsFor = async (query) => (await searchNavidromeLibrary(query)).map((item) => item.mbid);
  assert.deepEqual(await idsFor("miles davis,"), [milesRelease]);
  assert.deepEqual(await idsFor(", miles davis"), [otherRelease]);
  assert.deepEqual(await idsFor("other artist, kind of blue"), []);
  assert.deepEqual(await idsFor("miles davis, so what"), [milesRelease]);
  assert.deepEqual(await idsFor(", so what"), [milesRelease, otherRelease]);
  assert.deepEqual(trackQueries, ["miles davis", "kind of blue", "so what", "so what"]);
}

{
  const requests = [];
  const result = await connectWith(async (url, options) => {
    requests.push(String(url));
    if (String(url).includes("/rest/ping.view")) return ok({ openSubsonic: true, type: "navidrome" });
    if (Number(options.body.get("offset"))) return ok({ albumList2: { album: [] } });
    return ok({ albumList2: { album: [{
      id: "album-1",
      name: "Test album",
      artist: "Test artist",
      musicBrainzId: "353021d1-3d84-4f17-9fe4-66788d785a9d",
      song: [{
        id: "song-1",
        title: "Test track",
        musicBrainzId: "11111111-1111-4111-8111-111111111111",
        discNumber: 1,
        track: 1,
        suffix: "flac",
      }],
    }] } });
  });
  assert.equal(result.profile.activeEndpoint, "local");
  assert.equal(result.profile.baseUrl.hostname, "server.local");
  assert.ok(requests.every((url) => url.startsWith("http://server.local:4533/")));

  globalThis.fetch = async (url) => {
    if (String(url).startsWith("http://server.local:4533/")) throw new TypeError("Local endpoint unavailable");
    return ok({ openSubsonic: true, type: "navidrome" });
  };
  const remoteRefresh = await refreshNavidromeEndpoint();
  assert.deepEqual(remoteRefresh, { changed: true, activeEndpoint: "remote" });
  assert.ok(getNavidromeAlbum("353021d1-3d84-4f17-9fe4-66788d785a9d").tracks[0].playbackUrl.startsWith("https://music.example.com/"));

  globalThis.fetch = async () => ok({ openSubsonic: true, type: "navidrome" });
  const localRefresh = await refreshNavidromeEndpoint();
  assert.deepEqual(localRefresh, { changed: true, activeEndpoint: "local" });
  assert.ok(getNavidromeAlbum("353021d1-3d84-4f17-9fe4-66788d785a9d").tracks[0].playbackUrl.startsWith("http://server.local:4533/"));
}

{
  const requests = [];
  const result = await connectWith(async (url) => {
    const address = String(url);
    requests.push(address);
    if (address.startsWith("http://server.local:4533/")) throw new TypeError("Local endpoint unavailable");
    if (address.includes("/rest/ping.view")) return ok({ openSubsonic: true, type: "navidrome" });
    return ok({ albumList2: { album: [] } });
  });
  assert.equal(result.profile.activeEndpoint, "remote");
  assert.equal(result.profile.baseUrl.hostname, "music.example.com");
  assert.ok(requests.some((url) => url.startsWith("http://server.local:4533/")));
  assert.ok(requests.some((url) => url.startsWith("https://music.example.com/")));
}

{
  const requests = [];
  const result = await connectWith(async (url) => {
    const path = new URL(url).pathname;
    requests.push(path);
    if (path === "/rest/ping.view") return ok({ openSubsonic: true, type: "lms" });
    return ok({ albumList2: { album: [] } });
  });
  assert.equal(result.profile.activeEndpoint, "local");
  assert.deepEqual(requests, ["/rest/ping.view", "/rest/getAlbumList2.view"]);

  await assert.rejects(
    connectWith(async () => ok({ type: "navidrome" })),
    /did not report OpenSubsonic support/
  );
}

{
  globalThis.location = { protocol: "https:" };
  const requests = [];
  const result = await connectWith(async (url) => {
    const address = String(url);
    requests.push(address);
    if (address.includes("/rest/ping.view")) return ok({ openSubsonic: true, type: "navidrome" });
    return ok({ albumList2: { album: [] } });
  });
  assert.equal(result.profile.activeEndpoint, "remote");
  assert.ok(requests.every((url) => url.startsWith("https://music.example.com/")));

  await assert.rejects(
    connectWith(async () => { throw new TypeError("Load failed"); }),
    /HTTPS page cannot connect directly to the HTTP local address/
  );
  delete globalThis.location;
}

{
  const connectRemote = () => connectNavidrome({
    serverUrl: "https://music.example.com",
    username: "listener",
    userPassword: "secret",
  });
  globalThis.fetch = async (_url, options) => {
    if (options.method === "GET") return ok({ status: "failed" });
    throw new TypeError("Load failed");
  };
  await assert.rejects(connectRemote(), /browser can reach music\.example\.com, but the Navidrome POST request failed/);

  globalThis.fetch = async () => { throw new TypeError("Load failed"); };
  await assert.rejects(connectRemote(), /browser could not fetch the Navidrome API at music\.example\.com/);
}

{
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const safari = "Version/26.0 Mobile/15E148 Safari/604.1";
  const connectRemote = (host) => connectNavidrome({
    serverUrl: `https://${host}`,
    username: "listener",
    userPassword: "secret",
  });
  const relayHelp = /Check that Tailscale is connected.*iCloud Private Relay/;
  const genericHelp = /browser could not fetch the Navidrome API/;
  globalThis.fetch = async () => { throw new TypeError("Load failed"); };
  try {
    for (const [browser, host, expected] of [
      [{ userAgent: `iPhone ${safari}` }, "music.tail-example.ts.net", relayHelp],
      [{ userAgent: `Macintosh ${safari}`, platform: "MacIntel", maxTouchPoints: 5 }, "music.tail-example.ts.net", relayHelp],
      [{ userAgent: `Macintosh ${safari}`, platform: "MacIntel", maxTouchPoints: 0 }, "music.tail-example.ts.net", genericHelp],
      [{ userAgent: `iPhone EdgiOS/140.0 ${safari}` }, "music.tail-example.ts.net", genericHelp],
      [{ userAgent: `iPhone ${safari}` }, "music.example.com", genericHelp],
    ]) {
      Object.defineProperty(globalThis, "navigator", { configurable: true, value: browser });
      await assert.rejects(connectRemote(host), expected);
    }

    globalThis.fetch = async (_url, options) => {
      if (options.method === "GET") return ok({ status: "failed" });
      throw new TypeError("Load failed");
    };
    await assert.rejects(connectRemote("music.tail-example.ts.net"), /Navidrome POST request failed/);

    globalThis.fetch = async () => ok({ status: "failed", error: { code: 40, message: "Invalid login" } });
    await assert.rejects(connectRemote("music.tail-example.ts.net"), /Invalid login/);
  } finally {
    Object.defineProperty(globalThis, "navigator", navigatorDescriptor);
  }
}

{
  const savedSettings = {
    serverUrl: "https://music.example.com",
    homeServerUrl: "http://server.local:4533",
    username: "listener",
  };
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url: String(url), token: options.body.get("t"), redirect: options.redirect });
    if (String(url).includes("/rest/ping.view")) return ok({ openSubsonic: true, type: "navidrome" });
    return ok({ albumList2: { album: [] } });
  };
  await connectNavidrome({ ...savedSettings, userPassword: "secret" });
  const savedToken = requests[0].token;
  assert.ok(savedToken);
  const profileKey = "musicbrainz-explorer.navidrome.profile";
  const savedProfile = storage.get(profileKey);
  assert.ok(savedProfile);
  assert.deepEqual(getSavedNavidromeSettings(), {
    serverUrl: "https://music.example.com/",
    homeServerUrl: "http://server.local:4533/",
    username: "listener",
    canRestore: true,
  });
  requests.length = 0;
  allowStorageWrites = false;
  try {
    await connectNavidrome({ ...savedSettings, serverUrl: "https://music.example.com/" });
  } finally {
    allowStorageWrites = true;
  }
  assert.ok(requests.length > 0);
  assert.ok(requests.every(({ token, redirect }) => token === savedToken && redirect === "error"));
  assert.equal(storage.get(profileKey), savedProfile);
  requests.length = 0;
  for (const change of [
    { serverUrl: "https://another.example.com" },
    { serverUrl: "https://music.example.com/another-library" },
    { homeServerUrl: "http://another.local:4533" },
    { username: "another-user" },
  ]) {
    await assert.rejects(connectNavidrome({ ...savedSettings, ...change }), /Re-enter your Navidrome password/);
  }
  assert.equal(requests.length, 0);

  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { userAgent: "iPhone" } });
  try {
    const phoneSettings = { serverUrl: savedSettings.serverUrl, username: savedSettings.username, preserveSavedHomeUrl: true };
    const restored = await connectNavidrome(phoneSettings);
    assert.equal(restored.profile.activeEndpoint, "remote");
    assert.equal(restored.profile.homeBaseUrl.href, "http://server.local:4533/");
    assert.ok(requests.every(({ url, token }) => url.startsWith("https://music.example.com/") && token === savedToken));
    const changed = await connectNavidrome({
      ...phoneSettings, serverUrl: "https://another.example.com", userPassword: "secret",
    });
    assert.equal(changed.profile.homeBaseUrl, null);
    await connectNavidrome({ ...savedSettings, userPassword: "secret" });
  } finally {
    Object.defineProperty(globalThis, "navigator", navigatorDescriptor);
  }

  globalThis.location = { protocol: "https:" };
  globalThis.fetch = async () => ok({ status: "failed", error: { code: 40, message: "Invalid login" } });
  await assert.rejects(connectNavidrome(savedSettings), /rejected the saved login/i);
  forgetSavedNavidromeLogin();
  assert.equal(storage.has(profileKey), false);
  assert.equal(getSavedNavidromeSettings(), null);
  delete globalThis.location;
}

{
  let finishOldConnection;
  const requests = [];
  globalThis.fetch = async (input, options) => {
    const url = new URL(input);
    requests.push({ url, username: options.body.get("u"), salt: options.body.get("s"), token: options.body.get("t") });
    if (url.hostname === "older.example.com") {
      return new Promise((resolve) => { finishOldConnection = resolve; });
    }
    return url.pathname.endsWith("/ping.view")
      ? ok({ openSubsonic: true })
      : ok({ albumList2: { album: [] } });
  };
  const old = connectNavidrome({ serverUrl: "https://older.example.com", username: "older", userPassword: "old fixture" });
  const latest = await connectNavidrome({ serverUrl: "https://newer.example.com", username: "newer", userPassword: "árvíz fixture" });
  finishOldConnection(ok({ openSubsonic: true }));
  assert.equal(await old, null);
  assert.equal(latest.profile.baseUrl.hostname, "newer.example.com");
  assert.deepEqual(requests.map(({ username }) => username), ["older", "newer", "newer"]);
  for (const { username, salt, token } of requests) {
    const password = username === "older" ? "old fixture" : "árvíz fixture";
    assert.equal(token, createHash("md5").update(password + salt).digest("hex"));
  }
  const stream = new URL(streamUrl("song-1"));
  assert.equal(stream.hostname, "newer.example.com");
  assert.equal(stream.searchParams.get("t"), requests[2].token);
}

{
  const releaseMbid = "353021d1-3d84-4f17-9fe4-66788d785a9d";
  const oldAlbum = { id: "old", name: "Old catalogue album", artist: "Artist", musicBrainzId: releaseMbid };
  const newAlbum = { ...oldAlbum, id: "new", name: "New catalogue album" };
  const pending = new Map();
  globalThis.fetch = async (input, options) => {
    const url = new URL(input);
    if (url.pathname.endsWith("/ping.view")) return ok({ openSubsonic: true });
    if (url.pathname.endsWith("/getAlbumList2.view")) {
      const currentAlbum = url.hostname === "newer.example.com" ? newAlbum : oldAlbum;
      return ok({ albumList2: { album: Number(options.body.get("offset")) ? [] : [currentAlbum] } });
    }
    if (url.pathname.endsWith("/search3.view") && options.body.get("query") !== "Hidden track") {
      return ok({ searchResult3: { song: [] } });
    }
    return new Promise((resolve) => pending.set(url.pathname, resolve));
  };
  await connectNavidrome({ serverUrl: "https://older.example.com", username: "older", userPassword: "old fixture" });
  const oldSearch = searchNavidromeLibrary("Artist, Hidden track");
  const oldDetail = prepareNavidromeRelease(releaseMbid);
  await connectNavidrome({ serverUrl: "https://newer.example.com", username: "newer", userPassword: "new fixture" });

  pending.get("/rest/search3.view")(ok({ searchResult3: { song: [{ title: "Hidden track", albumId: oldAlbum.id }] } }));
  pending.get("/rest/getAlbum.view")(ok({ album: { ...oldAlbum, song: [] } }));
  assert.deepEqual(await oldSearch, []);
  assert.equal(await oldDetail, null);
  assert.equal(getNavidromeAlbum(releaseMbid).providerAlbumId, newAlbum.id);
  assert.deepEqual((await searchNavidromeLibrary("new catalogue")).map((item) => item.mbid), [releaseMbid]);
}

{
  const { createNavidromeLibrary } = await import("../assets/js/services/navidromeLibrary.js");
  const albums = Array.from({ length: 1300 }, (_, index) => ({
    id: String(index),
    musicBrainzId: `01234567-1234-4123-8123-${String(index).padStart(12, "0")}`,
  }));
  const offsets = [];
  const library = createNavidromeLibrary({
    isCurrent: () => true,
    request: async (_, { offset }) => {
      offsets.push(offset);
      return { albumList2: { album: albums.slice(offset, offset + 200) } };
    },
  });
  await library.load();
  assert.deepEqual(offsets, [0, 200, 400, 600, 800, 1000, 1200, 1300]);
  assert.ok(albums.every(({ musicBrainzId }) => library.getAlbum(musicBrainzId)));

  const repeating = createNavidromeLibrary({
    isCurrent: () => true,
    request: async () => ({ albumList2: { album: albums.slice(0, 200) } }),
  });
  await assert.rejects(repeating.load(), /repeated an album page/);
}

console.log("Navidrome endpoint selection, connection isolation and catalogue paging regressions passed.");
