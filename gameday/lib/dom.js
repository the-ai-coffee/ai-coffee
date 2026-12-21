// Tiny DOM builder shared by the GameDay pages. Text goes through text nodes
// only, so player or LLM text can never become markup.

/**
 * h("button", { class: "x", onclick: fn, disabled: true }, "texte", childNode)
 * Attributes starting with "on" become listeners; `class` sets className;
 * false/null/undefined attributes are skipped. String children are text.
 */
export function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === false || v === null || v === undefined) continue;
    if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2), v);
    else if (k === "class") node.className = v;
    else node.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    node.append(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c);
  }
  return node;
}

/** Replaces every child of `parent`. */
export function replace(parent, ...children) {
  parent.replaceChildren(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
}

/**
 * Shows a clock text with every digit in a cell of the same width: Chakra
 * Petch has no tabular figures, so plain text would resize its frame each
 * second. Only the digits that changed are written.
 */
export function setClock(node, text) {
  if (node.textContent === text) return;
  const parts = text.match(/\d|\D+/g) ?? [];
  const isDigit = (part) => /^\d$/.test(part);
  const cells = [...node.children];
  if (cells.length !== parts.length || parts.some((part, i) => isDigit(part) !== (cells[i].className === "gd-digit"))) {
    replace(node, parts.map((part) => h("span", isDigit(part) ? { class: "gd-digit" } : {}, part)));
    return;
  }
  parts.forEach((part, i) => {
    if (cells[i].textContent !== part) cells[i].textContent = part;
  });
}

/** Team and agent colours are DESIGN.md token names (accent, ink-2…). */
// Read through --gd-c-* first so gameday.css can remap them per theme (dark/light).
export const tokenColor = (name) =>
  /^[a-z0-9-]+$/.test(name ?? "") ? `var(--gd-c-${name}, var(--${name}))` : "var(--gd-c-ink-2, var(--ink-2))";

/** Messages in French for the API error codes a player can meet. */
export const ERRORS = {
  network: "Connexion perdue. Nouvel essai…",
  timeout: "Le serveur met trop de temps à répondre.",
  invalid_prenom: "Entrez votre prénom (30 caractères au plus).",
  unknown_team: "Choisissez votre équipe dans la liste.",
  teams_locked: "Les équipes sont figées : demandez aux animateurs de vous déplacer.",
  game_full: "La partie est complète.",
  phase_closed: "Le chrono de cette phase est terminé.",
  not_podium: "La révélation se rejoue seulement pendant le podium.",
  step_not_visible: "Cette étape n’est pas encore ouverte.",
  agent_unavailable: "Cet agent n’est pas encore là.",
  slow_down: "Doucement : un message toutes les 5 secondes.",
  phase_quota: "L’agent fait une pause café jusqu’au prochain challenge.",
  no_next_chapter: "C’est déjà le dernier challenge.",
  invalid_text: "Message vide ou trop long (400 caractères au plus).",
  invalid_value: "Réponse trop longue.",
  llm_not_configured: "Les agents ne sont pas encore branchés. Prévenez les animateurs.",
  unknown_game: "Partie introuvable : vérifiez le lien.",
  already_validated: "Étape déjà validée par votre équipe.",
  busy: "Beaucoup d’arrivées en même temps : réessayez dans un instant.",
};
export const errorText = (err) => ERRORS[err?.code] ?? "Une erreur est survenue. Réessayez.";

// ---------- line icons (« Pièces à conviction » charter) ----------
// Each icon is a list of SVG path strings drawn with a 1.8 px stroke on a
// 24×24 grid. Built with createElementNS from these constants only.
const ICONS = Object.freeze({
  sun: ["M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6 4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4", "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z"],
  moon: ["M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"],
  clock: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M12 7v5l3 2"],
  menu: ["M4 7h16M4 12h16M4 17h16"],
  send: ["M5 12h14M13 6l6 6-6 6"],
  users: ["M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M2 21c0-4 3-6 7-6s7 2 7 6", "M16 3.5a4 4 0 0 1 0 7.5M18 15c2.5.5 4 2.5 4 6"],
  chat: ["M4 5h16v11H9l-5 4z"],
  folder: ["M3 6h6l2 2h10v11H3z"],
  lock: ["M6 11h12v9H6z", "M8.5 11V8a3.5 3.5 0 0 1 7 0v3"],
  bulb: ["M9 18h6M10 21h4", "M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"],
  pause: ["M9 5v14M15 5v14"],
  play: ["M7 5l12 7-12 7z"],
  star: ["M12 3l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.8 6.6 19.7l1.1-6.1L3.2 9.4l6.1-.8z"],
  back: ["M15 6l-6 6 6 6"],
  close: ["M6 6l12 12M18 6 6 18"],
  more: ["M5 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2z", "M12 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2z", "M19 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2z"],
  shuffle: ["M3 7h4l10 10h4M3 17h4l3-3M14 10l3-3h4", "M18 4l3 3-3 3M18 14l3 3-3 3"],
});

const SVG_NS = "http://www.w3.org/2000/svg";

/** A decorative line icon (aria-hidden); the caller gives the accessible name. */
export function icon(name, { size = 18, doc = document } = {}) {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.setAttribute("class", "gd-icon");
  for (const d of ICONS[name] ?? []) {
    const path = doc.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

/** The café cup used as the GameDay logo. */
export function cupLogo({ size = 40, doc = document } = {}) {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 40 40");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "gd-logo");
  const parts = [
    ["circle", { cx: 20, cy: 20, r: 19, class: "gd-logo__disc" }],
    ["path", { d: "M11 18h15v6a7 7 0 0 1-7 7h-1a7 7 0 0 1-7-7z", class: "gd-logo__cup" }],
    ["path", { d: "M26 20h2a3 3 0 0 1 0 6h-2", class: "gd-logo__handle" }],
    ["path", { d: "M19 15l3-8", class: "gd-logo__spoon" }],
  ];
  for (const [tag, attrs] of parts) {
    const node = doc.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    svg.append(node);
  }
  return svg;
}

// One pictogram per team colour, so a team is never told apart by colour alone.
const TEAM_PICTOS = Object.freeze({
  accent: "M12 3c4 0 7 4 7 9s-3 9-7 9-7-4-7-9 3-9 7-9zM12 4c-2 4 2 12 0 16", // coffee bean
  espresso: "M12 3 6 11h3l-4 6h6v4h2v-4h6l-4-6h3z", // tree
  "ink-2": "M12 3c3 5 6 8 6 12a6 6 0 0 1-12 0c0-4 3-7 6-12z", // drop
  "accent-soft": "M2 20 9 8l4 6 3-4 6 10z", // mountain
  ink: "M12 3l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.8 6.6 19.7l1.1-6.1L3.2 9.4l6.1-.8z", // star
  "ink-3": "M5 19C5 10 11 5 20 4c-1 9-6 15-15 15zM5 19l8-8", // leaf
  rose: "M12 21s-8-5.2-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 5.8-8 11-8 11z", // heart
  olive: "M12 2 21 12 12 22 3 12z", // diamond
});

/** The team's pictogram, filled with its colour. */
export function teamPicto(color, { size = 16, doc = document } = {}) {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "gd-picto");
  svg.style.color = tokenColor(color);
  const path = doc.createElementNS(SVG_NS, "path");
  path.setAttribute("d", TEAM_PICTOS[color] ?? TEAM_PICTOS.accent);
  svg.append(path);
  return svg;
}

/** « 1er », « 2e »… */
export const ordinal = (n) => (n === 1 ? "1er" : `${n}e`);
