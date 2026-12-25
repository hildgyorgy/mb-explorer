import { matchNavidromeTrack, positiveInteger } from "./navidromeMatching.mjs";
import { scoreAlbumSearch } from "../core/albumSearchScoring.js";

const PAGE_SIZE = 500;
const ALBUM_DETAILS_TIMEOUT_MS = 10_000;
const CATALOG_PAGE_TIMEOUT_MS = 30_000;

function key(value) {
  return String(value || "").trim().toLowerCase();
}

function canonicalMbid(value) {
  const text = String(value || "").trim().toLowerCase();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(text)
    ? text
    : "";
}

function normalizeText(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase();
}

function albumFormat(songs) {
  return [...new Set(songs.map((song) => String(song.suffix || "").toUpperCase()).filter(Boolean))].join("/");
}

export function createNavidromeLibrary({ request, streamUrl, rendererStreamUrl, sourceIdentity = "", isCurrent }) {
  let catalog = [];
  const albumInventory = [];
  const albumsByRelease = new Map();
  const albumEntriesByRelease = new Map();
  const tracksByRelease = new Map();

  function mapAlbum(album, songs = null) {
    const releaseMbid = canonicalMbid(album.musicBrainzId);
    if (!releaseMbid) return null;
    const albumSongs = songs || album.song || [];
    return {
      providerSourceId: sourceIdentity,
      source: "navidrome",
      providerAlbumId: album.id,
      album_mbid: releaseMbid,
      album_name: album.name || album.title || "Untitled album",
      artist_name: album.artist || album.displayArtist || "Unknown artist",
      release_year: album.year || album.releaseDate?.year || null,
      media_format: albumFormat(albumSongs),
      detailsLoaded: Array.isArray(songs) || Array.isArray(album.song),
      tracks: albumSongs.map((song) => ({
        providerAlbumId: album.id,
        providerItemId: song.id,
        title: song.title || "Untitled track",
        track_mbid: canonicalMbid(song.musicBrainzId),
        discNumber: positiveInteger(song.discNumber),
        trackNumber: positiveInteger(song.track),
        release_track_mbid: null,
        codec: String(song.suffix || "").toUpperCase(),
        bit_depth: song.bitDepth,
        sample_rate: song.samplingRate,
        bitrate: song.bitRate ? Number(song.bitRate) * 1000 : null,
        channels: song.channelCount,
        duration: song.duration,
        contentType: song.contentType,
        playbackUrl: streamUrl(song.id),
        rendererPlaybackUrl: rendererStreamUrl(song.id),
      })),
    };
  }

  async function load() {
    const seen = new Set();
    for (let offset = 0; ;) {
      const result = await request("getAlbumList2", { type: "alphabeticalByName", offset, size: PAGE_SIZE }, CATALOG_PAGE_TIMEOUT_MS);
      if (!isCurrent()) return;
      const albums = result.albumList2?.album || [];
      if (!albums.length) break;
      if (albums.every((album) => seen.has(album.id))) {
        throw new Error("Navidrome repeated an album page. The catalogue could not be loaded.");
      }
      offset += albums.length;
      albums.forEach((album) => {
        if (seen.has(album.id)) return;
        seen.add(album.id);
        albumInventory.push({
          artist: album.artist || album.displayArtist || "Unknown artist",
          title: album.name || album.title || "Untitled album",
          mbid: canonicalMbid(album.musicBrainzId),
        });
        const mapped = mapAlbum(album);
        if (mapped) {
          if (!albumEntriesByRelease.has(mapped.album_mbid)) albumEntriesByRelease.set(mapped.album_mbid, []);
          albumEntriesByRelease.get(mapped.album_mbid).push(mapped);
          if (!albumsByRelease.has(mapped.album_mbid)) albumsByRelease.set(mapped.album_mbid, mapped);
        }
      });
    }
    catalog = [...albumsByRelease.values()];
  }

  function refreshPlaybackUrls() {
    const tracks = new Set();
    [...catalog, ...albumsByRelease.values()].forEach((album) => {
      (album?.tracks || []).forEach((track) => tracks.add(track));
    });
    tracksByRelease.forEach((byRecording) => {
      byRecording.forEach((matches) => matches.forEach((track) => tracks.add(track)));
    });
    tracks.forEach((track) => {
      track.playbackUrl = streamUrl(track.providerItemId);
      track.rendererPlaybackUrl = rendererStreamUrl(track.providerItemId);
    });
  }

  function getAlbum(releaseMbid) {
    return albumsByRelease.get(key(releaseMbid)) || null;
  }

  function isReleasePlayable(releaseMbid) {
    const album = getAlbum(releaseMbid);
    return !!album?.detailsLoaded && (album.tracks || []).some(
      (track) => !!track.track_mbid && !!track.playbackUrl
    );
  }

  function getTrack(releaseMbid, recordingMbid, mediumPosition, trackPosition, uniqueRecording) {
    const candidates = tracksByRelease.get(key(releaseMbid))?.get(key(recordingMbid)) || [];
    const matched = matchNavidromeTrack(candidates, mediumPosition, trackPosition, uniqueRecording);
    if (!matched) return null;
    const album = getAlbum(releaseMbid);
    return {
      album,
      track: matched,
      providerItemId: matched.providerItemId,
      providerSourceId: sourceIdentity,
      playbackUrl: matched.playbackUrl,
      rendererPlaybackUrl: matched.rendererPlaybackUrl,
    };
  }

  async function search(query, limit = 50) {
    const tokens = (text) => normalizeText(text).split(/\s+/).filter(Boolean);
    const includesAll = (text, words) => {
      const normalized = normalizeText(text);
      return words.every((word) => normalized.includes(word));
    };
    const comma = query.indexOf(",");
    let matches;
    const trackSearchTitles = new Map();
    if (comma === -1) {
      const words = tokens(query);
      if (!words.length) return [];
      const matchedAlbums = new Set(catalog.filter((album) => includesAll(
        [album.artist_name, album.album_name, ...album.tracks.map((track) => track.title)].join(" "),
        words,
      )));
      if (matchedAlbums.size < limit && catalog.some((album) => !album.detailsLoaded)) {
        try {
          const result = await request("search3", {
            query: String(query).trim(), songCount: 100, albumCount: 0, artistCount: 0,
          }, 2500);
          if (!isCurrent()) return [];
          const matchingSongs = (result.searchResult3?.song || []).filter((song) => includesAll(song.title, words));
          const albumIds = new Set(matchingSongs.map((song) => song.albumId));
          matchingSongs.forEach((song) => {
            if (!trackSearchTitles.has(song.albumId)) trackSearchTitles.set(song.albumId, []);
            trackSearchTitles.get(song.albumId).push(song.title);
          });
          catalog.forEach((album) => {
            if (albumIds.has(album.providerAlbumId)) matchedAlbums.add(album);
          });
        } catch {
          if (!isCurrent()) return [];
          // Keep matches from the loaded catalogue if track search is unavailable.
        }
      }
      matches = [...matchedAlbums];
    } else {
      const artistWords = tokens(query.slice(0, comma));
      const title = query.slice(comma + 1).trim();
      const titleWords = tokens(title);
      if (!artistWords.length && !titleWords.length) return [];

      const candidates = catalog.filter((album) => includesAll(album.artist_name, artistWords));
      const matchedAlbums = new Set(candidates.filter((album) =>
        includesAll(album.album_name, titleWords) ||
        album.tracks.some((track) => includesAll(track.title, titleWords))
      ));
      if (titleWords.length && matchedAlbums.size < limit &&
          candidates.some((album) => !matchedAlbums.has(album) && !album.detailsLoaded)) {
        try {
          const result = await request("search3", {
            query: title, songCount: 100, albumCount: 0, artistCount: 0,
          }, 2500);
          if (!isCurrent()) return [];
          const matchingSongs = (result.searchResult3?.song || []).filter((song) => includesAll(song.title, titleWords));
          const albumIds = new Set(matchingSongs.map((song) => song.albumId));
          matchingSongs.forEach((song) => {
            if (!trackSearchTitles.has(song.albumId)) trackSearchTitles.set(song.albumId, []);
            trackSearchTitles.get(song.albumId).push(song.title);
          });
          candidates.forEach((album) => {
            if (albumIds.has(album.providerAlbumId)) matchedAlbums.add(album);
          });
        } catch {
          if (!isCurrent()) return [];
          // Keep catalogue matches if the server's track search is unavailable.
        }
      }
      matches = [...matchedAlbums];
    }
    return matches
      .map((album) => ({
        album,
        match: scoreAlbumSearch({
          ...album,
          tracks: [...album.tracks, ...(trackSearchTitles.get(album.providerAlbumId) || []).map((title) => ({ title }))],
        }, query),
      }))
      .filter(({ match }) => !!match)
      .sort((left, right) => right.match.score - left.match.score)
      .slice(0, limit)
      .map(({ album }) => ({
      mbid: album.album_mbid,
      title: `${album.artist_name} — ${album.album_name}`,
      sub: [album.release_year, album.media_format, "NAVIDROME"].filter(Boolean).join(" · "),
      source: "navidrome",
      }));
  }

  async function prepareRelease(releaseMbid) {
    const album = getAlbum(releaseMbid);
    if (!album) return null;
    const entries = albumEntriesByRelease.get(key(releaseMbid)) || [album];
    const mappedAlbums = [];
    let firstError = null;
    for (const entry of entries) {
      try {
        const detail = await request("getAlbum", { id: entry.providerAlbumId }, ALBUM_DETAILS_TIMEOUT_MS);
        if (!isCurrent()) return null;
        const mapped = mapAlbum(detail.album || {}, detail.album?.song || []);
        if (mapped) mappedAlbums.push(mapped);
      } catch (error) {
        if (!isCurrent()) return null;
        firstError ||= error;
      }
    }
    if (!mappedAlbums.length) {
      if (firstError) throw firstError;
      return album;
    }
    const mapped = {
      ...mappedAlbums[0],
      detailsLoaded: true,
      tracks: mappedAlbums.flatMap((entry) => entry.tracks),
    };
    albumsByRelease.set(key(releaseMbid), mapped);
    catalog = catalog.map((item) => item.album_mbid === mapped.album_mbid ? mapped : item);
    const byRecording = new Map();
    mapped.tracks.forEach((track) => {
      if (!track.track_mbid) return;
      if (!byRecording.has(track.track_mbid)) byRecording.set(track.track_mbid, []);
      byRecording.get(track.track_mbid).push(track);
    });
    tracksByRelease.set(key(releaseMbid), byRecording);
    return mapped;
  }

  return Object.freeze({
    load,
    getAlbum,
    getTrack,
    isReleasePlayable,
    search,
    prepareRelease,
    refreshPlaybackUrls,
    streamUrl,
    get albumCount() { return catalog.length; },
    get totalAlbumCount() { return albumInventory.length; },
    getAlbumInventory() { return albumInventory.map((album) => ({ ...album })); },
  });
}
