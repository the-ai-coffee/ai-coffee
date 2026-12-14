import { test } from "node:test";
import assert from "node:assert/strict";
import agents from "../../gameday-data/agents/index.mjs";
import games from "../../gameday-data/games/index.mjs";
import { content } from "../../netlify/lib/gameday/content.mjs";
import { validateGame } from "../../netlify/lib/gameday/validate.mjs";
import { agentAvailable } from "../../netlify/lib/gameday/knowledge.mjs";

test("shipped game 07 is valid", () => assert.deepEqual(validateGame(games["07"], agents), []));

test("game 07 totals 2 650 points over the programme", () => {
  assert.equal(games["07"].steps.reduce((s, x) => s + x.points, 0), 2650);
  assert.deepEqual(games["07"].agents, ["lea", "marc", "sam", "okafor", "paul", "robusta", "nova"]);
});

test("the public projection of 07 holds no answer, persona or dataset", () => {
  const text = JSON.stringify(content.publicGame(games["07"]));
  for (const secret of ["OKF-2207", "LICORNE-RETOUR", "ESPRESSO", "Pinocchio", "Robusta Cloud", "persona", "accept", "hint", "Comptable"]) {
    assert.ok(!text.includes(secret), `publicGame leaks ${secret}`);
  }
});

test("game 07 opens with a one-minute, 100-point warm-up with Léa alone and a free hint", () => {
  const g = games["07"];
  assert.deepEqual(g.phases.slice(0, 2).map((p) => [p.id, p.durationSec, p.scored]), [["lobby", 840, false], ["ready", null, true]]);
  assert.equal(g.catchUpUntil, "boss", "earlier challenges stay open until the boss");
  const ready = g.steps.filter((s) => s.phase === "ready");
  assert.deepEqual(ready.map((s) => [s.id, s.points, s.holder, s.hintCost]), [["ready.1", 100, "lea", 0]]);
  const available = g.agents.filter((id) => agentAvailable(g, agents[id], "ready"));
  assert.deepEqual(available, ["lea"]);
});

test("game 07 has four preset teams for 10 to 15 players", () => {
  assert.deepEqual(games["07"].teamPresets.map((t) => t.name), ["Les Torréfacteurs", "Les Baobabs", "Brigade Sidama", "Cellule Kilimandjaro"]);
});
