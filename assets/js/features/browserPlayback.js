export function createBrowserPlayback({ audio = new Audio(), onPlayingChange, onPositionChange, onEnded }) {
  let objectUrl = "";

  function releaseObjectUrl() {
    if (!objectUrl) return;
    URL.revokeObjectURL(objectUrl);
    objectUrl = "";
  }

  function setSource(source) {
    const nextObjectUrl = source.kind === "file" ? URL.createObjectURL(source.value) : "";
    try {
      audio.pause();
      audio.src = nextObjectUrl || source.value;
    } catch (error) {
      if (nextObjectUrl) URL.revokeObjectURL(nextObjectUrl);
      throw error;
    }
    releaseObjectUrl();
    objectUrl = nextObjectUrl;
  }

  function clear() {
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    releaseObjectUrl();
  }

  function setPlaying(playing) {
    if (!playing) audio.pause();
    else if (audio.src) return audio.play();
  }

  if (onPlayingChange) {
    audio.addEventListener("play", () => onPlayingChange(true));
    audio.addEventListener("pause", () => onPlayingChange(false));
  }
  if (onEnded) audio.addEventListener("ended", onEnded);
  if (onPositionChange) {
    for (const event of ["timeupdate", "durationchange", "loadedmetadata", "ratechange"]) {
      audio.addEventListener(event, onPositionChange);
    }
  }

  return Object.freeze({
    setSource,
    clear,
    setPlaying,
    toggle() { return setPlaying(audio.paused); },
    seek(seconds) { audio.currentTime = seconds; },
    get playing() { return !audio.paused && !audio.ended; },
    get position() {
      const { currentTime, duration, playbackRate } = audio;
      return { currentTime, duration, playbackRate };
    },
  });
}
