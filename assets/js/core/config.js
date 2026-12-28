export const APP_VERSION = "1.11.0";

// Keep the listening panel comparable across tracks and audio context sample rates.
// Playback and drawing share these logarithmic band boundaries.
export const SPECTRUM_MIN_HZ = 10;
export const SPECTRUM_MAX_HZ = 22000;
export const SPECTRUM_BAR_COUNT = 96;

export function isPhoneBrowser() {
  return navigator.userAgentData?.mobile === true ||
    /iPhone|iPod|Android.*Mobile/i.test(navigator.userAgent || "");
}

export function isIosSafari() {
  const { userAgent = "", platform, maxTouchPoints } = navigator;
  const isAppleMobile = /iPhone|iPod|iPad/.test(userAgent) ||
    (platform === "MacIntel" && maxTouchPoints > 1);
  return isAppleMobile && /Version\/[\d.]+.*Safari\//.test(userAgent) &&
    !/CriOS|EdgiOS|FxiOS|OPiOS|GSA/.test(userAgent);
}

export const CONFIG = Object.freeze({
  // Responsive breakpoint (keep in sync with CSS @media)
  MOBILE_BP: 640,

  // Search behaviour
  SEARCH_LIMIT: 50,
  SEARCH_MIN_LETTERS: 3,
  SEARCH_DEBOUNCE_MS: 250,
});
