const PROFILE_KEY = "musicbrainz-explorer.navidrome.profile";
const LEGACY_PROFILE_KEY = "musicards.navidrome.profile";

function readProfile(key) {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || "null");
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : null;
  } catch {
    return null;
  }
}

export function saveNavidromeProfile(profile) {
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
    localStorage.removeItem(LEGACY_PROFILE_KEY);
  } catch {
    // Keep the legacy entry if writing the replacement fails.
  }
}

export function loadNavidromeProfile() {
  const saved = readProfile(PROFILE_KEY);
  if (saved) return saved;

  const legacy = readProfile(LEGACY_PROFILE_KEY);
  if (legacy) saveNavidromeProfile(legacy);
  return legacy;
}
