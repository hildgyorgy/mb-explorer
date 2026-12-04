import { didlMetadata } from "../services/upnpRenderer.js";

function didlDuration(value) {
  const seconds = Math.round(Number(value));
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  return `${hours}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}

export function remoteItem(entry) {
  const track = entry.localTrack?.track || {};
  const album = entry.localTrack?.album || {};
  const uri = entry.localTrack.playbackUrl;
  const rendererUri = entry.localTrack.rendererPlaybackUrl || "";
  return {
    uri,
    ...(rendererUri ? { rendererUri } : {}),
    metadata: didlMetadata({
      id: track.providerItemId || track.track_mbid || track.recording_mbid || uri,
      title: entry.title || track.title || "Navidrome track",
      artist: entry.artist || album.artist_name || track.artist || "",
      album: album.album_name || track.album || "",
      mime: track.contentType || "audio/flac",
      duration: didlDuration(track.duration),
    }, uri),
  };
}

export function nextRemoteItem(tracks, index, isPlayable) {
  const entry = tracks.slice(index + 1).find(isPlayable);
  return entry ? remoteItem(entry) : null;
}

export function remoteQueue(tracks, index, isPlayable) {
  return {
    current: remoteItem(tracks[index]),
    next: nextRemoteItem(tracks, index, isPlayable),
    items: tracks.slice(index).filter(isPlayable).map(remoteItem),
  };
}

export function parseClock(value) {
  const parts = String(value || "").split(":").map(Number);
  if (parts.length !== 3 || parts.some((part) => !Number.isFinite(part))) return 0;
  return parts[0] * 3600 + parts[1] * 60 + parts[2];
}

export function readRemoteState(state, tracks) {
  const uri = state.CurrentURI || "";
  return {
    playing: state.CurrentTransportState === "PLAYING",
    stopped: state.CurrentTransportState === "STOPPED",
    currentTime: parseClock(state.RelTime),
    duration: parseClock(state.TrackDuration),
    index: tracks.findIndex((item) => item?.localTrack?.playbackUrl === uri),
  };
}

export function createRemotePlaybackStatus() {
  let state = Object.freeze({ playing: false, currentTime: 0, duration: 0 });
  let seekPreview = null;

  function update({ playing, currentTime, duration }, trackChanged = false) {
    state = Object.freeze({ playing, currentTime, duration });
    if (trackChanged) seekPreview = null;
  }

  return {
    get state() { return state; },
    get displayTime() { return seekPreview ?? state.currentTime; },
    update,
    setPlaying(playing) { update({ ...state, playing }); },
    setCurrentTime(currentTime) { update({ ...state, currentTime }); },
    setSeekPreview(seconds) { seekPreview = seconds; },
    reset() { update({ playing: false, currentTime: 0, duration: 0 }, true); },
  };
}
