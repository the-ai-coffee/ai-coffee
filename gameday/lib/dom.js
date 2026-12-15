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
  step_not_visible: "Cette étape n'est pas encore ouverte.",
  agent_unavailable: "Cet agent n'est pas encore là.",
  agent_muted: "Cet agent est muet pour l'instant.",
  slow_down: "Doucement : un message toutes les 5 secondes.",
  phase_quota: "L'agent fait une pause café jusqu'au prochain challenge.",
  no_next_chapter: "C'est déjà le dernier challenge.",
  invalid_text: "Message vide ou trop long (400 caractères au plus).",
  invalid_value: "Réponse trop longue.",
  llm_not_configured: "Les agents ne sont pas encore branchés. Prévenez les animateurs.",
  unknown_game: "Partie introuvable : vérifiez le lien.",
  already_validated: "Étape déjà validée par votre équipe.",
};
export const errorText = (err) => ERRORS[err?.code] ?? "Une erreur est survenue. Réessayez.";
