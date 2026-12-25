export function positiveInteger(value) {
  if (typeof value !== "number" && (typeof value !== "string" || !/^\d+$/.test(value.trim()))) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

const LOSSLESS_CODECS = new Set(["ALAC", "APE", "FLAC", "WAV", "WAVPACK", "WV"]);

function numericQuality(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

export function compareNavidromeTrackQuality(left, right) {
  const leftLossless = LOSSLESS_CODECS.has(String(left.codec || left.suffix || "").toUpperCase()) ? 1 : 0;
  const rightLossless = LOSSLESS_CODECS.has(String(right.codec || right.suffix || "").toUpperCase()) ? 1 : 0;
  return rightLossless - leftLossless ||
    numericQuality(right.sample_rate ?? right.samplingRate) - numericQuality(left.sample_rate ?? left.samplingRate) ||
    numericQuality(right.bit_depth ?? right.bitDepth) - numericQuality(left.bit_depth ?? left.bitDepth) ||
    numericQuality(right.bitrate ?? right.bitRate) - numericQuality(left.bitrate ?? left.bitRate) ||
    String(left.providerItemId ?? left.id ?? "").localeCompare(String(right.providerItemId ?? right.id ?? ""));
}

function bestQuality(candidates) {
  return [...candidates].sort(compareNavidromeTrackQuality)[0] || null;
}

export function matchNavidromeTrack(candidates, mediumPosition, trackPosition, uniqueRecording) {
  const medium = positiveInteger(mediumPosition);
  const track = positiveInteger(trackPosition);
  if (medium && track) {
    const exact = candidates.filter((candidate) =>
      candidate.discNumber === medium && candidate.trackNumber === track);
    if (exact.length === 1) return exact[0];
    if (exact.length > 1) return uniqueRecording === true ? bestQuality(exact) : null;
  }

  if (uniqueRecording !== true || !candidates.length) return null;

  for (const candidate of candidates) {
    const candidateDisc = positiveInteger(candidate.discNumber);
    const candidateTrack = positiveInteger(candidate.trackNumber);
    // A recording-only fallback must not override contradictory positions;
    // this protects hybrid SACD layers and different physical editions.
    if (candidateDisc && medium && candidateDisc !== medium) return null;
    if (candidateTrack && track && candidateTrack !== track) return null;
  }
  const positions = new Set(candidates.map((candidate) =>
    `${positiveInteger(candidate.discNumber) || ""}:${positiveInteger(candidate.trackNumber) || ""}`));
  if (positions.size > 1) return null;
  return bestQuality(candidates);
}
