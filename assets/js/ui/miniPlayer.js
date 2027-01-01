const ICONS = {
  previous: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5v14M18 6l-8 6 8 6V6z"/></svg>`,
  play: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>`,
  pause: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h4v14H7zM14 5h4v14h-4z"/></svg>`,
  next: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 5v14M6 6l8 6-8 6V6z"/></svg>`,
  meter: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 16a9 9 0 0 1 18 0M5 18h14m-7-3 4-6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  volume: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9v6h4l5 4V5L7 9H3zm12.5-1.5-1.4 1.4a4.5 4.5 0 0 1 0 6.2l1.4 1.4a6.5 6.5 0 0 0 0-9zm2.8-2.8-1.4 1.4a8.5 8.5 0 0 1 0 11.8l1.4 1.4a10.5 10.5 0 0 0 0-14.6z"/></svg>`,
};

export function volumePercent(value, minimum, maximum) {
  return Math.round((value - minimum) * 100 / (maximum - minimum));
}

export function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const minutes = Math.floor(seconds / 60);
  const remainder = Math.floor(seconds % 60);
  return `${minutes}:${String(remainder).padStart(2, "0")}`;
}

function formatSampleRate(sampleRate) {
  const value = Number(sampleRate);
  if (!Number.isFinite(value) || value <= 0) return "";
  const kilohertz = value / 1000;
  return `${Number.isInteger(kilohertz) ? kilohertz : kilohertz.toFixed(1)} kHz`;
}

function formatChannels(channels) {
  const value = Number(channels);
  if (!Number.isInteger(value) || value <= 0) return "";
  if (value === 1) return "MONO";
  if (value === 2) return "STEREO";
  return `${value} CHANNELS`;
}

export function sourceFileDetails(track, source) {
  const bitDepth = Number(track?.bit_depth);
  const bitrate = Number(track?.bitrate);
  return {
    source: source === "navidrome" ? "Navidrome" : "Local file",
    format: String(track?.codec || "").toUpperCase(),
    bitDepth: Number.isFinite(bitDepth) && bitDepth > 0 ? `${bitDepth}-bit` : "",
    bitrate: Number.isFinite(bitrate) && bitrate > 0 ? `${Math.round(bitrate / 1000)} kbps` : "",
    sampleRate: formatSampleRate(track?.sample_rate),
  };
}

export function formatSource(track, source) {
  const { source: label, format, sampleRate, bitDepth, bitrate } = sourceFileDetails(track, source);
  const channels = formatChannels(track?.channels);
  const details = [format === "AAC" ? bitrate : bitDepth, sampleRate].filter(Boolean).join(" / ");
  const quality = [format, details].filter(Boolean).join(" · ");
  return [label.toUpperCase(), quality, channels].filter(Boolean).join(" • ");
}

export function formatArtistAlbum(entry) {
  const artist = entry?.artist || entry?.localTrack?.album?.artist_name ||
    entry?.localTrack?.track?.artist || "";
  const album = entry?.localTrack?.album?.album_name ||
    entry?.localTrack?.track?.album || "";
  return [artist, album].filter(Boolean).join(": ");
}

export function createMiniPlayer({ onPrevious, onNext, onToggle, onSeekInput, onSeekChange, onMeter }) {
  const miniPlayer = document.createElement("section");
  miniPlayer.className = "mini-player";
  miniPlayer.setAttribute("aria-label", "Now playing");
  miniPlayer.hidden = true;
  miniPlayer.innerHTML = `
    <div class="mini-player-controls">
      <button class="mini-player-button" type="button" data-player-action="previous" aria-label="Previous track">${ICONS.previous}</button>
      <button class="mini-player-button mini-player-toggle" type="button" data-player-action="toggle" aria-label="Play">${ICONS.play}</button>
      <button class="mini-player-button" type="button" data-player-action="next" aria-label="Next track">${ICONS.next}</button>
      <div class="mini-player-volume" hidden>
        <button class="mini-player-button mini-player-volume-button" type="button" aria-label="UPnP volume" aria-controls="miniPlayerVolume" aria-expanded="false" title="UPnP volume">${ICONS.volume}</button>
        <div class="mini-player-volume-popover" id="miniPlayerVolume" role="group" aria-label="UPnP volume" hidden>
          <span class="mini-player-volume-value">—</span>
          <input class="mini-player-volume-range" type="range" orient="vertical" min="0" max="100" value="0" step="1" aria-label="UPnP renderer volume" aria-orientation="vertical" disabled>
          <span class="mini-player-volume-status" role="status" aria-live="polite"></span>
        </div>
      </div>
    </div>
    <p class="mini-player-status" role="status" aria-live="polite" hidden></p>
    <div class="mini-player-main">
      <span class="mini-player-title"></span>
      <div class="mini-player-meter-anchor">
        <button class="mini-player-button mini-player-meter" type="button" aria-label="Open now playing display" aria-haspopup="dialog" aria-expanded="false" aria-describedby="miniPlayerMeterTooltip" hidden>${ICONS.meter}</button>
        <span class="mini-player-meter-tooltip" id="miniPlayerMeterTooltip" role="tooltip">Now Playing view ON/OFF. May switch to Web Audio on some browsers.</span>
      </div>
      <span class="mini-player-quality"></span>
      <input class="mini-player-progress" type="range" min="0" max="0" value="0" step="0.1" aria-label="Track position">
      <span class="mini-player-time">0:00 / 0:00</span>
      <span class="mini-player-artist"></span>
      <span class="mini-player-output"></span>
    </div>`;
  miniPlayer.querySelector('[data-player-action="previous"]').addEventListener("click", onPrevious);
  miniPlayer.querySelector('[data-player-action="next"]').addEventListener("click", onNext);
  miniPlayer.querySelector('[data-player-action="toggle"]').addEventListener("click", onToggle);
  const meter = miniPlayer.querySelector(".mini-player-meter");
  meter.addEventListener("click", onMeter);
  function clearPointerFocus() { delete meter.dataset.pointerFocus; }
  meter.addEventListener("blur", clearPointerFocus);
  meter.addEventListener("keydown", clearPointerFocus);
  const meterTooltip = miniPlayer.querySelector("#miniPlayerMeterTooltip");
  function resetTooltip() { delete meter.dataset.tooltipDismissed; }
  meter.addEventListener("pointerenter", resetTooltip);
  meter.addEventListener("focus", resetTooltip);
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !meterTooltip.isConnected || getComputedStyle(meterTooltip).visibility !== "visible") return;
    meter.dataset.tooltipDismissed = "";
    event.preventDefault();
  });

  const progress = miniPlayer.querySelector(".mini-player-progress");
  function bindSeekEvent(eventName, handler) {
    progress.addEventListener(eventName, () => {
      const seconds = Number(progress.value);
      if (Number.isFinite(seconds)) handler(seconds);
    });
  }
  bindSeekEvent("input", onSeekInput);
  bindSeekEvent("change", onSeekChange);
  return miniPlayer;
}

export function renderMiniPlayer(player, { entry, playableTrackCount, playing, source, rendererName, currentTime, duration, meterAvailable, statusMessage = "" }) {
  const hasTrack = !!entry;
  const visible = hasTrack || playableTrackCount > 0;
  player.hidden = !visible;
  player.querySelector(".mini-player-meter").hidden = !meterAvailable;
  document.body.classList.toggle("has-mini-player", visible);
  if (!visible) return;
  const status = player.querySelector(".mini-player-status");
  if (status) {
    status.textContent = statusMessage;
    status.hidden = !statusMessage;
  }

  const toggle = player.querySelector(".mini-player-toggle");
  toggle.innerHTML = playing ? ICONS.pause : ICONS.play;
  toggle.setAttribute("aria-label", playing ? "Pause" : "Play");
  player.querySelector('[data-player-action="previous"]').disabled = !hasTrack;
  player.querySelector('[data-player-action="next"]').disabled = !hasTrack;

  const title = player.querySelector(".mini-player-title");
  const artist = player.querySelector(".mini-player-artist");
  const quality = player.querySelector(".mini-player-quality");
  const output = player.querySelector(".mini-player-output");
  if (entry) {
    title.textContent = entry.title || entry.localTrack.track?.title || entry.localTrack.file?.name || "";
    artist.textContent = formatArtistAlbum(entry);
    quality.textContent = formatSource(entry.localTrack.track, source);
    output.textContent = rendererName ? `UPNP • ${rendererName}` : "SYSTEM AUDIO";
  } else {
    title.textContent = "Ready to play";
    artist.textContent = `${playableTrackCount.toLocaleString()} available ${playableTrackCount === 1 ? "track" : "tracks"}`;
    quality.textContent = "";
    output.textContent = "";
  }

  const progress = player.querySelector(".mini-player-progress");
  progress.disabled = !hasTrack;
  progress.max = String(duration);
  progress.value = String(Math.min(currentTime, duration || currentTime));
  progress.style.setProperty("--player-progress", duration ? `${(currentTime / duration) * 100}%` : "0%");
  const time = player.querySelector(".mini-player-time");
  time.textContent = `${formatTime(currentTime)} / ${formatTime(duration)}`;
}
