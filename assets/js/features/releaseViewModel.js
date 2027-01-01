import { artistCreditToText, fmtMs } from "../core/util.js";
import { pickStreamingLinksFromRelease } from "../core/streamingLinks.js";
import { getLocalAlbum, getLocalTrack } from "../services/localLibrary.js";
import { getActiveLibrarySource } from "../core/librarySource.js";
import { getNavidromeAlbum, getNavidromeTrack, isNavidromeConnected, prepareNavidromeRelease } from "../services/navidrome.js";

export async function prepareReleaseView({ rel, requestedMbid = "", cover, covers, coverStatus }, isCurrent = () => true) {
  const title = rel.title || "(untitled)";
  const artist = artistCreditToText(rel["artist-credit"]);
  const date = rel.date || rel["release-events"]?.[0]?.date || "";
  const releaseYear = /^\d{4}(?=-|$)/.exec(date)?.[0] || "";
  const country = rel.country || rel["release-events"]?.[0]?.area?.name || "";

  const labelInfo = (rel["label-info"] || [])[0];
  const label = labelInfo?.label?.name || "";
  const labelId = labelInfo?.label?.id || "";
  const catno = labelInfo?.["catalog-number"] || "";
  const barcode = rel.barcode || "";
  const releaseNotes = String(rel.disambiguation || "").trim();
  const labelCredits = (Array.isArray(rel["label-info"]) ? rel["label-info"] : [])
    .map((entry) => ({
      name: String(entry?.label?.name || "").trim(),
      id: String(entry?.label?.id || "").trim(),
      catalogNumber: String(entry?.["catalog-number"] || "").trim(),
    }))
    .filter((entry) => entry.name || entry.catalogNumber);
  const uniqueLabelCredits = [...new Map(labelCredits.map((entry) => [`${entry.id}|${entry.name}|${entry.catalogNumber}`, entry])).values()];
  const releaseEvents = (Array.isArray(rel["release-events"]) ? rel["release-events"] : [])
    .map((event) => ({
      date: String(event?.date || "").trim(),
      country: String(event?.area?.name || event?.country || "").trim(),
    }))
    .filter((event) => event.date || event.country);
  const uniqueReleaseEvents = [...new Map(releaseEvents.map((event) => [`${event.date}|${event.country}`, event])).values()];

  const annotation = (rel.annotation || "").trim();
  const streaming = pickStreamingLinksFromRelease(rel);

  const gallery = Array.isArray(covers) ? covers : [];
  const coverIndex = Math.max(0, gallery.findIndex((image) => image.front));

  // Small + large variants of the same front cover, for Media Session artwork
  // (some OS "now playing" surfaces render blank if only a large image is given).
  const frontCover = gallery[coverIndex] || null;
  const coverImages = frontCover
    ? { thumb: frontCover.thumb, large: frontCover.large, full: frontCover.full }
    : null;

  // Build flat track list for toggle binding
  const media = rel.media || [];
  const recordingCounts = new Map();
  media.forEach((medium) => (medium.tracks || []).forEach((track) => {
    const recordingId = track.recording?.id;
    if (recordingId) recordingCounts.set(recordingId, (recordingCounts.get(recordingId) || 0) + 1);
  }));
  const flatTracks = [];
  const mediaWithTracks = media.map((medium, mediumIndex) => {
    const tracks = (medium.tracks || []).map((releaseTrack) => {
      // On multi-medium releases (including hybrid SACDs), recording identity
      // alone cannot identify the physical layer. Require disc + track there.
      const allowRecordingFallback = media.length === 1 &&
        recordingCounts.get(releaseTrack.recording?.id) === 1;
      const trackArtist = artistCreditToText(
        releaseTrack["artist-credit"] || releaseTrack.recording?.["artist-credit"] || []
      );
      const track = {
        pos: releaseTrack.position,
        displayNumber: releaseTrack.number ?? releaseTrack.position,
        title: releaseTrack.title,
        releaseTitle: title,
        releaseArtist: artist,
        releaseYear,
        artist: trackArtist && trackArtist !== artist ? trackArtist : "",
        len: fmtMs(releaseTrack.length),
        rec: releaseTrack.recording,
        isLocal: false,
        localTrack: null,
        releaseTrackId: releaseTrack.id,
        mediumPosition: medium.position ?? mediumIndex + 1,
        allowRecordingFallback,
        _i: flatTracks.length,
      };
      flatTracks.push(track);
      return track;
    });

    return {
      index: mediumIndex + 1,
      format: medium.format || "",
      title: medium.title || "",
      trackCount: tracks.length,
      tracks,
      pregap: medium.pregap || null,
      dataTracks: Array.isArray(medium["data-tracks"]) ? medium["data-tracks"] : [],
    };
  });
  const playback = await prepareReleasePlayback(rel, flatTracks, isCurrent, requestedMbid);
  if (!playback) return null;
  return {
    header: {
      title, cover, releaseId: rel.id, artist, date, country, label, labelId, catno,
      labelCredits: uniqueLabelCredits, releaseEvents: uniqueReleaseEvents,
      barcode, releaseNotes, streaming, coverStatus, ...playback, totalTrackCount: flatTracks.length,
    },
    annotation,
    recordingRelationsStatus: rel.recordingRelationsStatus || null,
    coverState: { gallery, index: coverIndex },
    coverImages,
    flatTracks,
    mediaWithTracks,
    viewState: {
      versionsBuilt: false,
      releaseGroupId: rel["release-group"]?.id || "",
      currentReleaseId: rel.id || "",
      localRelease: playback.localRelease,
      localTrackCount: playback.localTrackCount,
    },
  };
}

export async function prepareReleasePlayback(rel, flatTracks, isCurrent = () => true, requestedMbid = "") {
  const activeSource = getActiveLibrarySource();
  const fallbackMbid = String(requestedMbid || "").trim();
  let releaseMbid = rel.id;
  if (activeSource === "local" && !getLocalAlbum(releaseMbid) && fallbackMbid && getLocalAlbum(fallbackMbid)) {
    releaseMbid = fallbackMbid;
  } else if (activeSource === "navidrome" && isNavidromeConnected() &&
      !getNavidromeAlbum(releaseMbid) && fallbackMbid && getNavidromeAlbum(fallbackMbid)) {
    releaseMbid = fallbackMbid;
  }
  let localAlbum = activeSource === "navidrome" ? null : getLocalAlbum(releaseMbid);
  let navidromeLookupFailed = false;
  if (activeSource === "navidrome" && isNavidromeConnected()) {
    try {
      localAlbum = await prepareNavidromeRelease(releaseMbid) || getNavidromeAlbum(releaseMbid);
    } catch (error) {
      if (!isCurrent()) return null;
      console.warn("Navidrome release lookup failed; showing MusicBrainz metadata.", error);
      navidromeLookupFailed = true;
    }
  }
  if (!isCurrent()) return null;
  let localTrackCount = 0;
  flatTracks.forEach((entry) => {
    const localTrack = localAlbum
      ? activeSource === "navidrome"
        ? getNavidromeTrack(releaseMbid, entry.rec?.id, entry.mediumPosition, entry.pos, entry.allowRecordingFallback)
        : getLocalTrack(releaseMbid, entry.rec?.id, entry.releaseTrackId)
      : null;
    entry.localTrack = localTrack;
    entry.isLocal = !!(localTrack?.file || localTrack?.playbackUrl);
    if (entry.isLocal) localTrackCount += 1;
  });
  return { localRelease: !!localAlbum, localTrackCount, navidromeLookupFailed };
}
