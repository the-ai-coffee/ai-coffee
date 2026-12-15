// Light/dark switch shared by the GameDay pages (team, host, public screen).
// The theme lives on <html data-theme>, set before the first paint by
// theme-boot.js; this module only reads, flips and remembers it.
import { h } from "./dom.js";

export const THEME_KEY = "aic-gameday-theme";
export const THEMES = Object.freeze(["dark", "light"]);
const DEFAULT_THEME = "dark";

const root = () => document.documentElement;

/** The theme shown now: "dark" unless <html> says "light". */
export function currentTheme() {
  return root().dataset.theme === "light" ? "light" : DEFAULT_THEME;
}

export function applyTheme(theme) {
  const t = THEMES.includes(theme) ? theme : DEFAULT_THEME;
  root().dataset.theme = t;
  root().style.colorScheme = t;
  for (const btn of toggles) syncToggle(btn);
  return t;
}

/** Applies and remembers the theme (in this browser only). */
export function setTheme(theme) {
  const t = applyTheme(theme);
  try {
    localStorage.setItem(THEME_KEY, t);
  } catch {
    /* storage blocked: the choice lasts until the page is reloaded */
  }
  return t;
}

const toggles = new Set();

function syncToggle(btn) {
  const dark = currentTheme() === "dark";
  btn.setAttribute("aria-pressed", String(!dark));
  btn.textContent = dark ? "☀ Thème clair" : "☾ Thème sombre";
  btn.title = dark ? "Passer au thème clair" : "Passer au thème sombre";
}

/**
 * A button that flips the theme. `floating` pins it in a corner of the page
 * (join, waiting and public screens); otherwise it sits in a toolbar.
 * Every toggle on the page stays in sync, also across tabs.
 */
export function themeToggle({ floating = false } = {}) {
  const btn = h("button", { type: "button", class: `gd-theme${floating ? " gd-theme--floating" : ""}` });
  btn.addEventListener("click", () => setTheme(currentTheme() === "dark" ? "light" : "dark"));
  prune();
  toggles.add(btn);
  syncToggle(btn);
  return btn;
}

/** Forgets toggles that left the page, so the set does not grow forever. */
function prune() {
  for (const btn of toggles) if (!btn.isConnected) toggles.delete(btn);
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key !== THEME_KEY) return;
    prune();
    applyTheme(e.newValue);
  });
}
