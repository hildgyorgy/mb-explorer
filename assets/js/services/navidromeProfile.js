const PROFILE_KEY = "musicbrainz-explorer.navidrome.profile";

export function removeObsoleteNavidromeProfile() {
  try {
    localStorage.removeItem("musicards.navidrome.profile");
  } catch {
    // The app can start even when browser storage is unavailable.
  }
}

export function loadNavidromeProfile() {
  try {
    const saved = JSON.parse(localStorage.getItem(PROFILE_KEY) || "null");
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : null;
  } catch {
    return null;
  }
}

export function saveNavidromeProfile(profile) {
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  } catch {
    // Playback can continue with the active session if storage is unavailable.
  }
}

export function removeNavidromeProfile() {
  try { localStorage.removeItem(PROFILE_KEY); } catch { /* storage may be unavailable */ }
}
