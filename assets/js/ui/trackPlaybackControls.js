const boundRoots = new WeakSet();
const boundButtons = new WeakSet();

function bindButton(button, onToggleTrack) {
  if (boundButtons.has(button)) return;
  boundButtons.add(button);
  button.addEventListener("click", async (event) => {
    event.preventDefault();
    event.stopPropagation();
    const index = Number(button.dataset.playTrack);
    if (Number.isInteger(index)) await onToggleTrack(index);
  });
}

export function bindTrackPlaybackControls(root, onToggleTrack) {
  if (boundRoots.has(root)) return;
  boundRoots.add(root);
  if (!root.addEventListener) {
    root.querySelectorAll(".track-play").forEach((button) => bindButton(button, onToggleTrack));
    return;
  }
  root.querySelectorAll(".track-play").forEach((button) => bindButton(button, onToggleTrack));
  root.addEventListener("click", async (event) => {
    const button = event.target.closest(".track-play");
    if (!button || !root.contains(button) || boundButtons.has(button)) return;
    event.preventDefault();
    event.stopPropagation();
    const index = Number(button.dataset.playTrack);
    if (Number.isInteger(index)) await onToggleTrack(index);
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
