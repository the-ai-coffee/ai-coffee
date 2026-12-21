// Light/dark switch shared by the GameDay pages (team, host, public screen).
// The theme lives on <html data-theme>, set before the first paint by
// theme-boot.js; this module only reads, flips and remembers it.
import { h, icon } from "./dom.js";

export const THEME_KEY = "aic-gameday-theme";
export const THEMES = Object.freeze(["dark", "light"]);
const DEFAULT_THEME = "dark";
/** Browser chrome colour per theme: the top bar (--gd-bar). Mirrored in theme-boot.js. */
export const THEME_COLORS = Object.freeze({ dark: "#1a2326", light: "#f7f9f8" });

const root = () => document.documentElement;

/** The theme shown now: "dark" unless <html> says "light". */
export function currentTheme() {
  return root().dataset.theme === "light" ? "light" : DEFAULT_THEME;
}

export function applyTheme(theme) {
  const t = THEMES.includes(theme) ? theme : DEFAULT_THEME;
  root().dataset.theme = t;
  root().style.colorScheme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLORS[t]);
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
  const label = dark ? "Passer au thème clair" : "Passer au thème sombre";
  btn.setAttribute("aria-pressed", String(!dark));
  btn.setAttribute("aria-label", label);
  btn.title = label;
  // the icon shows the theme you switch to; « labelled » toggles also spell it out
  btn.replaceChildren(icon(dark ? "sun" : "moon"), ...(btn.dataset.labelled ? [h("span", {}, dark ? "Thème clair" : "Thème sombre")] : []));
}

/**
 * A round icon button that flips the theme. `floating` pins it in a corner of
 * the page (join, waiting and public screens); otherwise it sits in a toolbar.
 * `labelled` adds the words next to the icon (menus).
 * Every toggle on the page stays in sync, also across tabs.
 */
export function themeToggle({ floating = false, labelled = false } = {}) {
  const btn = h("button", { type: "button", class: `gd-theme${floating ? " gd-theme--floating" : ""}${labelled ? " gd-theme--labelled" : ""}` });
  if (labelled) btn.dataset.labelled = "1";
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
