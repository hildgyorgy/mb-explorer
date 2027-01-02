import { setActiveLibrarySource } from "../../assets/js/core/librarySource.js";
import { openArtistPanel } from "../../assets/js/features/artistPanel.js";
import { bindTrackPlayback } from "../../assets/js/features/player.js";
import { bindTrackToggles } from "../../assets/js/features/tracks.js";
import { getRenderer, getRendererRestoreState, waitForSavedRendererRestore } from "../../assets/js/services/upnpRenderer.js";
import { bindPlaybackSetup } from "../../assets/js/ui/playbackSetup.js";
import { bindTrackPlaybackControls } from "../../assets/js/ui/trackPlaybackControls.js";

const $ = (selector) => document.querySelector(selector);
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const unexpectedFetch = (input) => { throw new Error(`Unexpected fixture request: ${input}`); };

async function waitFor(predicate, message) {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    if (predicate()) return;
    await pause(20);
  }
  throw new Error(message);
}

function addPlayButton() {
  const button = document.createElement("button");
  button.className = "track-play";
  button.dataset.playTrack = "0";
  button.textContent = "Play";
  $(".num").append(button);
  return button;
}

function silentWave() {
  const samples = 16000;
  const wave = new DataView(new ArrayBuffer(44 + samples * 2));
  function tag(offset, value) {
    for (let i = 0; i < value.length; i += 1) wave.setUint8(offset + i, value.charCodeAt(i));
  }
  tag(0, "RIFF");
  wave.setUint32(4, wave.byteLength - 8, true);
  tag(8, "WAVEfmt ");
  wave.setUint32(16, 16, true);
  wave.setUint16(20, 1, true);
  wave.setUint16(22, 1, true);
  wave.setUint32(24, 8000, true);
  wave.setUint32(28, 16000, true);
  wave.setUint16(32, 2, true);
  wave.setUint16(34, 16, true);
  tag(36, "data");
  wave.setUint32(40, samples * 2, true);
  return new File([wave.buffer], "fixture.wav", { type: "audio/wav" });
}

async function rendererRestore() {
  const bridgeUrl = "https://bridge.example.test";
  const rendererKey = "musicbrainz-explorer.upnp.renderer";
  const preference = JSON.stringify({ id: "uuid:fixture", bridgeUrl });
  localStorage.setItem(rendererKey, preference);
  localStorage.setItem(`musicbrainz-explorer.upnp.pairing:${bridgeUrl}`, "fixture");
  let reply;
  globalThis.fetch = (input) => {
    if (String(input) !== `${bridgeUrl}/renderers`) return unexpectedFetch(input);
    return new Promise((resolve) => { reply = resolve; });
  };
  setActiveLibrarySource("navidrome");
  bindPlaybackSetup(document);
  assert(getRendererRestoreState() === "restoring", "Saved renderer should be restoring");
  const pending = waitForSavedRendererRestore();
  $("#homeSourceLocal").click();
  const play = addPlayButton();
  bindTrackPlayback($("#out"), [{ title: "Test audio", localTrack: { file: silentWave() } }]);
  play.click();
  await waitFor(() => play.getAttribute("aria-label") === "Pause track", "Local track did not start while the Bridge was pending");
  assert(await pending === "system", "Leaving Navidrome did not settle the restore");
  reply(Response.json({ protocol: 2, renderers: [{ id: "uuid:fixture" }] }));
  await pause(40);
  assert(getRenderer() === null, "A stale Bridge response selected an output");
  assert(localStorage.getItem(rendererKey) === preference, "Renderer preference should survive source changes");

  const seek = $(".mini-player-progress");
  const compactTime = $(".mini-player-time");
  const switchButton = $(".mini-player-meter");
  await waitFor(() => Number(seek.max) === 2, "The player did not load the track duration");
  $(".mini-player-toggle").click();
  await waitFor(() => $(".mini-player-toggle").getAttribute("aria-label") === "Play", "The transport switch did not pause playback");
  assert(compactTime.getBoundingClientRect().top > seek.getBoundingClientRect().bottom, "The compact clock should be below the seek slider");
  switchButton.click();
  const panel = $(".stereo-meter");
  assert(panel?.open && getComputedStyle(compactTime).display === "none", "Now Playing should show only its stacked clock");
  seek.value = "1";
  seek.dispatchEvent(new Event("input"));
  await waitFor(() => $(".stereo-meter-elapsed").textContent === "00:01", "The dashboard clock did not follow seeking");
  assert($(".stereo-meter-duration").textContent === "00:02", "The dashboard clock should show the track duration");
  panel.dispatchEvent(new Event("cancel", { cancelable: true }));
  assert(!panel.open && compactTime.getBoundingClientRect().height > 0, "Closing Now Playing should restore the compact clock");
  assert(compactTime.textContent === "00:01 / 00:02", "The compact clock should retain the seek position");
}

async function artistRetry() {
  const id = "11111111-1111-4111-8111-111111111111";
  const calls = new Map();
  globalThis.fetch = async (input) => {
    const path = new URL(input).pathname;
    const artist = path.endsWith(`/artist/${id}`);
    if (!artist && !path.endsWith("/release-group")) return unexpectedFetch(input);
    const count = (calls.get(path) || 0) + 1;
    calls.set(path, count);
    if (count === 1) return new Response("{}", { status: 500 });
    return Response.json(artist ? { id, name: "Fixture Artist" } : { "release-group-count": 0, "release-groups": [] });
  };
  await openArtistPanel(id, $(".details-inner"), () => {});
  const panel = $(".artist-panel");
  const artistRetry = panel.querySelector(".ap-wiki-slot .request-retry");
  const discographyRetry = panel.querySelector(".ap-disco-retry");
  assert(artistRetry && discographyRetry, "Both retry controls must be present");
  artistRetry.click();
  assert(!artistRetry.isConnected && panel.isConnected, "Artist retry closed its own panel");
  discographyRetry.click();
  assert(!discographyRetry.isConnected && panel.isConnected, "Discography retry closed its own panel");
  await waitFor(() => panel.textContent.includes("Fixture Artist") &&
    calls.get("/ws/2/release-group") === 2, "The panel did not finish retrying");
  $("#outside").click();
  assert(!panel.isConnected, "An outside click should close the panel");
}

function dynamicPlay() {
  const out = $("#out");
  let plays = 0;
  bindTrackToggles(out, [{}]);
  bindTrackPlaybackControls(out, () => { plays += 1; });
  addPlayButton().click();
  assert(plays === 1, "The newly inserted button should start playback");
  assert(!$("tr.details.is-open"), "The newly inserted button opened track details");
  $("tr.track").click();
  assert($("tr.details.is-open"), "The track row should still open track details");
}

globalThis.fetch = unexpectedFetch;
const cases = { "renderer-restore": rendererRestore, "artist-retry": artistRetry, "dynamic-play": dynamicPlay };
try {
  await cases[location.search.slice(1)]();
  document.body.dataset.result = "passed";
} catch (error) {
  document.body.dataset.result = error.message;
}
