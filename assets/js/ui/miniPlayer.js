export const ICONS = {
  previous: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5v14M18 6l-8 6 8 6V6z"/></svg>`,
  play: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>`,
  pause: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h4v14H7zM14 5h4v14h-4z"/></svg>`,
  next: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 5v14M6 6l8 6-8 6V6z"/></svg>`,
  volume: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9v6h4l5 4V5L7 9H3zm12.5-1.5-1.4 1.4a4.5 4.5 0 0 1 0 6.2l1.4 1.4a6.5 6.5 0 0 0 0-9zm2.8-2.8-1.4 1.4a8.5 8.5 0 0 1 0 11.8l1.4 1.4a10.5 10.5 0 0 0 0-14.6z"/></svg>`,
};

export function createMiniPlayer() {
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
    <div class="mini-player-main">
      <span class="mini-player-title"></span>
      <span class="mini-player-quality"></span>
      <div class="mini-player-timeline">
        <input class="mini-player-progress" type="range" min="0" max="0" value="0" step="0.1" aria-label="Track position">
        <span class="mini-player-time">0:00 / 0:00</span>
      </div>
      <span class="mini-player-artist"></span>
      <span class="mini-player-output"></span>
    </div>`;
  return miniPlayer;
}
