import { test } from "node:test";
import assert from "node:assert/strict";
import { validateGame } from "../../netlify/lib/gameday/validate.mjs";
import { agents, game } from "../fixtures/gameday.mjs";

const clone = (x) => structuredClone(x);

// The fixture's registre_cles is oversized on purpose (it tests table
// truncation); a valid game keeps datasets within 4 columns and 15 rows.
function validGame() {
  const g = clone(game);
  const d = g.datasets.registre_cles;
  d.columns = d.columns.slice(0, 4);
  d.rows = d.rows.slice(0, 15).map((r) => r.slice(0, 4));
  return g;
}
const step = (g, id) => g.steps.find((s) => s.id === id);

/** Mutates a copy of the fixture and returns the errors. */
function errorsAfter(mutate) {
  const g = validGame();
  const a = clone(agents);
  mutate(g, a);
  return validateGame(g, a);
}

const expectError = (mutate, pattern) => {
  const errors = errorsAfter(mutate);
  assert.ok(errors.some((e) => pattern.test(e)), `expected ${pattern} in ${JSON.stringify(errors)}`);
};

test("the fixture is valid once its oversized dataset is trimmed", () => {
  assert.deepEqual(validateGame(validGame(), agents), []);
  assert.ok(validateGame(game, agents).some((e) => /registre_cles : plus de 4 colonnes/.test(e)));
});

test("duplicate step ids", () => expectError((g) => g.steps.push(clone(step(g, "c1.5"))), /en double : c1\.5/));
test("unknown or unscored phase", () => {
  expectError((g) => (step(g, "c1.5").phase = "zz"), /c1\.5 : phase inconnue ou non notée/);
  expectError((g) => (step(g, "c1.5").phase = "lobby"), /c1\.5 : phase inconnue ou non notée/);
});
test("accept xor set", () => {
  expectError((g) => (step(g, "c1.5").set = "lies"), /c1\.5 : il faut soit accept, soit set/);
  expectError((g) => delete step(g, "c1.5").accept, /c1\.5 : il faut soit accept, soit set/);
  expectError((g) => (step(g, "c1.5").accept = []), /c1\.5 : accept vide/);
  expectError((g) => (step(g, "c1.5").accept = ["!!"]), /c1\.5 : accept vide/);
});
test("an answer accepted by two steps", () =>
  expectError((g) => step(g, "c2.1").accept.push("okf 2207"), /« okf2207 » acceptée par c1\.5 et c2\.1/));
test("after must be an earlier step of the same phase", () => {
  expectError((g) => (step(g, "boss.1").after = "boss.2"), /boss\.1 : after/);
  expectError((g) => (step(g, "boss.2").after = "c1.5"), /boss\.2 : after/);
});
test("holder and sharedWith must be known agents", () => {
  expectError((g) => (step(g, "c1.5").holder = "zz"), /c1\.5 : détenteur inconnu/);
  expectError((g) => (step(g, "c1.5").sharedWith = ["zz"]), /c1\.5 : détenteur inconnu/);
});
test("points: total and per phase", () => {
  expectError((g) => (step(g, "c1.5").points = 50), /Total des points : 960 au lieu de 1010/);
  expectError((g) => (step(g, "c1.5").points = 50), /Phase c1 : 50 points au lieu de 100/);
  expectError((g) => delete g.points, /points attendus manquants/);
});
test("questions, hints and points are required", () => {
  expectError((g) => (step(g, "c1.5").question = ""), /c1\.5 : question/);
  expectError((g) => (step(g, "c1.5").hint = " "), /c1\.5 : indice/);
  expectError((g) => (step(g, "c1.5").points = 0), /c1\.5 : points/);
});
test("sets exist and have enough values", () => {
  expectError((g) => (step(g, "c3.1").set = "zz"), /Ensemble zz inconnu/);
  expectError((g) => (g.sets.lies = ["2"]), /Ensemble lies : 1 valeur\(s\) pour 2 étape\(s\)/);
});
test("unlocks reference real steps and phases, with a trigger", () => {
  expectError((g) => (g.unlocks.paul_code.afterStep = "zz"), /Déblocage paul_code : étape zz inconnue/);
  expectError((g) => (g.unlocks.paul_code.auto.phase = "zz"), /Déblocage paul_code : phase zz inconnue/);
  expectError((g) => (g.unlocks.x = {}), /Déblocage x : aucun déclencheur/);
});
test("knowledge conditions are valid", () => {
  expectError((g, a) => (a.paul.knowledge[0].when = { sometimes: true }), /paul, savoir refus : condition invalide/);
  expectError((g, a) => (a.paul.knowledge[0].when = { unlock: "zz" }), /paul, savoir refus : condition invalide/);
  expectError((g, a) => (a.paul.knowledge[0].when = { stepValidated: "zz" }), /paul, savoir refus : condition invalide/);
});
test("datasets exist and fit the table limits", () => {
  expectError((g, a) => (a.paul.knowledge[1].datasets = ["zz"]), /paul : jeu de données zz inconnu/);
  expectError((g) => g.datasets.journal_sorties.columns.push("x"), /journal_sorties : plus de 4 colonnes/);
  expectError((g) => g.datasets.journal_sorties.rows.push(...Array(12).fill(["a", "b", "c", "d"])), /journal_sorties : plus de 15 lignes/);
  expectError((g) => g.datasets.journal_sorties.rows.push(["a"]), /journal_sorties : ligne 5/);
});
test("an answer in another agent's knowledge is a leak", () => {
  expectError((g, a) => (a.paul.knowledge[0].text += " Le code de retour est LICORNE-RETOUR."), /boss\.3 \(« LICORNE-RETOUR »\) dans le savoir de paul/);
  assert.deepEqual(
    errorsAfter((g, a) => {
      step(g, "boss.3").sharedWith = ["paul"];
      a.paul.knowledge[0].text += " LICORNE-RETOUR";
    }),
    [],
  );
});
test("agents and phases of the game exist", () => {
  expectError((g) => g.agents.push("zz"), /Agent zz inconnu/);
  expectError((g, a) => (a.nova.availableFrom = "zz"), /nova : phase zz inconnue/);
  expectError((g) => g.phases.push(clone(g.phases[0])), /Phase en double : lobby/);
});
test("fallbacks are required", () => expectError((g) => (g.fallbacks = []), /Aucune réplique de repli/));

test("a hint cost is a whole number below the step's points", () => {
  expectError((g) => (step(g, "c1.5").hintCost = 100), /c1\.5 : coût d'indice invalide/);
  expectError((g) => (step(g, "c1.5").hintCost = -5), /c1\.5 : coût d'indice invalide/);
  assert.deepEqual(errorsAfter((g) => (step(g, "c1.5").hintCost = 0)), []);
});

test("a hint, now shown to players, never gives the answer", () => {
  expectError((g) => (step(g, "c1.5").hint = "Le code est OKF-2207."), /c1\.5 : l'indice donne la réponse/);
});

test("team presets: valid ids, names and colours, no answer in a name", () => {
  expectError((g) => (g.teamPresets[0].id = "Les Torréfacteurs"), /Équipe prédéfinie 1 : identifiant invalide/);
  expectError((g) => g.teamPresets.push(clone(g.teamPresets[0])), /Équipe prédéfinie en double : torrefacteurs/);
  expectError((g) => (g.teamPresets[1].name = ""), /Équipe prédéfinie 2 : nom vide ou trop long/);
  expectError((g) => (g.teamPresets[1].color = "#fff"), /Équipe prédéfinie 2 : couleur invalide/);
  expectError((g) => (g.teamPresets[2].name = "Team OKF-2207"), /Équipe prédéfinie 3 : le nom contient la réponse de c1\.5/);
  assert.deepEqual(errorsAfter((g) => delete g.teamPresets), []);
});

test("a self-paced phase is scored and timed", () => {
  expectError((g) => Object.assign(g.phases[1], { selfPaced: true, durationSec: null }), /à son rythme doit être notée/);
});
