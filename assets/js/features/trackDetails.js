import { escAttr, escHtml, stripParentPrefix, relDateLabel, uniq } from "../core/util.js";
import { loadWork } from "../services/api.js";
import { mbArtistLink, mbPlaceLink, mbRecordingLink, mbEntityUrl, artistPanelLink, artistCreditToLinks, mbWorkUrl } from "../core/mbLinks.js";

/* ============================================================
   Track details (Performers / Creators / Work hierarchy)
   ============================================================ */

const EXTRA_PERFORMER_REL_TYPES = new Set([
  "conductor",
  "orchestra",
  "ensemble",
  "choir",
  "chorus",
  "concertmaster",
  "leader",
  "soloist",
  "performing orchestra",
]);

export function parsePerformersFromRecording(recording) {
  const rels = recording?.relations || [];
  const perf = rels.filter((r) => (r.target_type ?? r["target-type"]) === "artist");
  const byRole = new Map();

  for (const r of perf) {
    const artist = r.artist || r.target || null;
    if (!artist?.id) continue;

    const attrs = relationAttributeNames(r);
    const baseType = r.type || "";

    const typeLc = String(baseType || "").toLowerCase();

    const isInstrument = typeLc === "instrument";
    const isPerformer = typeLc === "performer";
    const isVocal = typeLc === "vocal";

    const isExtra = EXTRA_PERFORMER_REL_TYPES.has(typeLc);

    if (!isInstrument && !isVocal && !isPerformer && !isExtra) continue;

    // role label
    let role = "";
    if (isInstrument || isVocal) {
      role = attrs.length ? attrs.join(", ") : isVocal ? "vocals" : "instrument";
    } else {
      // conductor / orchestra / choir / soloist / etc.
      role = baseType || "performer";
      // ha vannak attribútumok, őszintén kiírjuk zárójelben (nem “hekkeljük”)
      if (attrs.length) role += ` (${attrs.join(", ")})`;
    }

    if (!byRole.has(role)) byRole.set(role, new Map());
    byRole.get(role).set(artist.id, { ...artist, creditedName: r["target-credit"] || artist.name || "" });
  }

  return Array.from(byRole.entries())
    .map(([role, artistMap]) => ({
      role,
      artists: Array.from(artistMap.values()).sort((a, b) => (a.name || "").localeCompare(b.name || "")),
    }))
    .sort((a, b) => a.role.localeCompare(b.role));
}

function renderRoleList(items) {
  return `
    <div class="perf">
      <div class="grid">
        ${items
      .map(
        (it) => `
          <div>
            <div class="inst">${escHtml(it.role)}</div>
            <div class="artists">${it.artists.map(a => `<div class="artist-line">${artistPanelLink(a, a.creditedName)}</div>`).join("")}</div>
          </div>
        `
      )
      .join("")}
      </div>
    </div>
  `;
}

function renderPerformers(recording) {
  const items = parsePerformersFromRecording(recording);
  if (items.length) return renderRoleList(items);

  const ac = recording?.["artist-credit"];
  const acHtml = artistCreditToLinks(ac);
  if (acHtml) {
    return `
      <div class="perf">
        <div class="grid">
          <div>
            <div class="inst">performer</div>
            <div class="artists">${acHtml}</div>
          </div>
        </div>
      </div>
    `;
  }

  return `
    <div class="perf">
      <div class="grid">
        <div>
          <div class="inst">performer</div>
          <div class="artists"><span class="muted">N/A</span></div>
        </div>
      </div>
    </div>
  `;
}

// Ezt kívülről is használod (track-toggle során)
export function getPrimaryWorkFromRecording(recording) {
  const rels = recording?.relations || [];
  const workRel = rels.find((r) => (r.target_type ?? r["target-type"]) === "work");
  return workRel?.work || workRel?.target || null;
}

export function getPrimaryWorkIdFromRecording(recording) {
  const work = getPrimaryWorkFromRecording(recording);
  return typeof work === "string" ? work : work?.id || null;
}

export function getWorkRelationsFromRecording(recording) {
  const seen = new Set();
  return (Array.isArray(recording?.relations) ? recording.relations : [])
    .filter((relation) => (relation.target_type ?? relation["target-type"]) === "work")
    .map((relation) => ({
      work: relation.work || relation.target || null,
      attributes: Array.isArray(relation.attributes) ? relation.attributes : [],
    }))
    .filter(({ work, attributes }) => {
      const id = typeof work === "string" ? work : work?.id || "";
      const key = `${id || work?.title || ""}|||${attributes.join("|")}`;
      if (!work || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

export async function loadRecordingWorks(recording) {
  let failed = false;
  const works = await Promise.all(getWorkRelationsFromRecording(recording).map(async (entry) => {
    const id = typeof entry.work === "string" ? entry.work : entry.work?.id;
    if (!id) return entry;
    try {
      return { ...entry, work: await loadWork(id) || entry.work };
    } catch {
      failed = true;
      return entry;
    }
  }));
  return { works, failed };
}

export function parseCreatorsFromWork(work) {
  const rels = work?.relations || [];
  const creatorTypes = new Set(["composer", "lyricist", "librettist", "arranger", "writer"]);
  const byRole = new Map();

  for (const r of rels) {
    const tt = r.target_type ?? r["target-type"];
    if (tt !== "artist") continue;

    const role = (r.type || "").toLowerCase();
    if (!creatorTypes.has(role)) continue;

    const artist = r.artist || r.target || null;
    if (!artist?.id) continue;

    if (!byRole.has(role)) byRole.set(role, new Map());
    byRole.get(role).set(artist.id, { ...artist, creditedName: r["target-credit"] || artist.name || "" });
  }

  const CREATOR_ROLE_ORDER = ["composer", "lyricist", "librettist", "writer", "arranger"];
  const rank = (role) => {
    const i = CREATOR_ROLE_ORDER.indexOf(String(role || "").toLowerCase());
    return i === -1 ? 999 : i;
  };

  return Array.from(byRole.entries())
    .map(([role, artistMap]) => ({
      role,
      artists: Array.from(artistMap.values()).sort((a, b) => (a.name || "").localeCompare(b.name || "")),
    }))
    .sort((a, b) => {
      const ra = rank(a.role);
      const rb = rank(b.role);
      if (ra !== rb) return ra - rb;
      return String(a.role || "").localeCompare(String(b.role || ""));
    });
}

export function relationAttributeNames(relation) {
  const credits = relation?.["attribute-credits"];
  return (Array.isArray(relation?.attributes) ? relation.attributes : [])
    .map((attribute) => String(credits?.[attribute] || attribute));
}

function renderCreators(work) {
  if (!work) {
    return `
      <div class="perf">
        <div class="grid">
          <div>
            <div class="inst">writer</div>
            <div class="artists"><span class="muted">N/A</span></div>
          </div>
        </div>
      </div>
    `;
  }

  const items = parseCreatorsFromWork(work);
  if (!items.length) {
    return `
      <div class="perf">
        <div class="grid">
          <div>
            <div class="inst">writer</div>
            <div class="artists"><span class="muted">N/A</span></div>
          </div>
        </div>
      </div>
    `;
  }

  return renderRoleList(items);
}

function getParentWorkIdFromWork(work) {
  const rels = Array.isArray(work?.relations) ? work.relations : [];

  const parentRel =
    rels.find((r) => {
      const tt = r.target_type ?? r["target-type"];
      if (tt !== "work") return false;
      const type = String(r.type || "").toLowerCase();
      const dir = String(r.direction || "").toLowerCase();
      return type === "parts" && dir === "backward";
    }) ||
    rels.find((r) => {
      const tt = r.target_type ?? r["target-type"];
      if (tt !== "work") return false;
      const type = String(r.type || "").toLowerCase();
      return type.includes("part of");
    });

  if (!parentRel) return null;
  const w = parentRel.work || parentRel.target || null;
  if (!w) return null;

  return typeof w === "string" ? w : w.id || null;
}

export async function getWorkHierarchyLines(leafWork) {
  if (!leafWork?.id && !leafWork?.title) return ["", "", ""];

  const chain = [];
  const seen = new Set();
  let cur = leafWork;

  for (let depth = 0; depth < 8; depth++) {
    const curId = cur?.id || "";
    const curTitle = String(cur?.title || "").trim();
    if (curTitle) chain.push({ id: curId, title: curTitle });

    if (!curId || seen.has(curId)) break;
    seen.add(curId);

    const parentId = getParentWorkIdFromWork(cur);
    if (!parentId) break;

    const parent = await loadWork(parentId);
    if (!parent) break;

    cur = parent;
  }

  const full = chain.reverse().filter((x) => x.title);
  if (!full.length) return ["", "", ""];

  const display = [];
  for (let i = 0; i < full.length; i++) {
    if (i === 0) display.push(full[i].title);
    else {
      const raw = full[i].title;
      const parentRaw = full[i - 1].title;
      const parentDisp = display[i - 1];
      let out = stripParentPrefix(raw, parentRaw);
      if (out === raw) out = stripParentPrefix(raw, parentDisp);
      display.push(out);
    }
  }

  if (display.length === 1) return ["", "", display[0]];
  if (display.length === 2) return [display[0], "", display[1]];
  return [display[0], display[1], display[display.length - 1]];
}

async function renderWorkHierarchyBlock(work, attributes = []) {
  if (!work?.id) {
    return `
      <div class="perf">
        <div class="grid">
          <div>
            <div class="inst">work</div>
            <div class="artists"><span class="muted">N/A</span></div>
          </div>
        </div>
      </div>
    `;
  }

  const link = mbWorkUrl(work);
  const [l1, l2, l3] = link ? await getWorkHierarchyLines(work) : ["", "", ""];

  const a = String(l1 || "").trim();
  const b = String(l2 || "").trim();
  const c = String(l3 || "").trim();

  const leaf = (c || b || a).trim();
  const title = escHtml(leaf || work.title || "(work)");
  const linkHtml = link ? `<a href="${escAttr(link)}" target="_blank" rel="noreferrer">${title}</a>` : title;

  let html = "";
  if (a && a !== leaf) html += `<div>${escHtml(a)}</div>`;
  if (b && b !== leaf) html += `<div>${escHtml(b)}</div>`;
  html += `<div class="artists">${linkHtml}</div>`;

  const workRole = attributes.length
    ? `work (${attributes.map(escHtml).join(", ")})`
    : "work";
  return `
    <div class="perf">
      <div class="grid">
        <div>
          <div class="inst">${workRole}</div>
          ${html}
        </div>
      </div>
    </div>
  `;
}

function renderTechCredits(recording) {
  const items = parseRecordingTechCredits(recording);
  if (!items.length) {
    return `
      <div class="perf">
        <div class="grid">
          <div>
            <div class="inst">tech credits</div>
            <div class="artists"><span class="muted">N/A</span></div>
          </div>
        </div>
      </div>
    `;
  }

  return `
    <div class="perf">
      <div class="grid">
        ${items.map((it) => {
          const isNotes = String(it.role || "").toLowerCase() === "notes";
          const valuesHtml = isNotes
            ? `<span class="muted">${it.values.map((v) => escHtml(String(v))).join("<br>")}</span>`
            : it.values.map((v) => `<div class="artist-line">${v}</div>`).join("");
          return `
            <div>
              <div class="inst">${escHtml(it.role)}</div>
              <div class="artists">${valuesHtml}</div>
            </div>
          `;
        }).join("")}
      </div>
    </div>
  `;
}

export async function renderTrackDetails(recording, workOrWorks) {
  const performers = renderPerformers(recording);
  const works = Array.isArray(workOrWorks)
    ? workOrWorks
    : workOrWorks ? [{ work: workOrWorks, attributes: [] }] : [];
  const creators = works.length
    ? works.map(({ work }) => renderCreators(work)).join("")
    : renderCreators(null);
  const workBlock = works.length
    ? (await Promise.all(works.map(({ work, attributes }) => renderWorkHierarchyBlock(work, attributes)))).join("")
    : await renderWorkHierarchyBlock(null);

  const techHtml = renderTechCredits(recording);

  return `
  <div class="detail-cols">
    <div class="detail-col detail-col--perf">${performers}</div>

    <div class="detail-col detail-col--creators-work">
      ${creators}
      ${workBlock}
    </div>

    <div class="detail-col detail-col--tech">${techHtml}</div>
  </div>
`;
}

// ------------------------------------------------------------
// Tech credits
// ------------------------------------------------------------

const EXCLUDE_ARTIST_REL_TYPES = new Set([
  "instrument", "vocal", "performer", "conductor", "orchestra", "ensemble",
  "choir", "chorus", "concertmaster", "leader", "soloist",
  "narrator", "spoken vocals", "performing orchestra",
]);

export function prettyRelRole(typeRaw, attrs) {
  const type = String(typeRaw || "").trim();
  const typeLc = type.toLowerCase();
  const a = Array.isArray(attrs) ? attrs.map(String) : [];
  const aLc = a.map((x) => x.toLowerCase());

  if (typeLc === "engineer") {
    if (aLc.includes("recording")) return { role: "recording engineer", rest: a.filter((x) => x.toLowerCase() !== "recording") };
    if (aLc.includes("mix"))       return { role: "mixing engineer",    rest: a.filter((x) => x.toLowerCase() !== "mix") };
    if (aLc.includes("mastering")) return { role: "mastering engineer", rest: a.filter((x) => x.toLowerCase() !== "mastering") };
  }
  if (typeLc === "producer") {
    if (aLc.includes("executive")) return { role: "executive producer", rest: a.filter((x) => x.toLowerCase() !== "executive") };
    if (aLc.includes("co"))        return { role: "co-producer",        rest: a.filter((x) => x.toLowerCase() !== "co") };
  }
  if (a.length === 1) return { role: `${a[0]} ${type}`.trim(), rest: [] };
  return { role: type, rest: a };
}

export function parseRecordingTechCredits(recording) {
  const rels = Array.isArray(recording?.relations) ? recording.relations : [];
  const rows = [];
  const dis = String(recording?.disambiguation || "").trim();

  for (const r of rels) {
    const tt = r.target_type ?? r["target-type"];
    const typeRaw = String(r.type || "").trim();
    if (!typeRaw) continue;
    if (tt === "work") continue;

    const typeLc = typeRaw.toLowerCase();
    if (tt === "artist" && EXCLUDE_ARTIST_REL_TYPES.has(typeLc)) continue;

    const showDate = tt === "place" || tt === "area" || tt === "event";
    const date = showDate ? relDateLabel(r) : "";
    const dateTxt = date ? ` <span class="muted">${escHtml(date)}</span>` : "";

    const attrs = relationAttributeNames(r);
    const pr = prettyRelRole(typeRaw, attrs);
    const roleLabel = pr.role;
    const attrsTxt = pr.rest.length ? ` (${pr.rest.map(escHtml).join(", ")})` : "";

    if (tt === "artist") {
      const artist = r.artist || r.target || null;
      if (!artist?.id) continue;
      rows.push({ role: roleLabel, value: `${mbArtistLink(artist, r["target-credit"])}${attrsTxt}${dateTxt}` });
      continue;
    }
    if (tt === "place") {
      const place = r.place || r.target || null;
      if (!place?.id) continue;
      rows.push({ role: roleLabel, value: `${mbPlaceLink(place, r["target-credit"])}${attrsTxt}${dateTxt}` });
      continue;
    }
    if (tt === "area" || tt === "event") {
      const entity = r[tt] || r.target || null;
      if (!entity?.id) continue;
      const url = mbEntityUrl(tt, entity.id);
      const label = r["target-credit"] || entity.name || entity.title || `(${tt})`;
      const linked = url
        ? `<a href="${escAttr(url)}" target="_blank" rel="noreferrer">${escHtml(label)}</a>`
        : escHtml(label);
      rows.push({ role: roleLabel, value: `${linked}${attrsTxt}${dateTxt}` });
      continue;
    }
    if (tt === "recording") {
      const rec = r.recording || r.target || null;
      if (!rec) continue;
      rows.push({ role: roleLabel, value: `${mbRecordingLink(rec, r["target-credit"])}${attrsTxt}${dateTxt}` });
      continue;
    }
  }

  const grouped = new Map();
  for (const row of rows) {
    if (!grouped.has(row.role)) grouped.set(row.role, []);
    grouped.get(row.role).push(row.value);
  }
  if (dis) grouped.set("notes", [dis]);

  const roles = Array.from(grouped.keys()).sort((a, b) => {
    const al = String(a || "").toLowerCase();
    const bl = String(b || "").toLowerCase();
    if (al === "notes") return 1;
    if (bl === "notes") return -1;
    return al.localeCompare(bl);
  });

  return roles.map((role) => ({ role, values: uniq(grouped.get(role)) }));
}

export function renderRecordingTechGrid(items) {
  if (!items.length) return `<div class="muted">N/A</div>`;

  const rows = items.map((it) => {
    const role = escHtml(it.role);
    const isNotes = String(it.role || "").toLowerCase() === "notes";
    const value = isNotes
      ? `<span class="muted">${it.values.map((v) => escHtml(String(v))).join("<br>")}</span>`
      : it.values.map((v) => `<span class="rec-person">${v}</span>`).join("");
    return `
      <div class="rec-row">
        <div class="rec-role muted">${role}</div>
        <div class="rec-value">${value}</div>
      </div>`;
  }).join("");

  return `<div class="recording-grid">${rows}</div>`;
}
