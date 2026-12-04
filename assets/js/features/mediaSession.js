function buildArtwork(coverImages) {
  const thumb = coverImages?.thumb || "";
  const large = coverImages?.large || coverImages?.full || "";
  const full = coverImages?.full || "";
  const artwork = [];
  const sources = new Set();

  const addArtwork = (src, sizes = "") => {
    if (!src || sources.has(src)) return;
    sources.add(src);
    artwork.push({ src, ...(sizes ? { sizes, type: "image/jpeg" } : {}) });
  };

  // The small/large Cover Art Archive aliases are 250 and 500 px. When an
  // alias points to the original image, omit its size hint.
  if (thumb !== large && thumb !== full) addArtwork(thumb, "250x250");
  if (large !== full) addArtwork(large, "500x500");
  addArtwork(full);
  if (!artwork.length) addArtwork(large || thumb);
  return artwork;
}

export function createMediaSessionController({ onPlay, onPause, onPrevious, onNext, onSeek }) {
  const supported = () => "mediaSession" in navigator;
  let actionsBound = false;
  let hasPositionState = false;

  function updateMetadata(entry, coverImages) {
    updatePositionState();
    if (!supported() || typeof MediaMetadata !== "function") return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: entry?.title || entry?.localTrack?.track?.title || entry?.localTrack?.file?.name || "",
      artist: entry?.artist || entry?.localTrack?.album?.artist_name || "",
      album: entry?.localTrack?.album?.album_name || "",
      artwork: buildArtwork(coverImages),
    });
  }

  function clearMetadata() {
    updatePositionState();
    if (supported()) navigator.mediaSession.metadata = null;
  }

  function setPlaybackState(state) {
    if (supported()) navigator.mediaSession.playbackState = state;
  }

  function updatePositionState({ duration, currentTime, playbackRate = 1 } = {}) {
    if (!supported() || !("setPositionState" in navigator.mediaSession)) return;
    try {
      if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(currentTime)) {
        if (hasPositionState) navigator.mediaSession.setPositionState();
        hasPositionState = false;
        return;
      }
      navigator.mediaSession.setPositionState({
        duration,
        playbackRate: playbackRate || 1,
        position: Math.max(0, Math.min(currentTime, duration)),
      });
      hasPositionState = true;
    } catch (error) {
      // Some browsers reject calls while metadata/duration is settling.
    }
  }

  function bindActions() {
    if (!supported() || actionsBound) return;
    actionsBound = true;
    const register = (action, handler) => {
      try {
        navigator.mediaSession.setActionHandler(action, handler);
      } catch (error) {
        console.debug(`Media Session action is not supported: ${action}`, error);
      }
    };
    register("play", onPlay);
    register("pause", onPause);
    register("previoustrack", onPrevious);
    register("nexttrack", onNext);
    register("seekto", (event) => {
      if (Number.isFinite(event.seekTime)) return onSeek(event.seekTime);
    });
  }

  return Object.freeze({ updateMetadata, clearMetadata, setPlaybackState, updatePositionState, bindActions });
}
