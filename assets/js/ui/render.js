import { escHtml, escAttr, artistCreditToText, fmtMs, mediumLabel, relDateLabel } from "../core/util.js";
import { ICON_SPOTIFY, ICON_APPLE_MUSIC, ICON_TIDAL, ICON_QOBUZ, ICON_DISCOGS } from "./icons.js";
import { buildTrackRows, isClassicalWork } from "../core/classicalTitle.js";
import { mbEntityUrl } from "../core/mbLinks.js";
import { getPrimaryWorkFromRecording, parseCreatorsFromWork, prettyRelRole, relationAttributeNames } from "../features/trackDetails.js";

function streamingButton(label, url, icon, source) {
  if (!url) return "";
  const sourceLabel = source ? ` — ${source.title}${source.date ? ` (${source.date})` : ""}` : "";
  return `<a class="stream-btn pill${source ? " stream-btn--borrowed" : ""}" href="${escAttr(url)}" target="_blank" rel="noreferrer noopener" aria-label="${escAttr(label + sourceLabel)}" title="${escAttr(label + sourceLabel)}">${icon}</a>`;
}

export function renderHeader({
  title,
  cover,
  coverStatus,
  releaseId,
  artist,
  date,
  country,
  label,
  labelId,
  catno,
  labelCredits = [],
  releaseEvents = [],
  barcode,
  releaseNotes,
  streaming,
  localRelease,
  localTrackCount,
  navidromeLookupFailed,
  totalTrackCount,
}) {
  const mbLink = mbEntityUrl("release", releaseId);
  const allLabelCredits = labelCredits.length ? labelCredits : (label ? [{ name: label, id: labelId, catalogNumber: catno }] : []);
  const allLabelHtml = allLabelCredits.length
    ? allLabelCredits.map((entry) => {
      const url = mbEntityUrl("label", entry.id);
      const name = entry.name ? (url
        ? `<a href="${escAttr(url)}" target="_blank" rel="noreferrer noopener">${escHtml(entry.name)}</a>`
        : escHtml(entry.name)) : "<span class='muted'>(unnamed label)</span>";
      return `${name}${entry.catalogNumber ? ` <span class="muted">(${escHtml(entry.catalogNumber)})</span>` : ""}`;
    }).join("; ")
    : "<span class='muted'>(n/a)</span>";
  const allEventsHtml = releaseEvents.length
    ? releaseEvents.map((event) => [event.date, event.country].filter(Boolean).map(escHtml).join(" · ")).filter(Boolean).join("; ")
    : [date, country].filter(Boolean).map(escHtml).join(" · ");
  return `
    <section class="header-hero">
      <div class="header-cover">
        <div class="cover-box">
          ${cover ? `<img id="coverImg" src="${escAttr(cover)}" alt="Cover">` : ""}
        </div>
        ${coverStatus?.state === "error" ? `<div class="metadata-status" role="status">Cover art could not be loaded: ${escHtml(coverStatus.error || "request failed")}</div>` : ""}
      </div>

      <div class="header-main">
        <h1>${escHtml(title)}</h1>

        <div class="artist">
          ${artist ? escHtml(artist) : "<span class='muted'>(n/a)</span>"}
        </div>

        ${(() => {
          const sp = streaming?.spotifyUrl || "";
          const am = streaming?.appleMusicUrl || "";
          const td = streaming?.tidalUrl || "";
          const qb = streaming?.qobuzUrl || "";
          const dg = streaming?.discogsUrl || "";

          if (!sp && !am && !td && !qb && !dg) return "";
          return `
            <div class="streaming">
              ${streamingButton("Discogs", dg, ICON_DISCOGS)}
              ${streamingButton("Spotify", sp, ICON_SPOTIFY, streaming?.borrowed?.spotifyUrl)}
              ${streamingButton("Apple Music", am, ICON_APPLE_MUSIC, streaming?.borrowed?.appleMusicUrl)}
              ${streamingButton("Tidal", td, ICON_TIDAL, streaming?.borrowed?.tidalUrl)}
              ${streamingButton("Qobuz", qb, ICON_QOBUZ, streaming?.borrowed?.qobuzUrl)}
            </div>
          `;
        })()}

        <div class="meta">
          ${releaseEvents.length > 1
            ? `<div><span class="meta-k">Release events:</span> ${allEventsHtml}</div>`
            : `<div><span class="meta-k">Date:</span> ${date ? escHtml(date) : "<span class='muted'>(n/a)</span>"}</div>
          <div><span class="meta-k">Country:</span> ${country ? escHtml(country) : "<span class='muted'>(n/a)</span>"}</div>`}
          <div><span class="meta-k">Label:</span> ${allLabelHtml}</div>
          <div><span class="meta-k">Barcode:</span> ${barcode ? escHtml(barcode) : "<span class='muted'>(n/a)</span>"}</div>
          ${releaseNotes ? `<div><span class="meta-k">Notes:</span> <span class="muted">${escHtml(releaseNotes)}</span></div>` : ""}
        </div>
        ${localRelease ? `
          <div class="local-availability">
            <span class="meta-k">Local:</span>
            ${Number(localTrackCount).toLocaleString()} / ${Number(totalTrackCount).toLocaleString()} playable
          </div>
        ` : ""}
        ${navidromeLookupFailed ? `
          <div class="local-availability">Couldn’t load playback data from Navidrome.</div>
        ` : ""}
      </div>

      <div class="header-tabs tabs" id="tabs">
        <button class="tab pill is-active" data-view="tracks">Tracklist</button>
        <button class="tab pill" data-view="versions">Versions</button>
        ${mbLink ? `<a class="tab pill mb-link" href="${escAttr(mbLink)}" target="_blank" rel="noreferrer">MusicBrainz</a>` : ""}
      </div>
    </section>
  `;
}

export function renderTracksView(mediaWithTracks, releaseLevelCreditsHtml = "", annotationHtml = "", metadataStatusHtml = "") {
  const mediaCount = mediaWithTracks.length;

  return `
    <section class="view" data-view="tracks">
      <div class="workspace-section-label">Tracklist</div>
      <div class="tracks">
        <table>
          <tbody>
            ${mediaWithTracks.map((m) => renderMedium(m, mediaCount)).join("")}
          </tbody>
        </table>
      </div>
      ${releaseLevelCreditsHtml}
      ${annotationHtml}
      ${metadataStatusHtml}
    </section>
  `;
}

export function renderRecordingRelationsStatus(rel) {
  const status = rel?.recordingRelationsStatus;
  if (!status || status.state === "complete") return "";
  const message = status.state === "loading"
    ? "Loading track credits for this large release…"
    : `Some track credits could not be loaded.${status.error ? ` ${status.error}` : ""}`;
  return `<div class="metadata-status" role="status">${escHtml(message)}</div>`;
}

export function renderAnnotation(annotation) {
  const text = String(annotation || "").trim();
  if (!text) return "";

  const lines = text.split(/\r?\n/);
  const blocks = [];
  let listItems = [];
  const flushList = () => {
    if (!listItems.length) return;
    blocks.push(`<ul>${listItems.map((item) => `<li>${formatAnnotationInline(item)}</li>`).join("")}</ul>`);
    listItems = [];
  };
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) { flushList(); continue; }
    const heading = line.match(/^=+\s+(.+?)\s+=+$/);
    if (heading) {
      flushList();
      blocks.push(`<h3>${formatAnnotationInline(heading[1])}</h3>`);
      continue;
    }
    const listMatch = line.match(/^(?:[-*+]\s+|\d+[.)]\s+)(.*)$/);
    if (listMatch) listItems.push(listMatch[1]);
    else {
      flushList();
      blocks.push(`<p>${formatAnnotationInline(line)}</p>`);
    }
  }
  flushList();

  return `
    <div class="annotation">
    <div class="section-label">ANNOTATION</div>
      <div class="body">${blocks.join("")}</div>
    </div>
  `;
}

function formatAnnotationInline(text) {
  const pattern = /&#91;|&#93;|\[(https?:\/\/[^\s|\]]+)(?:\|([^\]]+))?\]|\[([a-z-]+):([0-9a-f-]{36})(?:\|([^\]]+))?\]|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|'''(.+?)'''|''(.+?)''|\*\*(.+?)\*\*|\*(.+?)\*/gi;
  let html = "";
  let start = 0;
  for (const match of text.matchAll(pattern)) {
    html += escapeAnnotationText(text.slice(start, match.index));
    if (/^&#91;$/i.test(match[0])) html += "[";
    else if (/^&#93;$/i.test(match[0])) html += "]";
    else if (match[1]) html += safeAnnotationLink(match[1], match[2] || match[1]);
    else if (match[3]) {
      const href = mbEntityUrl(match[3].toLowerCase(), match[4]);
      const label = match[5] || match[4];
      html += href ? `<a href="${escAttr(href)}" target="_blank" rel="noreferrer noopener">${escHtml(label)}</a>` : escHtml(label);
    } else if (match[6]) html += safeAnnotationLink(match[7], match[6]);
    else if (match[8]) html += `<strong>${escHtml(match[8])}</strong>`;
    else if (match[9]) html += `<em>${escHtml(match[9])}</em>`;
    else if (match[10]) html += `<strong>${escHtml(match[10])}</strong>`;
    else if (match[11]) html += `<em>${escHtml(match[11])}</em>`;
    start = match.index + match[0].length;
  }
  return html + escapeAnnotationText(text.slice(start));
}

function safeAnnotationLink(href, label) {
  try {
    const url = new URL(href);
    if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password) {
      return `<a href="${escAttr(url.href)}" target="_blank" rel="noreferrer noopener">${escHtml(label)}</a>`;
    }
  } catch {}
  return escHtml(label);
}

function escapeAnnotationText(text) {
  return escHtml(text.replace(/&#91;/gi, "[").replace(/&#93;/gi, "]"));
}

export function renderReleaseLevelCredits(rel) {
  const relations = Array.isArray(rel?.relations) ? rel.relations : [];
  const grouped = groupReleaseRelations(relations);

  if (!grouped.length) return "";

  return `
    <section class="release-level-credits">
      <div class="section-label">RELEASE-LEVEL CREDITS</div>
      <div class="rlc-grid">
        ${grouped.map(renderReleaseRelationGroup).join("")}
      </div>
    </section>
  `;
}

function groupReleaseRelations(relations) {
  const map = new Map();

  relations.forEach((rel) => {
  const type = String(rel.type || "").trim();
  if (!type) return;

  const targetType = rel.target_type ?? rel["target-type"] ?? "";

  // Skip release external links from the regular Edit release page.
  // We only want real release-level relationships from the Edit relationships page.
  if (targetType === "url") return;

  const target = getReleaseRelationTarget(rel);
  if (!target.label) return;

  const { role, rest } = prettyRelRole(type, relationAttributeNames(rel));
  const roleLabel = type.toLowerCase() === "remaster" && rel.direction
    ? rel.direction === "backward" ? "← remaster" : "remaster →"
    : role;
  const groupKey = `${roleLabel}|||${rest.join("|")}`;
  if (!map.has(groupKey)) map.set(groupKey, { role: roleLabel, rest, targets: [] });
  map.get(groupKey).targets.push({ ...target, date: relDateLabel(rel) });
});

  return Array.from(map.values())
    .map(({ role, rest, targets }) => ({ role, rest, targets: dedupeTargets(targets) }))
    .filter((group) => group.targets.length)
    .sort((a, b) => a.role.localeCompare(b.role));
}

function getReleaseRelationTarget(rel) {
  const targetType = rel.target_type ?? rel["target-type"] ?? "";

  const target =
    rel.artist ||
    rel.label ||
    rel.place ||
    rel.area ||
    rel.work ||
    rel.recording ||
    rel.release ||
    rel.series ||
    rel["release-group"] ||
    rel.target ||
    null;

  const label = target?.name || target?.title || target?.id || "";
  const url = mbEntityUrl(targetType, target?.id);

  return { label: rel["target-credit"] || label, url };
}

function dedupeTargets(targets) {
  const seen = new Set();

  return targets.filter((target) => {
    const key = `${target.label}|||${target.url}|||${target.date}|||${target.attributes?.join("|")}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function renderReleaseRelationGroup(group) {
  return `
    <div class="rlc-role">${escHtml(formatRelationType(group.role))}${group.rest.length ? ` <span class="muted">(${escHtml(group.rest.join(", "))})</span>` : ""}</div>
    <div class="rlc-values">
      ${group.targets.map(renderReleaseRelationTarget).join("")}
    </div>
  `;
}

function renderReleaseRelationTarget(target) {
  const label = `${escHtml(target.label)}${target.date ? ` <span class="muted">${escHtml(target.date)}</span>` : ""}`;
  const url = String(target.url || "").trim();

  if (!url) {
    return `<span class="rlc-value">${label}</span>`;
  }

  return `
    <a class="rlc-value" href="${escAttr(url)}" target="_blank" rel="noreferrer noopener">
      ${label}
    </a>
  `;
}

function formatRelationType(type) {
  return String(type || "")
    .replace(/-/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function renderMedium(m, mediaCount) {
  const header = `
    <tr class="medium-row">
      <td colspan="3" class="medium-cell">${escHtml(mediumLabel(m, mediaCount))}</td>
    </tr>
  `;

  const trackRows = buildTrackRows(m.tracks, (track) => {
    const work = getPrimaryWorkFromRecording(track.rec);
    const credits = parseCreatorsFromWork(work).find(({ role }) => role === "composer");
    const composer = credits?.artists.map(({ name, creditedName }) => (creditedName || name)?.trim()).filter(Boolean).join(", ") || "";
    return { composer, isClassical: isClassicalWork(work, track.title) };
  });
  let previousComposer = "";
  const composerHeading = (name) =>
    `<tr class="composer-row"><td colspan="3" class="composer-cell">${escHtml(name)}</td></tr>`;
  const rows = [
    m.pregap ? renderNonAudioTrack(m.pregap, "Pregap") : "",
    ...trackRows.map((row) => {
      if (row.type === "work") {
        previousComposer = row.isClassical ? row.composer : "";
        const heading = row.isClassical ? composerHeading(row.composer || "Composer uncredited") : "";
        return `${heading}
          <tr class="work-row"><td colspan="3" class="work-cell">${escHtml(row.work)}</td></tr>`;
      }
      if (row.isMovement) return renderTrackRow(row);
      const composer = row.isClassical
        ? row.composer || (row.artist === previousComposer ? previousComposer : "")
        : "";
      const heading = composer && composer !== previousComposer ? composerHeading(composer) : "";
      previousComposer = composer;
      return heading + renderTrackRow(row, row.artist === composer ? "" : row.artist);
    }),
    ...(m.dataTracks || []).map((track) => renderNonAudioTrack(track, "Data track")),
  ].join("");

  return header + rows;
}

function renderNonAudioTrack(track, label) {
  const number = track?.number ?? track?.position ?? "";
  return `<tr class="non-audio-track"><td class="num">${escHtml(number)}</td><td class="title"><span class="non-audio-label">${escHtml(label)}:</span> ${escHtml(track?.title || "")}</td><td class="len">${escHtml(track?.length ? fmtMs(track.length) : "")}</td></tr>`;
}

function renderTrackRow(row, artist = row.artist) {
  const artistHtml = artist ? ` <span class="trk-artist">· ${escHtml(artist)}</span>` : "";
  const titleHtml = row.isMovement
    ? `<div class="trk-mov">${escHtml(row.title)}</div>`
    : `<div class="trk-title" title="${escAttr(artist ? `${row.title} · ${artist}` : row.title)}">${escHtml(row.title)}${artistHtml}</div>`;
  const numberHtml = row.isLocal
    ? `<span class="track-number">${escHtml(row.pos ?? "")}</span>
       <button class="track-play" type="button" data-play-track="${escAttr(row.index)}" aria-label="Play track" title="Play">
         <span class="track-play-glyph" aria-hidden="true"></span>
       </button>`
    : escHtml(row.pos ?? "");

  return `
    <tr class="track${row.isLocal ? " is-local" : ""}${row.groupBreak ? " group-break" : ""}" data-i="${escAttr(row.index)}" data-rec="${escAttr(row.recId)}" data-local="${row.isLocal ? "1" : "0"}">
      <td class="num">${numberHtml}</td>
      <td class="title">${titleHtml}</td>
      <td class="len">${escHtml(row.len)}</td>
    </tr>
    <tr class="details" data-i="${escAttr(row.index)}">
      <td></td>
      <td colspan="2">
        <div class="details-wrap">
          <div class="details-inner">
            <div class="muted">Loading…</div>
          </div>
        </div>
      </td>
    </tr>
  `;
}

export function renderVersionsViewShell() {
  return `
    <section class="view" data-view="versions" hidden>
      <div class="workspace-section-label">Versions</div>
      <div class="muted">Loading…</div>
    </section>
  `;
}
