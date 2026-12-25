export function playbackSource(entry) {
  const localTrack = entry?.localTrack;
  if (localTrack?.file) return { kind: "file", value: localTrack.file };
  if (localTrack?.playbackUrl) return { kind: "url", value: localTrack.playbackUrl };
  return null;
}

export function isSamePlaybackTrack(active, viewed) {
  if (!active?.localTrack || !viewed?.localTrack) return false;
  const activeTrack = active.localTrack;
  const viewedTrack = viewed.localTrack;
  if (activeTrack.providerItemId || viewedTrack.providerItemId) {
    return !!activeTrack.providerItemId &&
      activeTrack.providerItemId === viewedTrack.providerItemId &&
      activeTrack.providerSourceId === viewedTrack.providerSourceId;
  }
  if (activeTrack.relativePath) {
    return activeTrack.relativePath === viewedTrack.relativePath && activeTrack.sourceId === viewedTrack.sourceId;
  }
  if (activeTrack.file) return activeTrack.file === viewedTrack.file;
  return !!activeTrack.playbackUrl && activeTrack.playbackUrl === viewedTrack.playbackUrl;
}
