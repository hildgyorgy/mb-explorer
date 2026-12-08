const FOLDER_DB_NAME = "musicbrainz-explorer";
const FOLDER_STORE_NAME = "handles";
const FOLDER_HANDLE_KEY = "local-music-folder";
const FOLDER_HANDLES_KEY = "local-music-folders";
let pendingWrite = Promise.resolve();

function openFolderDatabase() {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(FOLDER_DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(FOLDER_STORE_NAME)) {
        request.result.createObjectStore(FOLDER_STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function writeDirectoryHandle(handle) {
  const database = await openFolderDatabase();
  if (!database) return;
  try {
    await new Promise((resolve, reject) => {
      const transaction = database.transaction(FOLDER_STORE_NAME, "readwrite");
      const store = transaction.objectStore(FOLDER_STORE_NAME);
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(transaction.error);
      if (handle) store.put(handle, FOLDER_HANDLE_KEY);
      else store.delete(FOLDER_HANDLE_KEY);
    });
  } finally {
    database.close();
  }
}

export function saveDirectoryHandle(handle) {
  // Write selections in order so an older save cannot outlive a newer clear.
  pendingWrite = pendingWrite.then(() => writeDirectoryHandle(handle)).catch((error) => {
    console.warn("Could not remember the Music folder:", error);
  });
  return pendingWrite;
}

export async function loadDirectoryHandle() {
  await pendingWrite;
  const database = await openFolderDatabase();
  if (!database) return null;
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(FOLDER_STORE_NAME, "readonly");
      const request = transaction.objectStore(FOLDER_STORE_NAME).get(FOLDER_HANDLE_KEY);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
  } finally {
    database.close();
  }
}

export async function directoryPermission(handle, request = false) {
  if (!handle?.queryPermission) return "granted";
  let permission = await handle.queryPermission({ mode: "read" });
  if (permission === "prompt" && request && handle.requestPermission) {
    permission = await handle.requestPermission({ mode: "read" });
  }
  return permission;
}

export async function saveDirectoryHandles(entries) {
  pendingWrite = pendingWrite.then(async () => {
    const database = await openFolderDatabase();
    if (!database) return;
    try {
      await new Promise((resolve, reject) => {
        const transaction = database.transaction(FOLDER_STORE_NAME, "readwrite");
        const store = transaction.objectStore(FOLDER_STORE_NAME);
        transaction.oncomplete = resolve;
        transaction.onabort = () => reject(transaction.error);
        store.put(entries, FOLDER_HANDLES_KEY);
        store.delete(FOLDER_HANDLE_KEY);
      });
    } finally { database.close(); }
  }).catch((error) => console.warn("Could not remember the Music folders:", error));
  return pendingWrite;
}

export async function loadDirectoryHandles() {
  await pendingWrite;
  const database = await openFolderDatabase();
  if (!database) return [];
  try {
    const read = (key) => new Promise((resolve, reject) => {
      const transaction = database.transaction(FOLDER_STORE_NAME, "readonly");
      const request = transaction.objectStore(FOLDER_STORE_NAME).get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const entries = await read(FOLDER_HANDLES_KEY);
    if (Array.isArray(entries)) return entries;
    const oldHandle = await read(FOLDER_HANDLE_KEY);
    return oldHandle ? [{ id: crypto.randomUUID(), name: oldHandle.name, handle: oldHandle }] : [];
  } finally { database.close(); }
}
