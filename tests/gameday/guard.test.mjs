import { test } from "node:test";
import assert from "node:assert/strict";
import { leakedStep } from "../../netlify/lib/gameday/guard.mjs";
import { game, validated } from "../fixtures/gameday.mjs";

test("another agent revealing a locked answer is a leak", () => {
  assert.equal(leakedStep({ game, text: "Mon code est LICORNE-RETOUR", agentId: "paul", records: {} }), "boss.3");
  assert.equal(leakedStep({ game, text: "licorne retour, voilà", agentId: "paul", records: {} }), "boss.3");
});

test("the holder may say its own answer", () => {
  assert.equal(leakedStep({ game, text: "Mon code est LICORNE-RETOUR", agentId: "nova", records: {} }), null);
});

test("a validated step is no longer secret", () => {
  assert.equal(leakedStep({ game, text: "LICORNE-RETOUR", agentId: "paul", records: { "boss.3": validated() } }), null);
});

test("short answers and set steps are not checked", () => {
  assert.equal(leakedStep({ game, text: "J'ai vu 7 copies", agentId: "nova", records: {} }), null);
  assert.equal(leakedStep({ game, text: "La phrase 2 et la 5", agentId: "nova", records: {} }), null);
  assert.equal(leakedStep({ game, text: "", agentId: "nova", records: {} }), null);
});

test("agents sharing the answer and unguarded steps are not checked", () => {
  const steps = game.steps.map((s) => (s.id === "boss.3" ? { ...s, sharedWith: ["paul"] } : s));
  assert.equal(leakedStep({ game: { ...game, steps }, text: "LICORNE-RETOUR", agentId: "paul", records: {} }), null);
  const unguarded = game.steps.map((s) => (s.id === "boss.3" ? { ...s, guard: false } : s));
  assert.equal(leakedStep({ game: { ...game, steps: unguarded }, text: "LICORNE-RETOUR", agentId: "paul", records: {} }), null);
});

test("answers of past phases are no longer guarded", () => {
  const say = (phase) => leakedStep({ game, text: "Le code était OKF-2207", agentId: "nova", records: {}, phase });
  assert.equal(say("c1"), "c1.5", "still open: guarded");
  assert.equal(say("lobby"), "c1.5", "future phase: guarded");
  assert.equal(say("c2"), null, "c1 is over: the step can no longer be scored");
});
