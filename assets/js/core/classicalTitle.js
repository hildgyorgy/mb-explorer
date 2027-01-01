// assets/js/core/classicalTitle.js

const classicalWorkTypes = new Set([
  "Aria", "Ballet", "Cantata", "Concerto", "Madrigal", "Mass", "Motet",
  "Opera", "Operetta", "Oratorio", "Partita", "Sonata", "Symphonic poem",
  "Symphony", "Étude",
]);
const classicalCatalogueNumber = /\b(?:op\.?|opus|BWV|KV|WoO|Hob\.)\s*\d/i;
const classicalMovementForm = /\b(?:concerto|symphony|sinfonia|symphonie|sonata|sonate|partita|suite|oratorio|cantata|quartet|quartett)\b/i;
const classicalTempo = /^(?:[IVXLCDM]+\s*[.:]\s*)?(?:adagio|allegretto|allegro|andante|andantino|largo|lento|moderato|presto|vivace)\b/i;

export function isClassicalWork(work, trackTitle) {
  return classicalWorkTypes.has(work?.type) ||
    classicalCatalogueNumber.test(work?.title || "") ||
    classicalCatalogueNumber.test(trackTitle || "");
}

/**
 * Split ONLY when:
 * - there is a ":" and the right side starts with a roman movement (I., II., III., ...)
 *
 * Everything else returns { workLine: fullTitle, movLine: "" }.
 */
export function splitClassicalTitle(titleRaw) {
  const s = String(titleRaw || "").trim();
  if (!s) return { workLine: "", movLine: "" };

  const t = s.replace(/\s+/g, " ").trim();

  // Roman movement start: I. / II. / III. / IV. ... (accept "." or ":" after the roman)
  const romanMovStart = /^([IVXLCDM]{1,7})\s*[.:]\s+/i;

  // Split at FIRST ":" only
  const colonPos = t.indexOf(":");
  if (colonPos !== -1) {
    const left = t.slice(0, colonPos).trim();
    const right = t.slice(colonPos + 1).trim();

    if (romanMovStart.test(right)) {
      return { workLine: left, movLine: right };
    }
  }

  // Fallback: no split
  return { workLine: t, movLine: "" };
}

// ------------------------------------------------------------
// Track row types (mirrors Swift TrackDisplayRow enum)
// ------------------------------------------------------------

/**
 * @typedef {{ type: "work", work: string, composer: string, isClassical: boolean }} WorkRow
 * @typedef {{ type: "track", index: number, pos: number|null, title: string, len: string, recId: string, isMovement: boolean, isLocal: boolean, isClassical: boolean }} TrackRow
 * @typedef {WorkRow | TrackRow} DisplayRow
 */

/**
 * Build the display row sequence for one medium's track list.
 *
 * Rules:
 *   1. Base split (splitClassicalTitle): colon + Roman numeral movement → always a classical group
 *   2. Colon-gate: plain "Work: movement" where the same work prefix repeats
 *      consecutively ≥2 times within the medium → also a classical group
 *   3. Anything else → plain track row, no work header
 *
 * @param {Array<{_i: number, title: string, pos: number|null, len: string, rec: {id:string}|null, isLocal: boolean}>} tracks
 * @returns {DisplayRow[]}
 */
export function buildTrackRows(tracks, getWorkCredit) {
  const prepared = prepareTracks(tracks);
  const runLengths = computeRunLengths(prepared);

  const rows = [];
  let group = null;

  for (let idx = 0; idx < prepared.length; idx++) {
    const p = prepared[idx];
    const runLen = runLengths[idx];

    const hasBaseSplit = !!(p.baseWork && p.baseMov);

    let workLine = p.baseWork;
    let movLine = p.baseMov;
    let usedColonGate = false;

    // Colon-gate: no roman split, but same "Work:" prefix repeats ≥2 times
    if (!hasBaseSplit && p.hasColon && p.colonWork && p.colonMov && runLen >= 2) {
      usedColonGate = true;
      workLine = p.colonWork;
      movLine = p.colonMov;
    }

    const work = String(workLine || "").trim();
    const mov = String(movLine || "").trim();
    const isClassicalGroup = hasBaseSplit || usedColonGate;
    const recId = p.track.rec?.id || "";
    const { composer, isClassical } = getWorkCredit(p.track);
    if (isClassicalGroup && work) {
      const classicalMovement = isClassical || classicalMovementForm.test(work) || classicalTempo.test(mov);
      if (!group || work !== group.work || (composer && group.composer && composer !== group.composer)) {
        group = { type: "work", work, composer, isClassical: classicalMovement };
        rows.push(group);
      } else {
        group.composer ||= composer;
        group.isClassical ||= classicalMovement;
      }
    }

    rows.push({
      type: "track",
      index: p.track._i,
      pos: p.track.displayNumber ?? p.track.pos ?? null,
      title: isClassicalGroup && mov ? mov : p.rawTitle,
      composer,
      isClassical,
      artist: String(p.track.artist || "").trim(),
      len: p.track.len || "",
      recId,
      isMovement: isClassicalGroup && !!mov,
      isLocal: !!p.track.isLocal,
      groupBreak: !isClassicalGroup && !!group,
    });
    if (!isClassicalGroup) group = null;
  }

  return rows;
}

// ------------------------------------------------------------
// Private helpers
// ------------------------------------------------------------

function splitFirstColon(raw) {
  const s = String(raw || "");
  const i = s.indexOf(":");
  if (i === -1) return null;
  return {
    left: s.slice(0, i).trim(),
    right: s.slice(i + 1).trim(),
  };
}

function prepareTracks(tracks) {
  return tracks.map((track) => {
    const rawTitle = String(track.title || "").trim();
    const base = splitClassicalTitle(rawTitle);
    const colon = splitFirstColon(rawTitle);

    return {
      track,
      rawTitle,
      baseWork: String(base.workLine || "").trim(),
      baseMov: String(base.movLine || "").trim(),
      hasColon: !!colon,
      colonWork: String(colon?.left || "").trim(),
      colonMov: String(colon?.right || "").trim(),
    };
  });
}

function computeRunLengths(prepared) {
  const runLengths = new Array(prepared.length).fill(0);
  let i = 0;

  while (i < prepared.length) {
    const cur = prepared[i];

    if (!cur.hasColon || !cur.colonWork) {
      runLengths[i] = 0;
      i += 1;
      continue;
    }

    const work = cur.colonWork;
    let j = i + 1;

    while (
      j < prepared.length &&
      prepared[j].hasColon &&
      prepared[j].colonWork === work
    ) {
      j += 1;
    }

    const runLen = j - i;
    for (let k = i; k < j; k++) runLengths[k] = runLen;

    i = j;
  }

  return runLengths;
}
