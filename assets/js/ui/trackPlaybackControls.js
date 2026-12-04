export function bindTrackPlaybackControls(root, onToggleTrack) {
  root.querySelectorAll(".track-play").forEach((button) => {
    button.addEventListener("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();

      const index = Number(button.dataset.playTrack);
      if (Number.isInteger(index)) await onToggleTrack(index);
    });
  });
}

export function renderTrackPlaybackControls(root, { isCurrentTrack, playing }) {
  root.querySelectorAll(".track-play").forEach((button) => {
    const isCurrent = isCurrentTrack(Number(button.dataset.playTrack));
    const isPlaying = isCurrent && playing;
    const row = button.closest("tr.track");

    button.classList.toggle("is-current", isCurrent);
    button.classList.toggle("is-playing", isPlaying);
    button.setAttribute("aria-label", isPlaying ? "Pause track" : "Play track");
    button.setAttribute("title", isPlaying ? "Pause" : "Play");
    row?.classList.toggle("is-current", isCurrent);
    row?.classList.toggle("is-playing", isPlaying);
  });
}
