import { syncBrowserThemeColor } from "./theme.js";

const STORAGE_KEY = "mb-explorer-glass-theme-v1";

export function bindGlassThemeControls() {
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
  applyTheme(savedTheme === "petrol" ? "petrol" : "slate");

  for (const button of buttons) {
    button.addEventListener("click", () => {
      const theme = button.dataset.glassTheme;
      applyTheme(theme);
      try { localStorage.setItem(STORAGE_KEY, theme); }
      catch { /* Keep the selection active until reload. */ }
    });
  }
}
