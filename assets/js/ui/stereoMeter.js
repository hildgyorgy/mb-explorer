const minDb = -60;
const scaleMarks = [minDb, -54, -48, -45, -42, -39, -36, -33, -30, -27, -24, -21, -18, -15, -12, -10, -8, -6, -4, -2, 0];
const labelMarks = new Set([minDb, -48, -36, -24, -12, -6, 0]);
const compactLabelMarks = new Set([minDb, -36, -24, -12, -6, 0]);
const amplitudeMarks = [.1, .2, .3, .5, .7, 1, 1.2, 1.5, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 30, 40, 50, 60, 80, 100];
const amplitudeLabels = new Set([.1, 1, 3, 10, 30, 100]);
const compactAmplitudeLabels = new Set([1, 10, 100]);
const palettes = {
  day: { ink: "#50615d", faint: "#596d645f", accent: "#8e594f", needle: "#233b37", gleam: "#9bae9f", shadow: "#293d3b33" },
  night: { ink: "#c5d5c6", faint: "#bbd6c162", accent: "#e5aa94", needle: "#e2ebd5", gleam: "#ffffff", shadow: "#040a09d1" },
};

export function createStereoMeter({ player, startMeter, readPeaks }) {
  const room = document.createElement("dialog");
  room.className = "stereo-meter";
  room.setAttribute("aria-label", "Stereo level");
  room.innerHTML = `
    <div class="stereo-meter-grain" aria-hidden="true"></div>
    <canvas class="stereo-meter-scales" aria-hidden="true"></canvas>
    <canvas class="stereo-meter-needles" aria-hidden="true"></canvas>
    <p class="stereo-meter-status" role="status" hidden></p>`;
  const grain = room.querySelector(".stereo-meter-grain");
  const scales = room.querySelector(".stereo-meter-scales");
  const needles = room.querySelector(".stereo-meter-needles");
  const status = room.querySelector(".stereo-meter-status");
  const theme = document.documentElement;
  const levels = [0, 0];
  const peaks = [0, 0];
  let palette;
  let layout;
  let playing = false;
  let pendingFrame = 0;
  let lastFrame;
  let opening = 0;
  let opener;

  function addGrain() {
    const tile = document.createElement("canvas");
    tile.width = tile.height = 128;
    const ctx = tile.getContext("2d");
    const pixels = ctx.createImageData(128, 128);
    let seed = 41;
    for (let i = 0; i < pixels.data.length; i += 4) {
      seed = (1664525 * seed + 1013904223) >>> 0;
      const shade = seed >>> 24;
      pixels.data.set([shade, shade, shade, 100], i);
    }
    ctx.putImageData(pixels, 0, 0);
    grain.style.backgroundImage = `url(${tile.toDataURL()})`;
  }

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
    const { width, height, pivot, centers, radius, maxSlope, compact } = layout;
    const ctx = scales.getContext("2d");
    ctx.clearRect(0, 0, width, height);
    const upperTickEnd = radius * .762;
    const lowerTickStart = radius * .68;
    const percentLabelDepth = (upperTickEnd + lowerTickStart) / 2;
    const dbLabels = compact ? compactLabelMarks : labelMarks;
    const percentLabels = compact ? compactAmplitudeLabels : amplitudeLabels;
    centers.forEach((center, index) => {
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
    const compact = width < 600;
    const bounds = player.getBoundingClientRect();
    const pivot = bounds.top - top + bounds.height * .44;
    const radius = Math.max(45, Math.min(pivot - 118, pivot * .7, width * (compact ? .72 : .36), 500) * .955);
    // The three gutters share the leftover width, including on short, wide displays.
    const maxFanSlope = .72;
    const preferredGutter = width * (compact ? .06 : .073);
    const gutter = Math.max(preferredGutter, (width - 4 * radius * maxFanSlope) / 3);
    const fanWidth = (width - 3 * gutter) / 2;
    const maxSlope = fanWidth / (2 * radius);
    const offset = (fanWidth + gutter) / 2;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    for (const canvas of [scales, needles]) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      canvas.getContext("2d").setTransform(ratio, 0, 0, ratio, 0, 0);
    }
    layout = { width, height, pivot, centers: [width / 2 - offset, width / 2 + offset], radius, maxSlope, compact };
    drawScales();
    drawNeedles();
  }

  function drawNeedles() {
    if (!layout) return;
    const { width, height, pivot, centers, radius, maxSlope, compact } = layout;
    const ctx = needles.getContext("2d");
    ctx.clearRect(0, 0, width, height);
    ctx.lineCap = "round";
    centers.forEach((center, index) => {
      const slope = (levels[index] * 2 - 1) * maxSlope;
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
    palette = theme.dataset.theme === "dark" ? palettes.night : palettes.day;
    drawScales();
    drawNeedles();
  }

  function frame(now) {
    pendingFrame = 0;
    const dt = lastFrame === undefined ? 1 / 60 : Math.min(.06, (now - lastFrame) / 1000);
    lastFrame = now;
    readPeaks(peaks);
    for (let index = 0; index < levels.length; index += 1) {
      const target = fraction(20 * Math.log10(Math.max(peaks[index], .00001)));
      const response = target > levels[index] ? .052 : .32;
      levels[index] += (target - levels[index]) * (1 - Math.exp(-dt / response));
      if (!playing && levels[index] < .001) levels[index] = 0;
    }
    drawNeedles();
    if (playing || levels.some(Boolean)) wakeMeter();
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

  function close(fromPointer = false) {
    if (!room.open) return;
    opening += 1;
    sizeObserver.disconnect();
    themeObserver.disconnect();
    cancelAnimationFrame(pendingFrame);
    pendingFrame = 0;
    lastFrame = undefined;
    levels.fill(0);
    room.before(player);
    room.close();
    opener.setAttribute("aria-expanded", "false");
    opener.setAttribute("aria-label", "Open stereo meter");
    focusToggle(fromPointer);
  }

  room.addEventListener("cancel", (event) => {
    event.preventDefault();
    close();
  });
  document.body.appendChild(room);
  addGrain();

  return {
    async toggle(button, fromPointer) {
      if (room.open) {
        close(fromPointer);
        return;
      }
      opener = button;
      opener.setAttribute("aria-expanded", "true");
      opener.setAttribute("aria-label", "Return to browsing");
      const request = ++opening;
      status.hidden = true;
      room.appendChild(player);
      room.showModal();
      focusToggle(fromPointer);
      applyTheme();
      resize();
      sizeObserver.observe(room);
      sizeObserver.observe(player);
      themeObserver.observe(theme, { attributes: true, attributeFilter: ["data-theme"] });
      const ready = await startMeter();
      if (request !== opening) return;
      if (!ready) {
        status.textContent = "The audio signal is unavailable.";
        status.hidden = false;
      }
      wakeMeter();
    },
    update(available, isPlaying) {
      playing = isPlaying;
      if (!available) close();
      else wakeMeter();
    },
  };
}
