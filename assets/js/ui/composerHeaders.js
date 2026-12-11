import { getPrimaryWorkIdFromRecording, parseCreatorsFromWork } from "../features/trackDetails.js";
import { loadRecording, loadWork } from "../services/api.js";

export async function hydrateComposerHeaders(root) {
  const rows = root.querySelectorAll(".tracks tr.medium-row, .tracks tr.work-row");
  let lastComposer = "";

  // Look up just the first movement of each group through the shared, paced API.
  for (const row of rows) {
    if (!row.isConnected) return;
    if (row.classList.contains("medium-row")) {
      lastComposer = "";
      continue;
    }

    const previousHeader = row.previousElementSibling;
    if (previousHeader?.classList.contains("composer-row")) {
      lastComposer = previousHeader.textContent;
      continue;
    }

    const recId = row.dataset.rec;
    if (!recId) continue;

    let composer;
    try {
      const recording = await loadRecording(recId);
      if (!row.isConnected) return;
      const workId = getPrimaryWorkIdFromRecording(recording);
      if (!workId) continue;

      const work = await loadWork(workId);
      const credits = parseCreatorsFromWork(work).find(({ role }) => role === "composer");
      composer = credits?.artists.map(({ name }) => name?.trim()).filter(Boolean).join(", ");
    } catch (error) {
      if (!row.isConnected) return;
      console.warn("Could not load composer for work group.", error);
      continue;
    }

    if (!row.isConnected) return;
    if (!composer || composer === lastComposer) continue;

    const header = row.ownerDocument.createElement("tr");
    header.className = "composer-row";
    const cell = header.insertCell();
    cell.className = "composer-cell";
    cell.colSpan = 3;
    cell.textContent = composer;
    row.before(header);
    lastComposer = composer;
  }
}
