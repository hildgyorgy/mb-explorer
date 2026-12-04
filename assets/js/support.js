import { APP_VERSION } from "./core/config.js";

document.querySelectorAll("[data-app-version]").forEach((label) => {
  label.textContent = `v${APP_VERSION}`;
});
