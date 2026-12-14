import { test } from "node:test";
import assert from "node:assert/strict";
import { LOCK_MS, checkAnswer, teamScore, visibleSteps } from "../../netlify/lib/gameday/steps.mjs";
import { fresh, game, stepById, validated } from "../fixtures/gameday.mjs";

const T = Date.parse("2026-12-22T19:00:00Z");
const c15 = stepById("c1.5");
const c32 = stepById("c3.2");

test("lockout is 15 seconds", () => assert.equal(LOCK_MS, 15000));

test("a right answer validates the step and records who found it", () => {
  const r = checkAnswer({ game, step: c15, value: "okf 2207", record: fresh(), records: {}, nowMs: T, by: "Mike" });
  assert.equal(r.result, "validated");
  assert.equal(r.record.status, "validated");
  assert.equal(r.record.by, "Mike");
  assert.equal(r.record.value, "okf2207");
  assert.equal(r.record.at, new Date(T).toISOString());
  assert.equal(r.record.attempts, 1);
});

test("a wrong answer locks the step for 15 s, then a right one passes", () => {
  const r = checkAnswer({ game, step: c15, value: "nope", record: fresh(), records: {}, nowMs: T, by: "Mike" });
  assert.equal(r.result, "wrong");
  assert.equal(r.record.lockedUntil, T + 15000);
  assert.equal(r.record.attempts, 1);
  const locked = checkAnswer({ game, step: c15, value: "okf2207", record: r.record, records: {}, nowMs: T + 14999 });
  assert.equal(locked.result, "locked");
  assert.equal(locked.record, r.record, "a locked try changes nothing");
  assert.equal(checkAnswer({ game, step: c15, value: "okf2207", record: r.record, records: {}, nowMs: T + 15000 }).result, "validated");
});

test("an empty answer is wrong", () => {
  assert.equal(checkAnswer({ game, step: c15, value: "  ", record: fresh(), records: {}, nowMs: T }).result, "wrong");
  assert.equal(checkAnswer({ game, step: c15, value: 2207, record: fresh(), records: {}, nowMs: T }).result, "wrong");
});

test("a validated step reports already_validated and keeps its record", () => {
  const rec = validated("okf2207");
  const r = checkAnswer({ game, step: c15, value: "okf2207", record: rec, records: {}, nowMs: T });
  assert.equal(r.result, "already_validated");
  assert.equal(r.record, rec);
});

test("set steps refuse a value already used by another validated step of the set", () => {
  const used = { "c3.1": validated("2") };
  assert.equal(checkAnswer({ game, step: c32, value: "2", record: fresh(), records: used, nowMs: T }).result, "wrong");
  assert.equal(checkAnswer({ game, step: c32, value: "5", record: fresh(), records: used, nowMs: T }).result, "validated");
  assert.equal(checkAnswer({ game, step: c32, value: "3", record: fresh(), records: {}, nowMs: T }).result, "wrong");
});

test("boss steps appear one after the other", () => {
  assert.deepEqual(visibleSteps(game, "boss", {}).map((s) => s.id), ["boss.1"]);
  assert.deepEqual(
    visibleSteps(game, "boss", { "boss.1": validated("nova") }).map((s) => s.id),
    ["boss.1", "boss.2"],
  );
  assert.deepEqual(visibleSteps(game, "lobby", {}), []);
});

test("teamScore sums the points of validated steps only", () => {
  assert.equal(teamScore(game, {}), 0);
  assert.equal(teamScore(game, { "c1.5": validated(), "c2.1": fresh(), "boss.2": validated() }), 300);
  assert.equal(teamScore(game, { ghost: validated() }), 0);
});

test("openSteps adds the unfinished steps of earlier phases until catchUpUntil", async () => {
  const { openSteps } = await import("../../netlify/lib/gameday/steps.mjs");
  const g = { ...game, catchUpUntil: "boss" };
  // in c3: c1.5 and c2.1 are still to catch up, current steps first
  assert.deepEqual(openSteps(g, "c3", {}).map((s) => [s.id, s.late]), [["c3.1", false], ["c3.2", false], ["c1.5", true], ["c2.1", true]]);
  // a validated earlier step is no longer listed
  assert.deepEqual(openSteps(g, "c3", { "c1.5": validated("OKF-2207") }).map((s) => s.id), ["c3.1", "c3.2", "c2.1"]);
  // from catchUpUntil on, only the current phase
  assert.deepEqual(openSteps(g, "boss", {}).map((s) => s.id), ["boss.1"]);
  // without catchUpUntil: the current phase only, as before
  assert.deepEqual(openSteps(game, "c3", {}).map((s) => s.id), ["c3.1", "c3.2"]);
});
