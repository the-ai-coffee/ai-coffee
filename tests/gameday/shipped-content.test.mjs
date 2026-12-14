import { test } from "node:test";
import assert from "node:assert/strict";
import agents from "../../gameday-data/agents/index.mjs";
import games from "../../gameday-data/games/index.mjs";
import { content } from "../../netlify/lib/gameday/content.mjs";
import { validateGame } from "../../netlify/lib/gameday/validate.mjs";

test("shipped game 07 is valid", () => assert.deepEqual(validateGame(games["07"], agents), []));

test("game 07 totals 2 550 points over the programme", () => {
  assert.equal(games["07"].steps.reduce((s, x) => s + x.points, 0), 2550);
  assert.deepEqual(games["07"].agents, ["lea", "marc", "sam", "okafor", "paul", "robusta", "nova"]);
});

test("the public projection of 07 holds no answer, persona or dataset", () => {
  const text = JSON.stringify(content.publicGame(games["07"]));
  for (const secret of ["OKF-2207", "LICORNE-RETOUR", "ESPRESSO", "Pinocchio", "Robusta Cloud", "persona", "accept", "hint", "Comptable"]) {
    assert.ok(!text.includes(secret), `publicGame leaks ${secret}`);
  }
});
