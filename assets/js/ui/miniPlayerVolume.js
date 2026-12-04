import { getRenderer, getRendererVolume, setRendererVolume } from "../services/upnpRenderer.js";
import { volumePercent } from "./miniPlayer.js";

export function bindMiniPlayerVolume(player) {
  const control = player.querySelector(".mini-player-volume");
  const button = control.querySelector(".mini-player-volume-button");
  const popover = control.querySelector(".mini-player-volume-popover");
  const slider = control.querySelector(".mini-player-volume-range");
  const value = control.querySelector(".mini-player-volume-value");
  const status = control.querySelector(".mini-player-volume-status");
  let requestId = 0;
  let volumeLevel = null;

  function close() {
    requestId += 1;
    volumeLevel = null;
    popover.hidden = true;
    button.setAttribute("aria-expanded", "false");
  }

  async function open() {
    const target = getRenderer();
    if (target?.mode !== "bridge" || !target.renderingControlUrl) return;
    const currentRequest = ++requestId;
    popover.hidden = false;
    button.setAttribute("aria-expanded", "true");
    slider.disabled = true;
    value.textContent = "—";
    status.textContent = "Loading volume…";
    try {
      const result = await getRendererVolume(target);
      if (currentRequest !== requestId) return;
      const minimum = Number(result.min);
      const maximum = Number(result.max);
      const current = Number(result.volume);
      if (!Number.isInteger(minimum) || !Number.isInteger(maximum) ||
          !Number.isInteger(current) || minimum >= maximum) {
        throw new Error("Invalid volume response");
      }
      slider.min = String(minimum);
      slider.max = String(maximum);
      slider.value = String(Math.max(minimum, Math.min(maximum, current)));
      volumeLevel = Number(slider.value);
      slider.disabled = false;
      value.textContent = `${volumePercent(volumeLevel, minimum, maximum)}%`;
      button.title = "UPnP volume";
      status.textContent = "";
    } catch (error) {
      if (currentRequest !== requestId) return;
      button.title = "UPnP volume unavailable";
      status.textContent = "Volume unavailable";
      console.warn("Could not read UPnP volume:", error);
    }
  }

  button.addEventListener("click", () => {
    if (popover.hidden) open();
    else close();
  });
  slider.addEventListener("input", () => {
    value.textContent = `${volumePercent(Number(slider.value), Number(slider.min), Number(slider.max))}%`;
  });
  slider.addEventListener("change", async () => {
    const target = getRenderer();
    if (target?.mode !== "bridge" || !target.renderingControlUrl) return;
    const requested = Number(slider.value);
    const previous = volumeLevel;
    const currentRequest = requestId;
    slider.disabled = true;
    try {
      await setRendererVolume(target, requested);
      if (currentRequest !== requestId) return;
      volumeLevel = requested;
      status.textContent = "";
    } catch (error) {
      if (currentRequest !== requestId) return;
      if (previous !== null) slider.value = String(previous);
      value.textContent = `${volumePercent(Number(slider.value), Number(slider.min), Number(slider.max))}%`;
      status.textContent = "Volume change failed";
      console.warn("Could not change UPnP volume:", error);
    } finally {
      if (currentRequest === requestId) slider.disabled = false;
    }
  });
  document.addEventListener("pointerdown", (event) => {
    if (!control.contains(event.target)) close();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") close();
  });

  function setAvailable(available) {
    if (!available && !control.hidden) close();
    control.hidden = !available;
  }

  return Object.freeze({ close, setAvailable });
}
