import { createNowPlayingDetails } from "./nowPlayingDetails.js";
import { formatTime } from "./miniPlayer.js";
import { SPECTRUM_MIN_HZ, SPECTRUM_MAX_HZ, SPECTRUM_BAR_COUNT } from "../core/config.js";

const minDb = -60;
const scaleMarks = [minDb, -54, -48, -45, -42, -39, -36, -33, -30, -27, -24, -21, -18, -15, -12, -10, -8, -6, -4, -2, 0];
const labelMarks = new Set([minDb, -48, -36, -24, -12, -6, 0]);
const compactLabelMarks = new Set([minDb, -36, -24, -12, -6, 0]);
const amplitudeMarks = [.1, .2, .3, .5, .7, 1, 1.2, 1.5, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 30, 40, 50, 60, 80, 100];
const amplitudeLabels = new Set([.1, 1, 3, 10, 30, 100]);
const compactAmplitudeLabels = new Set([1, 10, 100]);
const meterColors = ["ink", "faint", "accent", "needle", "gleam", "shadow"];

const spectrumMarks = [SPECTRUM_MIN_HZ, 20, 100, 500, 2000, 10000, SPECTRUM_MAX_HZ];

export function createStereoMeter({ player, startMeter, stopMeter, readPeaks, readSpectrum }) {
  const room = document.createElement("dialog");
  room.className = "stereo-meter glass-surface";
  room.setAttribute("aria-label", "Now Playing");
  room.innerHTML = `
    <div class="stereo-meter-window" aria-hidden="true"></div>
    <canvas class="stereo-meter-scales" aria-hidden="true"></canvas>
    <canvas class="stereo-meter-needles" aria-hidden="true"></canvas>
    <canvas class="stereo-meter-spectrum" aria-hidden="true"></canvas>
    <div class="stereo-meter-time" role="timer" aria-label="Elapsed time and track duration">
      <span class="stereo-meter-elapsed">00:00</span>
      <span class="stereo-meter-duration">00:00</span>
    </div>
    <p class="stereo-meter-status" role="status" hidden>The audio signal is unavailable.</p>`;
  const scales = room.querySelector(".stereo-meter-scales");
  const needles = room.querySelector(".stereo-meter-needles");
  const spectrum = room.querySelector(".stereo-meter-spectrum");
  const elapsed = room.querySelector(".stereo-meter-elapsed");
  const duration = room.querySelector(".stereo-meter-duration");
  const details = createNowPlayingDetails();
  const status = room.querySelector(".stereo-meter-status");
  room.appendChild(details.element);
  const theme = document.documentElement;
  const levels = [0, 0];
  const peaks = [0, 0];
  const spectrumLevels = Array.from({ length: 2 }, () => new Float32Array(SPECTRUM_BAR_COUNT).fill(-100));
  const spectrumPeaks = Array.from({ length: 2 }, () => new Float32Array(SPECTRUM_BAR_COUNT).fill(-100));
  let palette;
  let layout;
  let playing = false;
  let hasSignal = false;
  let meterState = "idle";
  let pendingFrame = 0;
  let lastFrame;
  let opening = 0;
  let opener;
  let entry;
  let coverImages;

  function fraction(db) {
    // Extend the quiet end while keeping the main playback range close to the original sweep.
    return Math.pow(Math.max(0, Math.min(1, (db - minDb) / -minDb)), 1.55);
  }

  function pointOnRay(center, pivot, depth, slope) {
    return [center + depth * slope, pivot - depth];
  }

  function stroke(ctx, a, b, color, width) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(...a);
    ctx.lineTo(...b);
    ctx.stroke();
  }

  function drawScales() {
    if (!layout) return;
    const { width, height, pivots, centers, radius, maxSlope, compact } = layout;
    const ctx = scales.getContext("2d");
    ctx.clearRect(0, 0, width, height);
    const upperTickEnd = radius * .762;
    const lowerTickStart = radius * .68;
    const percentLabelDepth = (upperTickEnd + lowerTickStart) / 2;
    const dbLabels = compact ? compactLabelMarks : labelMarks;
    const percentLabels = compact ? compactAmplitudeLabels : amplitudeLabels;
    centers.forEach((center, index) => {
      const pivot = pivots[index];
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `500 ${compact ? 9 : 12}px ui-monospace, monospace`;
      for (const mark of scaleMarks) {
        const labeled = dbLabels.has(mark);
        const slope = (fraction(mark) * 2 - 1) * maxSlope;
        const color = mark >= -4 ? palette.accent : labeled ? palette.ink : palette.faint;
        stroke(ctx, pointOnRay(center, pivot, radius * (labeled ? 1 : .91), slope),
          pointOnRay(center, pivot, upperTickEnd, slope), color, labeled ? 1 : .65);
        if (labeled) {
          ctx.fillStyle = color;
          ctx.fillText(String(mark).replace("-", "−"), center + radius * slope, pivot - radius - (compact ? 12 : 19));
        }
      }
      ctx.font = `500 ${compact ? 8 : 10}px ui-monospace, monospace`;
      for (const percent of amplitudeMarks) {
        const slope = (fraction(20 * Math.log10(percent / 100)) * 2 - 1) * maxSlope;
        const labeled = percentLabels.has(percent);
        stroke(ctx, pointOnRay(center, pivot, lowerTickStart, slope),
          pointOnRay(center, pivot, radius * (labeled ? .595 : .624), slope),
          labeled ? palette.ink : palette.faint, labeled ? .85 : .6);
        if (labeled) {
          ctx.fillStyle = palette.ink;
          ctx.fillText(String(percent), ...pointOnRay(center, pivot, percentLabelDepth, slope));
        }
      }
      ctx.fillStyle = palette.ink;
      ctx.font = `550 ${compact ? 9 : 11}px system-ui, sans-serif`;
      const caption = index === 0 ? "LEFT" : "RIGHT";
      ctx.fillText(`${caption}  ·  dBFS  ·  % FS`, center, pivot - radius * .595 + (compact ? 19 : 24));
    });
  }

  function resize() {
    const { width, height, top } = room.getBoundingClientRect();
    const portrait = height >= width;
    // Use viewport size so narrow browser windows get the same layout as phones.
    const phone = portrait ? width <= 640 : height <= 500 && width <= 1100;
    const stacked = phone && portrait;
    const tabletPortrait = !phone && portrait && width <= 1100;
    const pinnedCredits = !phone && !tabletPortrait;
    const compact = phone || width < 600;
    room.toggleAttribute("data-meters-only", phone);
    room.toggleAttribute("data-tablet-portrait", tabletPortrait);
    room.toggleAttribute("data-pinned-credits", pinnedCredits);
    details.setPinnedCredits(pinnedCredits);
    details.update(phone ? null : entry, coverImages);
    const bounds = player.getBoundingClientRect();
    const playerTop = bounds.top - top;

    const playerPivot = playerTop + bounds.height * .44;
    const pivot = phone ? playerTop - 8 : playerPivot;
    const detailsHeight = playerTop * (compact ? .57 : .49);
    const topInset = Math.max(24, parseFloat(getComputedStyle(room).paddingTop) || 0);
    const slotHeight = (playerTop - topInset) / 2;
    const availableDepth = stacked ? slotHeight * .74 : phone ? pivot - topInset : pivot - detailsHeight;
    const radius = Math.max(30, Math.min(availableDepth, pivot * .7, width * (stacked ? .62 : compact ? .72 : .36), 500) * .955);
    const maxFanSlope = .72;
    const preferredGutter = width * (compact ? .08 : .073);
    const gutter = Math.max(preferredGutter, (width - 4 * radius * maxFanSlope) / 3);
    const fanWidth = stacked ? Math.min(width * .82, 2 * radius * maxFanSlope) : (width - 3 * gutter) / 2;
    const maxSlope = fanWidth / (2 * radius);
    const offset = (fanWidth + gutter) / 2;
    const centers = stacked ? [width / 2, width / 2] : [width / 2 - offset, width / 2 + offset];
    const pivots = stacked ? [topInset + slotHeight * .94, topInset + slotHeight * 1.94] : [pivot, pivot];
    const captionBottom = pivot - radius * .595 + (compact ? 25 : 31);
    const spectrumHeight = Math.max(compact ? 66 : 88, Math.min(120, height * .12));
    const spectrumBottom = playerTop - 2;
    const spectrumTop = Math.max(spectrumBottom - spectrumHeight, captionBottom + 4);
    const meterTop = Math.max(0, pivots[0] - radius - (compact ? 24 : 34));
    const meterEdge = stacked ? (width - fanWidth) / 2 : gutter;
    const windowEdge = Math.max(8, meterEdge - (compact ? 9 : 16));
    const scaleRadius = radius * .94;
    const clockTop = stacked
      ? (pivots[0] + pivots[1] - scaleRadius - 16) / 2
      : pivot - scaleRadius * .595 + (compact ? 19 : 24);
    room.style.setProperty("--meter-window-top", `${meterTop}px`);
    room.style.setProperty("--meter-window-bottom", `${height - playerTop}px`);
    room.style.setProperty("--meter-window-height", `${Math.max(0, playerTop - meterTop)}px`);
    room.style.setProperty("--meter-window-edge", `${windowEdge}px`);
    room.style.setProperty("--meter-clock-top", `${clockTop}px`);
    room.style.setProperty("--now-playing-window-outset", `${gutter - windowEdge}px`);
    details.element.style.setProperty("--now-playing-width", `${width - 2 * gutter}px`);
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    for (const canvas of [scales, needles, spectrum]) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      canvas.getContext("2d").setTransform(ratio, 0, 0, ratio, 0, 0);
    }
    // Both looks share the same meter insets inside the original frame.
    layout = {
      width, height, pivots, centers, radius: scaleRadius, maxSlope,
      chartWidth: fanWidth * .97, compact, stacked, phone, spectrumTop, spectrumBottom,
    };
    drawScales();
    drawNeedles();
    drawSpectrum();
  }

  function drawSpectrum() {
    if (!layout) return;
    const { width, height, centers, chartWidth, compact, stacked, spectrumTop: top, spectrumBottom: bottom } = layout;
    const ctx = spectrum.getContext("2d");
    ctx.clearRect(0, 0, width, height);
    if (stacked || bottom - top < 14) return;
    const showLabels = bottom - top >= 34;
    const step = chartWidth / SPECTRUM_BAR_COUNT;
    const minFrequency = SPECTRUM_MIN_HZ;
    const maxFrequency = SPECTRUM_MAX_HZ;
    const barGap = compact ? 1.15 : 1.7;
    const barWidth = Math.max(Math.min(1, step), step - barGap);
    const labelFormat = (frequency) => frequency >= 1000 ? `${frequency / 1000}k` : String(frequency);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `500 ${compact ? 8 : 10}px ui-monospace, monospace`;
    for (let channel = 0; channel < 2; channel += 1) {
      const x = centers[channel] - chartWidth / 2;
      for (const frequency of showLabels ? spectrumMarks : []) {
        const ratio = Math.log(frequency / minFrequency) / Math.log(maxFrequency / minFrequency);
        const tickX = x + ratio * chartWidth;
        ctx.strokeStyle = palette.faint;
        ctx.lineWidth = .7;
        ctx.beginPath();
        ctx.moveTo(tickX, top + 18);
        ctx.lineTo(tickX, top + 18 + (bottom - (top + 18)) * .2);
        ctx.stroke();
        ctx.fillStyle = palette.ink;
        ctx.fillText(labelFormat(frequency), tickX, top + 8);
      }
      for (let index = 0; index < SPECTRUM_BAR_COUNT; index += 1) {
        const db = spectrumLevels[channel][index];
        // Map band power in dBFS to height on a fixed scale from -80 to -18 dBFS.
        // The square keeps weak signals close to the rim without boosting individual bands.
        const level = Math.max(0, Math.min(1, (db + 80) / 62)) ** 2;
        const barHeight = level * (bottom - top - (showLabels ? 22 : 0));
        if (barHeight < .8) continue;
        const barX = x + index * step + (step - barWidth) / 2;
        ctx.fillStyle = palette.faint;
        ctx.fillRect(barX, bottom - barHeight, barWidth, barHeight);
      }
    }
  }

  function drawNeedles() {
    if (!layout) return;
    const { width, height, pivots, centers, radius, maxSlope, compact } = layout;
    const ctx = needles.getContext("2d");
    ctx.clearRect(0, 0, width, height);
    ctx.lineCap = "round";
    centers.forEach((center, index) => {
      const slope = (levels[index] * 2 - 1) * maxSlope;
      const pivot = pivots[index];
      const base = [center, pivot];
      const depth = radius * .985 / Math.hypot(1, slope);
      const tip = pointOnRay(center, pivot, depth, slope);
      ctx.save();
      ctx.translate(compact ? 2 : 4, compact ? 3 : 6);
      ctx.shadowColor = palette.shadow;
      ctx.shadowBlur = compact ? 3 : 7;
      stroke(ctx, base, tip, palette.shadow, compact ? 1.3 : 2);
      ctx.restore();
      stroke(ctx, base, tip, palette.needle, compact ? 1.65 : 2.35);
      ctx.save();
      ctx.globalAlpha = .64;
      ctx.translate(-.55, 0);
      stroke(ctx, base, tip, palette.gleam, .65);
      ctx.restore();
    });
  }

  function applyTheme() {
    const style = getComputedStyle(room);
    palette = Object.fromEntries(meterColors.map((key) => [key, style.getPropertyValue(`--meter-${key}`).trim()]));
    drawScales();
    drawNeedles();
    drawSpectrum();
  }

  function frame(now) {
    pendingFrame = 0;
    const dt = lastFrame === undefined ? 1 / 60 : Math.min(.06, (now - lastFrame) / 1000);
    lastFrame = now;
    const signalActive = playing && hasSignal && meterState === "active";
    if (signalActive) readPeaks(peaks);
    else peaks.fill(0);
    if (signalActive && !layout?.stacked) readSpectrum(spectrumPeaks);
    else spectrumPeaks.forEach((channel) => channel.fill(-100));
    for (let index = 0; index < levels.length; index += 1) {
      const target = fraction(20 * Math.log10(Math.max(peaks[index], .00001)));
      const response = target > levels[index] ? .052 : .32;
      levels[index] += (target - levels[index]) * (1 - Math.exp(-dt / response));
      if (!signalActive && levels[index] < .001) levels[index] = 0;
    }
    drawNeedles();
    for (let channel = 0; channel < spectrumLevels.length; channel += 1) {
      for (let index = 0; index < SPECTRUM_BAR_COUNT; index += 1) {
        const target = spectrumPeaks[channel][index];
        const response = target > spectrumLevels[channel][index] ? .075 : .28;
        spectrumLevels[channel][index] += (target - spectrumLevels[channel][index]) * (1 - Math.exp(-dt / response));
        if (!signalActive && spectrumLevels[channel][index] < -99.5) spectrumLevels[channel][index] = -100;
      }
    }
    drawSpectrum();
    if (signalActive || levels.some(Boolean) || spectrumLevels.some((channel) => channel.some((value) => value > -99.5))) wakeMeter();
    else lastFrame = undefined;
  }

  function wakeMeter() {
    if (room.open && !pendingFrame) pendingFrame = requestAnimationFrame(frame);
  }

  const sizeObserver = new ResizeObserver(resize);
  const themeObserver = new MutationObserver(applyTheme);

  function focusToggle(fromPointer) {
    if (opener.hidden) return;
    opener.toggleAttribute("data-pointer-focus", fromPointer);
    opener.focus({ preventScroll: true });
  }

  function renderMeterStatus() {
    status.hidden = hasSignal && meterState !== "unavailable";
  }

  async function connectMeter() {
    const request = ++opening;
    meterState = "idle";
    const result = await startMeter();
    if (request !== opening) return;
    meterState = result;
    renderMeterStatus();
    wakeMeter();
  }

  function close(fromPointer = false) {
    if (!room.open) return;
    opening += 1;
    sizeObserver.disconnect();
    themeObserver.disconnect();
    cancelAnimationFrame(pendingFrame);
    pendingFrame = 0;
    lastFrame = undefined;
    levels.fill(0);
    spectrumLevels.forEach((channel) => channel.fill(-100));
    details.update(null);
    room.before(player);
    room.close();
    stopMeter();
    opener.setAttribute("aria-expanded", "false");
    opener.setAttribute("aria-label", "Open now playing display");
    focusToggle(fromPointer);
  }

  room.addEventListener("cancel", (event) => {
    event.preventDefault();
    close();
  });
  document.body.appendChild(room);

  return {
    async toggle(button, fromPointer) {
      if (room.open) {
        close(fromPointer);
        return;
      }
      opener = button;
      opener.setAttribute("aria-expanded", "true");
      opener.setAttribute("aria-label", "Return to browsing");
      meterState = "idle";
      renderMeterStatus();
      room.appendChild(player);
      room.showModal();
      focusToggle(fromPointer);
      applyTheme();
      resize();
      sizeObserver.observe(room);
      sizeObserver.observe(player);
      themeObserver.observe(theme, {
        attributes: true,
        attributeFilter: ["data-theme", "data-glass-theme", "data-instrument-panel"],
      });
      await connectMeter();
    },
    update({ available, isPlaying, signalAvailable, activeEntry, activeCoverImages, position }) {
      entry = activeEntry;
      coverImages = activeCoverImages;
      playing = isPlaying;
      const signalChanged = hasSignal !== signalAvailable;
      hasSignal = signalAvailable;
      renderMeterStatus();
      if (!available) close();
      else {
        const elapsedText = formatTime(position.currentTime);
        const durationText = formatTime(position.duration);
        if (elapsed.textContent !== elapsedText) elapsed.textContent = elapsedText;
        if (duration.textContent !== durationText) duration.textContent = durationText;
        if (room.open && !layout?.phone) details.update(entry, coverImages);
        if (room.open && signalChanged) {
          if (hasSignal) void connectMeter();
          else {
            opening += 1;
            stopMeter();
            meterState = "idle";
          }
        }
        wakeMeter();
      }
    },
  };
}
