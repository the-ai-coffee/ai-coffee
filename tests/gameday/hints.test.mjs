import { test } from "node:test";
import assert from "node:assert/strict";
import { hintCost, teamScore } from "../../netlify/lib/gameday/steps.mjs";
import { game, validated } from "../fixtures/gameday.mjs";
import { setup } from "../helpers/gameday-api.mjs";

const step = (id) => game.steps.find((s) => s.id === id);

test("a hint costs 30 % of the step, rounded to ten, unless the step sets its own", () => {
  assert.equal(hintCost({ points: 100 }), 30);
  assert.equal(hintCost({ points: 150 }), 50);
  assert.equal(hintCost({ points: 80 }), 20);
  assert.equal(hintCost({ points: 50 }), 20);
  assert.equal(hintCost({ points: 100, hintCost: 10 }), 10);
  assert.equal(hintCost({ points: 100, hintCost: 0 }), 0);
});

test("a used hint comes off the score, validated or not", () => {
  const records = { "c1.5": { ...validated(), hintUsed: true }, "c2.1": { status: "todo", hintUsed: true } };
  assert.equal(teamScore(game, records), 100 - 30 - hintCost(step("c2.1")));
});

async function inC1() {
  const env = setup();
  await env.withTeams();
  const mike = await env.join("Mike");
  const lea = await env.join("Léa");
  await env.host("start_phase", { phase: "c1" });
  const hint = (pid, stepId) => env.call("POST", "hint", { pid, stepId });
  return { ...env, mike, lea, hint };
}

test("steps show the hint cost but not the hint until a teammate buys it", async () => {
  const { mike, lea, hint, teamState } = await inC1();
  let card = (await teamState(mike.pid)).steps.find((s) => s.id === "c1.5");
  assert.equal(card.hintCost, 30);
  assert.equal(card.hint, null);
  const r = await hint(mike.pid, "c1.5");
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { hint: step("c1.5").hint, cost: 30, charged: true });
  card = (await teamState(lea.pid)).steps.find((s) => s.id === "c1.5");
  assert.equal(card.hint, step("c1.5").hint, "the whole team sees it");
  assert.equal((await teamState(lea.pid)).team.score, -30);
});

test("buying a hint twice, even at once, charges once", async () => {
  const { mike, lea, hint, teamState } = await inC1();
  const rs = await Promise.all([hint(mike.pid, "c1.5"), hint(lea.pid, "c1.5")]);
  assert.deepEqual(rs.map((r) => r.body.charged).sort(), [false, true]);
  assert.equal((await hint(mike.pid, "c1.5")).body.charged, false);
  assert.equal((await teamState(mike.pid)).team.score, -30);
});

test("a hint keeps the step answerable and the answer keeps the hint", async () => {
  const { mike, hint, answer, teamState } = await inC1();
  await hint(mike.pid, "c1.5");
  assert.equal((await answer(mike.pid, "c1.5", "OKF-2207")).body.result, "validated");
  assert.equal((await teamState(mike.pid)).team.score, 70);
});

test("no hint for a validated, hidden or closed step", async () => {
  const { mike, hint, answer, host, clock } = await inC1();
  await answer(mike.pid, "c1.5", "OKF-2207");
  assert.deepEqual((await hint(mike.pid, "c1.5")).body, { error: "already_validated" });
  assert.equal((await hint(mike.pid, "c2.1")).status, 403);
  assert.equal((await hint(mike.pid, "nope")).status, 404);
  await host("pause");
  assert.equal((await hint(mike.pid, "c1.5")).status, 409);
  void clock;
});
