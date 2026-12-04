import { getLocalLibraryReport } from "../services/localLibrary.js";
import { mbEntityUrl } from "../core/mbLinks.js";

function albumReportName(album) {
  const artist = String(album?.artist || "").trim();
  const title = String(album?.title || "").trim();
  return [artist, title].filter(Boolean).join(" — ") || "Unknown album metadata";
}

function renderLocalLibraryReport(root, report) {
  const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
  const categories = [
    ["ready", "localReadyAlbums", "localReadyCount"],
    ["partial", "localPartialAlbums", "localPartialCount"],
    ["untagged", "localUntaggedAlbums", "localUntaggedCount"],
    ["incomplete", "localIncompleteAlbums", "localIncompleteCount"],
  ];

  for (const [category, listId, countId] of categories) {
    const albums = report.albums
      .filter((album) => album.category === category)
      .sort((a, b) => collator.compare(a.artist || "", b.artist || "") ||
        collator.compare(a.title || "", b.title || ""));
    const list = root.getElementById(listId);
    root.getElementById(countId).textContent = String(albums.length);
    list.replaceChildren();
    for (const album of albums) {
      const item = root.createElement("li");
      const name = albumReportName(album);
      const url = mbEntityUrl("release", album.mbid);
      if (url) {
        const link = root.createElement("a");
        link.href = url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = name;
        item.append(link);
      } else {
        item.append(name);
      }
      if (album.issues?.length) {
        const issues = root.createElement("small");
        issues.className = "library-inventory-issues";
        issues.textContent = album.issues.join("; ");
        item.append(issues);
      }
      list.append(item);
    }
  }
}

export function bindLocalLibraryReport(root) {
  const button = root.getElementById("showLocalInventory");
  const dialog = root.getElementById("localInventoryDialog");

  function show() {
    const report = getLocalLibraryReport();
    if (!dialog || !report || dialog.open) return;
    renderLocalLibraryReport(root, report);
    button?.closest("dialog")?.close();
    dialog.showModal();
  }

  if (button && button.dataset.reportBound !== "1") {
    button.dataset.reportBound = "1";
    button.addEventListener("click", show);
  }

  return {
    show,
    refresh() {
      if (button) button.hidden = !getLocalLibraryReport();
    },
  };
}
