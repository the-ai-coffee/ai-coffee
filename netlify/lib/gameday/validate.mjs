// Content validator for a GameDay. Returns French error messages for the
// organisers; an empty list means the game can ship. Run with
// `pnpm gameday:validate` and in the test suite on every shipped game.

import { normalizeAnswer } from "../../../gameday/lib/normalize.js";
import { NAME_ADJECTIVES, NAME_NOUNS } from "./teams.mjs";
import { MAX_COLS, MAX_ROWS } from "./tables.mjs";

const MIN_LEAK_LEN = 3; // same threshold as the runtime leak filter

const nonEmpty = (v) => typeof v === "string" && v.trim() !== "";

/**
 * @param {object} game
 * @param {Record<string, object>} agents
 * @returns {string[]}
 */
export function validateGame(game, agents) {
  const errors = [];
  const err = (msg) => errors.push(msg);

  // phases
  const phaseIds = new Set();
  for (const p of game.phases ?? []) {
    if (phaseIds.has(p.id)) err(`Phase en double : ${p.id}`);
    phaseIds.add(p.id);
    // a self-paced phase is a chapter of a block: scored, with a real length
    if (p.selfPaced && (!p.scored || !Number.isInteger(p.durationSec) || p.durationSec <= 0)) err(`Phase ${p.id} : une phase à son rythme doit être notée et durer plus de 0 s`);
  }
  const phase = (id) => game.phases.find((p) => p.id === id);

  // agents
  for (const id of game.agents ?? []) {
    const a = agents[id];
    if (!a) {
      err(`Agent ${id} inconnu`);
      continue;
    }
    if (a.availableFrom && !phaseIds.has(a.availableFrom)) err(`Agent ${id} : phase ${a.availableFrom} inconnue`);
    if (!nonEmpty(a.persona)) err(`Agent ${id} : persona vide`);
  }
  const isAgent = (id) => (game.agents ?? []).includes(id) && Boolean(agents[id]);

  // steps
  const seen = new Set();
  const acceptedBy = new Map(); // normalised answer → step id
  const steps = game.steps ?? [];
  steps.forEach((s, index) => {
    if (seen.has(s.id)) err(`Identifiant d'étape en double : ${s.id}`);
    seen.add(s.id);
    if (!phase(s.phase)?.scored) err(`Étape ${s.id} : phase inconnue ou non notée (${s.phase})`);
    if (!Number.isInteger(s.points) || s.points <= 0) err(`Étape ${s.id} : points invalides`);
    if (!nonEmpty(s.question)) err(`Étape ${s.id} : question vide`);
    if (!nonEmpty(s.hint)) err(`Étape ${s.id} : indice vide`);
    if (s.hintCost !== undefined && (!Number.isInteger(s.hintCost) || s.hintCost < 0 || s.hintCost >= s.points)) {
      err(`Étape ${s.id} : coût d'indice invalide (entier entre 0 et les points de l'étape)`);
    }
    // players can buy the hint: it must not contain the answer
    if (nonEmpty(s.hint) && Array.isArray(s.accept)) {
      const hint = normalizeAnswer(s.hint);
      if (s.accept.some((a) => normalizeAnswer(a).length >= 3 && hint.includes(normalizeAnswer(a)))) err(`Étape ${s.id} : l'indice donne la réponse`);
    }
    if (!isAgent(s.holder) || (s.sharedWith ?? []).some((a) => !isAgent(a))) err(`Étape ${s.id} : détenteur inconnu`);

    const hasAccept = s.accept !== undefined;
    const hasSet = s.set !== undefined;
    if (hasAccept === hasSet) err(`Étape ${s.id} : il faut soit accept, soit set`);
    if (hasAccept) {
      const forms = Array.isArray(s.accept) ? s.accept.map(normalizeAnswer).filter(Boolean) : [];
      if (forms.length === 0) err(`Étape ${s.id} : accept vide`);
      for (const f of new Set(forms)) {
        const other = acceptedBy.get(f);
        if (other && other !== s.id) err(`Réponse « ${f} » acceptée par ${other} et ${s.id}`);
        else acceptedBy.set(f, s.id);
      }
    }
    if (hasSet && !Array.isArray(game.sets?.[s.set])) err(`Ensemble ${s.set} inconnu`);
    if (s.after !== undefined) {
      const target = steps.findIndex((o) => o.id === s.after);
      if (target < 0 || target >= index || steps[target].phase !== s.phase) {
        err(`Étape ${s.id} : after doit viser une étape précédente de la même phase`);
      }
    }
  });

  // sets: enough distinct values for their steps
  for (const [key, values] of Object.entries(game.sets ?? {})) {
    const count = steps.filter((s) => s.set === key).length;
    const distinct = new Set((values ?? []).map(normalizeAnswer).filter(Boolean)).size;
    if (distinct < count) err(`Ensemble ${key} : ${distinct} valeur(s) pour ${count} étape(s)`);
  }

  // team presets: names shown to every player, so no answer in them
  const presetIds = new Set();
  (game.teamPresets ?? []).forEach((t, i) => {
    const n = i + 1;
    if (typeof t.id !== "string" || !/^[a-z0-9-]{1,40}$/.test(t.id)) err(`Équipe prédéfinie ${n} : identifiant invalide`);
    else if (presetIds.has(t.id)) err(`Équipe prédéfinie en double : ${t.id}`);
    else presetIds.add(t.id);
    if (!nonEmpty(t.name) || t.name.length > 40) err(`Équipe prédéfinie ${n} : nom vide ou trop long (40 caractères au plus)`);
    if (typeof t.color !== "string" || !/^[a-z0-9-]{1,20}$/.test(t.color)) err(`Équipe prédéfinie ${n} : couleur invalide`);
    const folded = normalizeAnswer(t.name);
    for (const st of steps) {
      if (!Array.isArray(st.accept)) continue;
      if (st.accept.some((a) => normalizeAnswer(a).length >= 3 && folded.includes(normalizeAnswer(a)))) {
        err(`Équipe prédéfinie ${n} : le nom contient la réponse de ${st.id}`);
      }
    }
  });

  // automatic teams: a sane size, and no generated name gives an answer away
  if (game.teamSize !== undefined && !(Number.isInteger(game.teamSize) && game.teamSize >= 1 && game.teamSize <= 10)) {
    err("Jeu : teamSize doit être un entier entre 1 et 10");
  }
  if (game.maxTeams !== undefined && !(Number.isInteger(game.maxTeams) && game.maxTeams >= 1 && game.maxTeams <= 8)) {
    err("Jeu : maxTeams doit être un entier entre 1 et 8 (une couleur par équipe)");
  }
  const generated = NAME_NOUNS.flatMap((n) => NAME_ADJECTIVES.map((a) => normalizeAnswer(`Les ${n} ${a}`)));
  for (const st of steps) {
    if (!Array.isArray(st.accept)) continue;
    const hit = st.accept.map(normalizeAnswer).find((a) => a.length >= 3 && generated.some((name) => name.includes(a)));
    if (hit) err(`Noms d'équipe générés : l'un d'eux contient la réponse de ${st.id} (${hit})`);
  }

  // points
  if (!game.points || !Number.isInteger(game.points.total) || typeof game.points.perPhase !== "object") {
    err("Jeu : points attendus manquants (points.total, points.perPhase)");
  } else {
    const total = steps.reduce((sum, s) => sum + (Number.isInteger(s.points) ? s.points : 0), 0);
    if (total !== game.points.total) err(`Total des points : ${total} au lieu de ${game.points.total}`);
    const phasesWithSteps = new Set(steps.map((s) => s.phase));
    for (const p of new Set([...Object.keys(game.points.perPhase), ...phasesWithSteps])) {
      const sum = steps.filter((s) => s.phase === p).reduce((acc, s) => acc + (Number.isInteger(s.points) ? s.points : 0), 0);
      const expected = game.points.perPhase[p] ?? 0;
      if (sum !== expected) err(`Phase ${p} : ${sum} points au lieu de ${expected}`);
    }
  }

  // unlocks
  for (const [id, u] of Object.entries(game.unlocks ?? {})) {
    if (!u.code && !u.afterStep && !u.auto) err(`Déblocage ${id} : aucun déclencheur`);
    if (u.code !== undefined && normalizeAnswer(u.code).length < MIN_LEAK_LEN) err(`Déblocage ${id} : code trop court`);
    if (u.afterStep !== undefined && !seen.has(u.afterStep)) err(`Déblocage ${id} : étape ${u.afterStep} inconnue`);
    if (u.auto !== undefined) {
      if (!phaseIds.has(u.auto.phase)) err(`Déblocage ${id} : phase ${u.auto.phase} inconnue`);
      if (!Number.isFinite(u.auto.afterSec) || u.auto.afterSec < 0) err(`Déblocage ${id} : délai invalide`);
    }
  }

  // knowledge and datasets
  const checkedDatasets = new Set();
  for (const id of game.agents ?? []) {
    const a = agents[id];
    if (!a) continue;
    for (const k of a.knowledge ?? []) {
      const w = k.when ?? {};
      const keys = Object.keys(w);
      const valid =
        keys.length === 1 &&
        ((w.always === true) ||
          (typeof w.unlock === "string" && Object.hasOwn(game.unlocks ?? {}, w.unlock)) ||
          (typeof w.stepValidated === "string" && seen.has(w.stepValidated)));
      if (!valid) err(`Agent ${id}, savoir ${k.id} : condition invalide`);
      if (!nonEmpty(k.text)) err(`Agent ${id}, savoir ${k.id} : texte vide`);
      for (const d of k.datasets ?? []) {
        const data = game.datasets?.[d];
        if (!data) {
          err(`Agent ${id} : jeu de données ${d} inconnu`);
          continue;
        }
        if (checkedDatasets.has(d)) continue;
        checkedDatasets.add(d);
        if (data.columns.length > MAX_COLS) err(`Jeu de données ${d} : plus de ${MAX_COLS} colonnes`);
        if (data.rows.length > MAX_ROWS) err(`Jeu de données ${d} : plus de ${MAX_ROWS} lignes`);
        data.rows.forEach((row, i) => {
          if (row.length !== data.columns.length) err(`Jeu de données ${d} : ligne ${i + 1}, ${row.length} cellule(s) pour ${data.columns.length} colonnes`);
        });
      }
    }
  }

  // leaks: a guarded answer must only appear in the content of the agents that hold it
  for (const id of game.agents ?? []) {
    const a = agents[id];
    if (!a) continue;
    const datasets = (a.knowledge ?? []).flatMap((k) => k.datasets ?? []);
    const corpus = normalizeAnswer(
      [a.persona, ...(a.knowledge ?? []).map((k) => k.text), ...datasets.flatMap((d) => (game.datasets?.[d]?.rows ?? []).flat())].join(" "),
    );
    for (const s of steps) {
      if (!Array.isArray(s.accept) || s.guard === false) continue;
      if (s.holder === id || (s.sharedWith ?? []).includes(id)) continue;
      const hit = s.accept.find((v) => normalizeAnswer(v).length >= MIN_LEAK_LEN && corpus.includes(normalizeAnswer(v)));
      if (hit) err(`Réponse de ${s.id} (« ${hit} ») dans le savoir de ${id}`);
    }
  }

  if (!Array.isArray(game.fallbacks) || !game.fallbacks.some(nonEmpty)) err("Aucune réplique de repli");
  return errors;
}
