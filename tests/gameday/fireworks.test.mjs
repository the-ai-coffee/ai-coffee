import { test } from "node:test";
import assert from "node:assert/strict";
import { showPlan } from "../../gameday/lib/fireworks.js";

// a fixed sequence, so the plan is the same on every run
const seeded = (seed = 1) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

test("a 20-second show opens with a salvo, grows denser and ends with a finale", () => {
  const plan = showPlan(20_000, seeded());
  assert.ok(plan.every((r, i) => i === 0 || r.at >= plan[i - 1].at), "sorted by launch time");
  assert.ok(plan.filter((r) => r.at < 1).length >= 4, "the opening salvo");
  assert.ok(plan.filter((r) => r.at >= 16.5).length >= 16, "the finale, in the last 3.5 s");
  assert.ok(plan.at(-1).at < 20, "every rocket leaves before the end");
  const early = plan.filter((r) => r.at >= 1.5 && r.at < 6).length;
  const late = plan.filter((r) => r.at >= 11 && r.at < 15.5).length;
  assert.ok(late > early, `denser near the end (${early} then ${late})`);
  assert.ok(plan.every((r) => r.x > 0.05 && r.x < 0.95 && ["peony", "ring", "willow"].includes(r.kind)));
});

test("a very short show still has its salvo and finale", () => {
  const plan = showPlan(1000, seeded(7));
  assert.ok(plan.length >= 20);
});
