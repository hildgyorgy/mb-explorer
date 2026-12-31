import { syncBrowserThemeColor } from "./theme.js";

const STORAGE_KEY = "mb-explorer-glass-theme-v1";
const PANEL_KEY = "mb-explorer-instrument-panel";

export function bindAppearanceControls() {
  const buttons = document.querySelectorAll("#glassThemeChoices [data-glass-theme]");

  function applyTheme(selection) {
    document.documentElement.dataset.glassTheme = selection;
    syncBrowserThemeColor();
    for (const button of buttons) {
      const selected = button.dataset.glassTheme === selection;
      button.classList.toggle("is-selected", selected);
      button.setAttribute("aria-pressed", String(selected));
    }
  }

  let savedTheme;
  try { savedTheme = localStorage.getItem(STORAGE_KEY); }
  catch { /* The preference still works for the open page. */ }
  applyTheme(savedTheme === "petrol" || savedTheme === "olive" ? "olive" : "slate");

  for (const button of buttons) {
    button.addEventListener("click", () => {
      const theme = button.dataset.glassTheme;
      applyTheme(theme);
      try { localStorage.setItem(STORAGE_KEY, theme); }
      catch { /* Keep the selection active until reload. */ }
    });
  }

  const meterButtons = document.querySelectorAll("#meterStyleChoices [data-meter-style]");
  function applyMeterStyle(classic) {
    document.documentElement.toggleAttribute("data-instrument-panel", classic);
    for (const button of meterButtons) {
      const selected = (button.dataset.meterStyle === "classic") === classic;
      button.classList.toggle("is-selected", selected);
      button.setAttribute("aria-pressed", String(selected));
    }
  }

  let classic = false;
  try { classic = localStorage.getItem(PANEL_KEY) === "true"; }
  catch { /* The preference still works for the open page. */ }
  applyMeterStyle(classic);

  for (const button of meterButtons) {
    button.addEventListener("click", () => {
      const classic = button.dataset.meterStyle === "classic";
      applyMeterStyle(classic);
      try { localStorage.setItem(PANEL_KEY, String(classic)); }
      catch { /* Keep the selection active until reload. */ }
    });
  }
}
