import { escAttr, escHtml, extractMBID } from "./util.js";

const ENTITY_TYPES = new Set([
  "area", "artist", "event", "instrument", "label", "place",
  "recording", "release", "release-group", "series", "work",
]);

function isEntityId(id) {
  return typeof id === "string" && extractMBID(id) === id;
}

export function mbEntityUrl(type, id) {
  if (!ENTITY_TYPES.has(type) || !isEntityId(id)) return "";
  return `https://musicbrainz.org/${type}/${id}`;
}

function mbEntityLink(type, id, label) {
  const name = escHtml(label);
  const href = mbEntityUrl(type, id);
  return href ? `<a href="${escAttr(href)}" target="_blank" rel="noreferrer">${name}</a>` : name;
}

export function mbArtistLink(artist, creditedName = "") {
  if (!artist) return "";
  return mbEntityLink("artist", artist.id, creditedName || artist.name || "(unknown)");
}

export function mbPlaceLink(place, creditedName = "") {
  if (!place) return "";
  return mbEntityLink("place", place.id, creditedName || place.name || "(place)");
}

export function mbRecordingLink(rec, creditedName = "") {
  return mbEntityLink("recording", rec?.id, creditedName || rec?.title || "(recording)");
}

export function artistCreditToLinks(credits) {
  if (!Array.isArray(credits)) return "";
  return credits.map((credit) => {
    const artist = credit?.artist;
    const name = credit?.name || artist?.name || "(unknown)";
    return mbEntityLink("artist", artist?.id, name) + escHtml(credit?.joinphrase || "");
  }).join("");
}

export function mbWorkUrl(work) {
  return mbEntityUrl("work", work?.id);
}

export function artistPanelLink(artist, creditedName = "") {
  const name = creditedName || artist?.name || "(unknown)";
  if (!isEntityId(artist?.id)) return escHtml(name);
  return `<a href="#" class="artist-panel-link" data-artist-id="${escAttr(artist.id)}"
             aria-label="${escAttr(`Show ${name} details`)}">${escHtml(name)}</a>`;
}
